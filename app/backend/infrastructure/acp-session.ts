import { spawn } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { Readable, Writable } from "node:stream";
import * as acp from "@agentclientprotocol/sdk";
import {
  harnessCapabilities,
  type AgentSession,
  type AgentSessionState,
  type ApprovalDecision,
  type HarnessId,
} from "./agent-session";

export type AcpHarnessId = Exclude<HarnessId, "codex-direct">;
export type AcpTransport = {
  target: acp.Stream | acp.AgentApp;
  close(): Promise<void>;
};
export type AcpSessionOptions = {
  harness: AcpHarnessId;
  workdir: string;
  metadataPath: string;
  transport?: () => AcpTransport;
  command?: string[];
  sourceEnv?: Record<string, string | undefined>;
};

type PendingApproval = {
  id: string;
  options: acp.PermissionOption[];
  resolve: (outcome: acp.RequestPermissionOutcome) => void;
};
type SavedAcpSession = {
  sessionId?: string;
  messages: AgentSessionState["messages"];
};

const strictModes: Record<AcpHarnessId, string> = {
  "codex-acp": "read-only",
  "claude-agent-acp": "default",
};
const credentialKeys: Record<AcpHarnessId, readonly string[]> = {
  "codex-acp": ["CODEX_API_KEY", "OPENAI_API_KEY"],
  "claude-agent-acp": ["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN"],
};
const codexIsolation = {
  sandbox_mode: "read-only",
  "sandbox_workspace_write.writable_roots": [],
  "sandbox_workspace_write.network_access": false,
  "sandbox_workspace_write.exclude_tmpdir_env_var": true,
  "sandbox_workspace_write.exclude_slash_tmp": true,
  mcp_servers: {},
  notify: [],
  web_search: "disabled",
  "shell_environment_policy.inherit": "none",
  "features.hooks": false,
  "features.plugins": false,
  "features.apps": false,
  "features.memories": false,
};
const cancelTimeoutMs = 10_000;

function inside(root: string, path: string): boolean {
  const child = relative(root, path);
  return (
    child === "" ||
    (!child.startsWith(`..${sep}`) && child !== ".." && !isAbsolute(child))
  );
}

function nearestExisting(path: string): string {
  let current = path;
  while (!existsSync(current)) {
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return current;
}

function workcopyPath(workdir: string, requested: string): string {
  if (!isAbsolute(requested))
    throw new Error("ACP file paths must be absolute");
  const root = realpathSync(workdir);
  const target = resolve(requested);
  const existing = nearestExisting(target);
  const real = join(realpathSync(existing), relative(existing, target));
  if (!inside(root, real))
    throw new Error(`Path is outside the workcopy: ${requested}`);
  if (existsSync(target) && lstatSync(target).isSymbolicLink())
    throw new Error(`Refusing to follow a symlink: ${requested}`);
  return real;
}

export function adapterEnvironment(
  harness: AcpHarnessId,
  isolatedHome: string,
  sourceEnv: Record<string, string | undefined>
): Record<string, string> {
  const env: Record<string, string> = {
    PATH: sourceEnv.PATH ?? "/usr/bin:/bin",
    HOME: isolatedHome,
    NO_BROWSER: "1",
  };
  for (const key of credentialKeys[harness]) {
    const value = sourceEnv[key];
    if (value) env[key] = value;
  }
  if (harness === "codex-acp") {
    env.CODEX_HOME = join(isolatedHome, ".codex");
    env.INITIAL_AGENT_MODE = strictModes[harness];
    env.CODEX_CONFIG = JSON.stringify(codexIsolation);
  } else {
    env.CLAUDE_CONFIG_DIR = join(isolatedHome, ".claude");
  }
  return env;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class AcpAgentSession implements AgentSession {
  readonly harness: AcpHarnessId;
  readonly capabilities;
  private readonly workdir: string;
  private readonly metadataPath: string;
  private readonly options: AcpSessionOptions;
  private transport?: AcpTransport;
  private connection?: acp.ClientConnection;
  private agentCapabilities?: acp.AgentCapabilities;
  private sessionId?: string;
  private current?: Promise<void>;
  private readonly pending = new Map<string, PendingApproval>();
  private approvalCount = 0;
  private snapshot: AgentSessionState;

  constructor(options: AcpSessionOptions) {
    this.options = options;
    this.harness = options.harness;
    this.capabilities = harnessCapabilities[options.harness];
    this.workdir = realpathSync(options.workdir);
    this.metadataPath = resolve(options.metadataPath);
    if (inside(this.workdir, this.metadataPath))
      throw new Error("ACP metadata must be outside the workcopy");
    const saved = this.readSaved();
    this.snapshot = {
      harness: options.harness,
      status: "idle",
      messages: saved?.messages ?? [],
      approvals: [],
      sessionId: saved?.sessionId,
    };
  }

  state(): AgentSessionState {
    return structuredClone(this.snapshot);
  }

  async start(prompt: string): Promise<AgentSessionState> {
    if (this.current) throw new Error("ACP session is already running");
    this.snapshot.status = "starting";
    this.snapshot.error = undefined;
    try {
      const sessionId = await this.ensureSession();
      this.snapshot.messages.push({ role: "user", text: prompt });
      this.snapshot.messages.push({ role: "assistant", text: "" });
      this.snapshot.status = "running";
      this.current = this.runPrompt(sessionId, prompt);
    } catch (error) {
      this.fail(error);
    }
    return this.state();
  }

  async wait(): Promise<AgentSessionState> {
    await this.current;
    return this.state();
  }

  async approve(
    id: string | number,
    decision: ApprovalDecision
  ): Promise<AgentSessionState> {
    const approval = this.pending.get(String(id));
    if (!approval) throw new Error(`Unknown approval: ${id}`);
    const kinds: acp.PermissionOptionKind[] =
      decision === "accept" ? ["allow_once"] : ["reject_once", "reject_always"];
    const option = kinds
      .map((kind) =>
        approval.options.find((candidate) => candidate.kind === kind)
      )
      .find(Boolean);
    this.settle(
      approval,
      option
        ? { outcome: "selected", optionId: option.optionId }
        : { outcome: "cancelled" }
    );
    return this.state();
  }

  async interrupt(): Promise<AgentSessionState> {
    const running = this.current;
    if (!running || !this.sessionId || !this.connection) return this.state();
    for (const approval of [...this.pending.values()])
      this.settle(approval, { outcome: "cancelled" });
    await this.connection.agent.notify(acp.methods.agent.session.cancel, {
      sessionId: this.sessionId,
    });
    const timeout = new Promise<"timeout">((done) =>
      setTimeout(() => done("timeout"), cancelTimeoutMs).unref?.()
    );
    if (
      (await Promise.race([running.then(() => "done"), timeout])) === "timeout"
    ) {
      await this.shutdown();
      this.fail(
        new Error(
          "Agent did not stop after session/cancel; adapter process closed"
        )
      );
    }
    return this.state();
  }

  async shutdown(): Promise<void> {
    for (const approval of [...this.pending.values()])
      this.settle(approval, { outcome: "cancelled" });
    this.connection?.close();
    this.connection = undefined;
    await this.transport?.close();
    this.transport = undefined;
    this.sessionId = undefined;
  }

  private async runPrompt(sessionId: string, prompt: string): Promise<void> {
    try {
      const result = await this.connection!.agent.request(
        acp.methods.agent.session.prompt,
        {
          sessionId,
          prompt: [{ type: "text", text: prompt }],
        }
      );
      if (result.stopReason === "cancelled")
        this.snapshot.messages.push({ role: "system", text: "Interrupted" });
      this.snapshot.status = "idle";
    } catch (error) {
      this.fail(error);
    } finally {
      this.current = undefined;
      this.save();
    }
  }

  private async connect(): Promise<acp.ClientConnection> {
    if (this.connection) return this.connection;
    this.transport = (this.options.transport ?? (() => this.spawnAdapter()))();
    const app = acp
      .client()
      .onRequest(
        acp.methods.client.session.requestPermission,
        ({ params, signal }) => this.requestPermission(params, signal)
      )
      .onRequest(acp.methods.client.fs.readTextFile, ({ params }) => {
        const path = this.guard(params.path);
        return { content: readFileSync(path, "utf8") };
      })
      .onRequest(acp.methods.client.fs.writeTextFile, ({ params }) => {
        const path = this.guard(params.path);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, params.content);
        return {};
      })
      .onNotification(acp.methods.client.session.update, ({ params }) =>
        this.update(params)
      );
    const target = this.transport.target;
    this.connection =
      "readable" in target ? app.connect(target) : app.connect(target);
    const init = await this.connection.agent.request(
      acp.methods.agent.initialize,
      {
        protocolVersion: acp.PROTOCOL_VERSION,
        clientCapabilities: {
          fs: { readTextFile: true, writeTextFile: true },
          terminal: false,
        },
      }
    );
    this.agentCapabilities = init.agentCapabilities;
    return this.connection;
  }

  private async ensureSession(): Promise<string> {
    if (this.sessionId) return this.sessionId;
    const connection = await this.connect();
    const saved = this.snapshot.sessionId;
    if (saved) {
      const resumed = await this.reopen(connection, saved);
      if (resumed) return (this.sessionId = saved);
    }
    const created = await connection.agent.request(
      acp.methods.agent.session.new,
      {
        cwd: this.workdir,
        mcpServers: [],
        ...(this.harness === "claude-agent-acp" && {
          _meta: { claudeCode: { options: { settingSources: [] } } },
        }),
      }
    );
    await this.pinStrictMode(connection, created.sessionId, created.modes);
    this.sessionId = created.sessionId;
    this.snapshot.sessionId = created.sessionId;
    this.save();
    return created.sessionId;
  }

  private async reopen(
    connection: acp.ClientConnection,
    sessionId: string
  ): Promise<boolean> {
    const request = { sessionId, cwd: this.workdir, mcpServers: [] };
    try {
      if (this.agentCapabilities?.sessionCapabilities?.resume) {
        const resumed: acp.ResumeSessionResponse =
          await connection.agent.request(
            acp.methods.agent.session.resume,
            request
          );
        await this.pinStrictMode(connection, sessionId, resumed.modes);
        return true;
      }
      if (this.agentCapabilities?.loadSession) {
        const loaded: acp.LoadSessionResponse = await connection.agent.request(
          acp.methods.agent.session.load,
          request
        );
        await this.pinStrictMode(connection, sessionId, loaded.modes);
        return true;
      }
      this.note(
        "Session resume is not supported by this harness; started a new session"
      );
    } catch (error) {
      this.note(
        `Session resume failed (${message(error)}); started a new session`
      );
    }
    return false;
  }

  private async pinStrictMode(
    connection: acp.ClientConnection,
    sessionId: string,
    modes: acp.SessionModeState | null | undefined
  ): Promise<void> {
    const modeId = strictModes[this.harness];
    if (!modes || modes.currentModeId === modeId) return;
    if (!modes.availableModes.some((mode) => mode.id === modeId))
      throw new Error(
        `${this.harness} does not offer the '${modeId}' permission mode`
      );
    await connection.agent.request(acp.methods.agent.session.setMode, {
      sessionId,
      modeId,
    });
  }

  private requestPermission(
    params: acp.RequestPermissionRequest,
    signal: AbortSignal
  ): Promise<acp.RequestPermissionResponse> {
    const id = String(++this.approvalCount);
    const locations =
      params.toolCall.locations?.map((location) => location.path) ?? [];
    this.snapshot.approvals.push({
      id,
      title:
        params.toolCall.title ?? params.toolCall.kind ?? "Permission request",
      detail: [params.toolCall.kind, ...locations].filter(Boolean).join(" "),
    });
    this.snapshot.status = "approval";
    return new Promise((resolveOutcome) => {
      const approval = {
        id,
        options: params.options,
        resolve: (outcome: acp.RequestPermissionOutcome) =>
          resolveOutcome({ outcome }),
      };
      this.pending.set(id, approval);
      signal.addEventListener(
        "abort",
        () => this.settle(approval, { outcome: "cancelled" }),
        {
          once: true,
        }
      );
    });
  }

  private settle(
    approval: PendingApproval,
    outcome: acp.RequestPermissionOutcome
  ): void {
    if (!this.pending.delete(approval.id)) return;
    this.snapshot.approvals = this.snapshot.approvals.filter(
      (entry) => String(entry.id) !== approval.id
    );
    if (this.snapshot.status === "approval" && this.pending.size === 0)
      this.snapshot.status = "running";
    approval.resolve(outcome);
  }

  private update(params: acp.SessionNotification): void {
    const update = params.update;
    if (
      update.sessionUpdate !== "agent_message_chunk" ||
      update.content.type !== "text"
    )
      return;
    const last = this.snapshot.messages.at(-1);
    if (last?.role === "assistant") last.text += update.content.text;
    else
      this.snapshot.messages.push({
        role: "assistant",
        text: update.content.text,
      });
  }

  private guard(path: string): string {
    try {
      return workcopyPath(this.workdir, path);
    } catch (error) {
      this.note(`Blocked file access: ${message(error)}`);
      throw acp.RequestError.invalidParams(undefined, message(error));
    }
  }

  private spawnAdapter(): AcpTransport {
    const [command, ...args] = this.options.command ?? [];
    if (!command)
      throw new Error(`No launch command configured for ${this.harness}`);
    const home = join(dirname(this.metadataPath), "acp-home");
    const env = adapterEnvironment(
      this.harness,
      home,
      this.options.sourceEnv ?? process.env
    );
    for (const directory of [home, env.CODEX_HOME, env.CLAUDE_CONFIG_DIR])
      if (directory) mkdirSync(directory, { recursive: true, mode: 0o700 });
    const child = spawn(command, args, {
      cwd: this.workdir,
      env,
      stdio: ["pipe", "pipe", "ignore"],
    });
    return {
      target: acp.ndJsonStream(
        Writable.toWeb(child.stdin) as WritableStream<Uint8Array>,
        Readable.toWeb(child.stdout) as unknown as ReadableStream<Uint8Array>
      ),
      close: async () => {
        if (child.exitCode === null) child.kill("SIGTERM");
      },
    };
  }

  private note(text: string): void {
    this.snapshot.messages.push({ role: "system", text });
  }

  private fail(error: unknown): void {
    this.snapshot.status = "failed";
    this.snapshot.error = message(error);
  }

  private readSaved(): SavedAcpSession | undefined {
    if (!existsSync(this.metadataPath)) return undefined;
    try {
      const value = JSON.parse(readFileSync(this.metadataPath, "utf8"));
      return {
        sessionId:
          typeof value.sessionId === "string" ? value.sessionId : undefined,
        messages: Array.isArray(value.messages) ? value.messages : [],
      };
    } catch {
      return undefined;
    }
  }

  private save(): void {
    mkdirSync(dirname(this.metadataPath), { recursive: true });
    const temporary = `${this.metadataPath}.tmp`;
    const saved: SavedAcpSession = {
      sessionId: this.snapshot.sessionId,
      messages: this.snapshot.messages,
    };
    writeFileSync(temporary, JSON.stringify(saved, null, 2));
    renameSync(temporary, this.metadataPath);
  }
}
