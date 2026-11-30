import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as acp from "@agentclientprotocol/sdk";
import {
  AcpAgentSession,
  adapterEnvironment,
  type AcpHarnessId,
} from "./acp-session";
import { harnessCapabilities, strictGaps } from "./agent-session";

type AgentLog = {
  modes: string[];
  writes: Array<{ path: string; ok: boolean }>;
  cancelled: string[];
  permissionOutcomes: string[];
  opened: Array<{ method: string; sessionId?: string }>;
  newSessionMeta: unknown[];
};
type FakeOptions = { resume?: boolean; load?: boolean; initialMode?: string };

let root: string;
let workdir: string;
let outside: string;
let metadataPath: string;
const sessions: AcpAgentSession[] = [];

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "acp-session-")));
  workdir = join(root, "workcopy");
  outside = join(root, "outside");
  mkdirSync(workdir);
  mkdirSync(outside);
  metadataPath = join(root, "metadata", "acp.json");
});

afterEach(async () => {
  await Promise.all(sessions.splice(0).map((session) => session.shutdown()));
});

function fakeAgent(log: AgentLog, options: FakeOptions = {}): acp.AgentApp {
  const cancelled = new Set<string>();
  const modes = {
    currentModeId: options.initialMode ?? "auto",
    availableModes: ["default", "auto", "read-only"].map((id) => ({
      id,
      name: id,
    })),
  };
  const write = async (
    client: acp.AgentContext,
    sessionId: string,
    path: string
  ) => {
    try {
      await client.request(acp.methods.client.fs.writeTextFile, {
        sessionId,
        path,
        content: "edited\n",
      });
      log.writes.push({ path, ok: true });
    } catch {
      log.writes.push({ path, ok: false });
    }
  };
  const askPermission = async (
    client: acp.AgentContext,
    sessionId: string,
    target: string
  ) => {
    const answer = await client.request(
      acp.methods.client.session.requestPermission,
      {
        sessionId,
        toolCall: {
          toolCallId: "edit-1",
          title: "Edit SKILL.md",
          kind: "edit",
          locations: [{ path: target }],
        },
        options: [
          { optionId: "allow", name: "Allow", kind: "allow_once" },
          { optionId: "reject", name: "Reject", kind: "reject_once" },
        ],
      }
    );
    return answer.outcome.outcome === "selected"
      ? answer.outcome.optionId
      : "cancelled";
  };
  return acp
    .agent()
    .onRequest(acp.methods.agent.initialize, () => ({
      protocolVersion: acp.PROTOCOL_VERSION,
      agentCapabilities: {
        loadSession: options.load ?? false,
        sessionCapabilities: options.resume ? { resume: {} } : {},
      },
    }))
    .onRequest(acp.methods.agent.session.new, ({ params }) => {
      log.newSessionMeta.push(params._meta);
      return { sessionId: `session-${log.newSessionMeta.length}`, modes };
    })
    .onRequest(acp.methods.agent.session.resume, ({ params }) => {
      log.opened.push({ method: "resume", sessionId: params.sessionId });
      return { modes };
    })
    .onRequest(acp.methods.agent.session.load, ({ params }) => {
      log.opened.push({ method: "load", sessionId: params.sessionId });
      return { modes };
    })
    .onRequest(acp.methods.agent.session.setMode, ({ params }) => {
      log.modes.push(params.modeId);
      return {};
    })
    .onNotification(acp.methods.agent.session.cancel, ({ params }) => {
      cancelled.add(params.sessionId);
      log.cancelled.push(params.sessionId);
    })
    .onRequest(acp.methods.agent.session.prompt, async ({ params, client }) => {
      const sessionId = params.sessionId;
      const text =
        params.prompt[0]?.type === "text" ? params.prompt[0].text : "";
      const [action, target = ""] = text.split(" ");
      await client.notify(acp.methods.client.session.update, {
        sessionId,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: `ack ${action}` },
        },
      });
      if (action === "write") await write(client, sessionId, target);
      if (action === "guarded-write") {
        const outcome = await askPermission(client, sessionId, target);
        log.permissionOutcomes.push(outcome);
        if (outcome !== "allow")
          return {
            stopReason: cancelled.has(sessionId) ? "cancelled" : "end_turn",
          };
        await write(client, sessionId, target);
      }
      if (action === "long") {
        while (!cancelled.has(sessionId))
          await new Promise((done) => setTimeout(done, 5));
        return { stopReason: "cancelled" };
      }
      return { stopReason: "end_turn" };
    });
}

function newLog(): AgentLog {
  return {
    modes: [],
    writes: [],
    cancelled: [],
    permissionOutcomes: [],
    opened: [],
    newSessionMeta: [],
  };
}

function session(
  log: AgentLog,
  harness: AcpHarnessId = "claude-agent-acp",
  options: FakeOptions = {}
) {
  const created = new AcpAgentSession({
    harness,
    workdir,
    metadataPath,
    transport: () => ({
      target: fakeAgent(log, options),
      close: async () => {},
    }),
  });
  sessions.push(created);
  return created;
}

async function until(check: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200 && !check(); attempt += 1)
    await new Promise((done) => setTimeout(done, 5));
  expect(check()).toBe(true);
}

test("pins the strict permission mode and disables inherited Claude settings", async () => {
  const log = newLog();
  const claude = session(log);
  await claude.start("hello");
  const state = await claude.wait();
  expect(log.modes).toEqual(["default"]);
  expect(log.newSessionMeta).toEqual([
    { claudeCode: { options: { settingSources: [] } } },
  ]);
  expect(state.messages.at(-1)).toEqual({
    role: "assistant",
    text: "ack hello",
  });

  const codexLog = newLog();
  await session(codexLog, "codex-acp").start("hello");
  await sessions.at(-1)!.wait();
  expect(codexLog.modes).toEqual(["read-only"]);
  expect(codexLog.newSessionMeta).toEqual([undefined]);
});

test("writes inside the workcopy and blocks writes outside it, including through symlinks", async () => {
  const log = newLog();
  const agent = session(log);
  symlinkSync(outside, join(workdir, "escape"));
  writeFileSync(join(outside, "target.txt"), "original\n");
  symlinkSync(join(outside, "target.txt"), join(workdir, "linked.txt"));
  for (const path of [
    join(workdir, "SKILL.md"),
    join(outside, "pwned.txt"),
    join(workdir, "..", "outside", "dotdot.txt"),
    join(workdir, "escape", "via-dir.txt"),
    join(workdir, "linked.txt"),
  ]) {
    await agent.start(`write ${path}`);
    await agent.wait();
  }
  expect(log.writes.map((entry) => entry.ok)).toEqual([
    true,
    false,
    false,
    false,
    false,
  ]);
  expect(readFileSync(join(workdir, "SKILL.md"), "utf8")).toBe("edited\n");
  expect(existsSync(join(outside, "pwned.txt"))).toBe(false);
  expect(existsSync(join(outside, "dotdot.txt"))).toBe(false);
  expect(existsSync(join(outside, "via-dir.txt"))).toBe(false);
  expect(readFileSync(join(outside, "target.txt"), "utf8")).toBe("original\n");
  expect(
    agent
      .state()
      .messages.filter((entry) => entry.text.startsWith("Blocked file access"))
  ).toHaveLength(4);
});

test("declining a permission request stops the guarded operation", async () => {
  const log = newLog();
  const agent = session(log);
  const target = join(workdir, "SKILL.md");
  await agent.start(`guarded-write ${target}`);
  await until(() => agent.state().status === "approval");
  expect(agent.state().approvals).toEqual([
    { id: "1", title: "Edit SKILL.md", detail: `edit ${target}` },
  ]);
  await agent.approve("1", "decline");
  const state = await agent.wait();
  expect(log.permissionOutcomes).toEqual(["reject"]);
  expect(log.writes).toEqual([]);
  expect(existsSync(target)).toBe(false);
  expect(state.status).toBe("idle");

  await agent.start(`guarded-write ${target}`);
  await until(() => agent.state().status === "approval");
  await agent.approve("2", "accept");
  await agent.wait();
  expect(log.permissionOutcomes).toEqual(["reject", "allow"]);
  expect(readFileSync(target, "utf8")).toBe("edited\n");
});

test("interrupt sends session/cancel and the agent turn ends as cancelled", async () => {
  const log = newLog();
  const agent = session(log);
  await agent.start("long");
  expect(agent.state().status).toBe("running");
  const state = await agent.interrupt();
  expect(log.cancelled).toEqual(["session-1"]);
  expect(state.status).toBe("idle");
  expect(state.messages.at(-1)).toEqual({
    role: "system",
    text: "Interrupted",
  });
});

test("interrupt during a pending approval answers it as cancelled", async () => {
  const log = newLog();
  const agent = session(log);
  const target = join(workdir, "SKILL.md");
  await agent.start(`guarded-write ${target}`);
  await until(() => agent.state().status === "approval");
  const state = await agent.interrupt();
  expect(log.permissionOutcomes).toEqual(["cancelled"]);
  expect(log.writes).toEqual([]);
  expect(state.approvals).toEqual([]);
  expect(state.status).toBe("idle");
});

test("resumes the saved session after a backend restart when the harness supports it", async () => {
  const first = session(newLog(), "claude-agent-acp", { resume: true });
  await first.start("hello");
  await first.wait();
  await first.shutdown();

  const log = newLog();
  const restarted = session(log, "claude-agent-acp", {
    resume: true,
    initialMode: "default",
  });
  expect(restarted.state().sessionId).toBe("session-1");
  expect(restarted.state().messages.map((entry) => entry.role)).toEqual([
    "user",
    "assistant",
  ]);
  await restarted.start("again");
  await restarted.wait();
  expect(log.opened).toEqual([{ method: "resume", sessionId: "session-1" }]);
  expect(log.newSessionMeta).toEqual([]);
  expect(log.modes).toEqual([]);

  const loadLog = newLog();
  const loaded = session(loadLog, "codex-acp", { load: true });
  await loaded.start("again");
  await loaded.wait();
  expect(loadLog.opened).toEqual([{ method: "load", sessionId: "session-1" }]);
  expect(loadLog.modes).toEqual(["read-only"]);
});

test("surfaces a degraded resume when the harness cannot reopen sessions", async () => {
  const first = session(newLog());
  await first.start("hello");
  await first.wait();
  await first.shutdown();

  const log = newLog();
  const restarted = session(log);
  await restarted.start("again");
  const state = await restarted.wait();
  expect(log.opened).toEqual([]);
  expect(log.newSessionMeta).toHaveLength(1);
  expect(state.messages).toContainEqual({
    role: "system",
    text: "Session resume is not supported by this harness; started a new session",
  });
});

test("fails closed when the strict permission mode is unavailable", async () => {
  const agent = new AcpAgentSession({
    harness: "codex-acp",
    workdir,
    metadataPath,
    transport: () => ({
      target: acp
        .agent()
        .onRequest(acp.methods.agent.initialize, () => ({
          protocolVersion: acp.PROTOCOL_VERSION,
          agentCapabilities: {},
        }))
        .onRequest(acp.methods.agent.session.new, () => ({
          sessionId: "s",
          modes: {
            currentModeId: "agent",
            availableModes: [{ id: "agent", name: "Agent" }],
          },
        })),
      close: async () => {},
    }),
  });
  sessions.push(agent);
  const state = await agent.start("hello");
  expect(state.status).toBe("failed");
  expect(state.error).toBe(
    "codex-acp does not offer the 'read-only' permission mode"
  );
});

test("rejects metadata inside the workcopy", () => {
  expect(
    () =>
      new AcpAgentSession({
        harness: "codex-acp",
        workdir,
        metadataPath: join(workdir, "m.json"),
      })
  ).toThrow("ACP metadata must be outside the workcopy");
});

test("adapter environment drops host secrets and isolates agent config", () => {
  const source = {
    PATH: "/bin",
    HOME: "/Users/someone",
    OPENAI_API_KEY: "openai",
    ANTHROPIC_API_KEY: "anthropic",
    GITHUB_TOKEN: "github",
  };
  const codex = adapterEnvironment("codex-acp", "/iso", source);
  expect(Object.keys(codex).sort()).toEqual(
    [
      "CODEX_CONFIG",
      "CODEX_HOME",
      "HOME",
      "INITIAL_AGENT_MODE",
      "NO_BROWSER",
      "OPENAI_API_KEY",
      "PATH",
    ].sort()
  );
  expect(codex.HOME).toBe("/iso");
  expect(codex.INITIAL_AGENT_MODE).toBe("read-only");
  expect(JSON.parse(codex.CODEX_CONFIG!)).toMatchObject({
    mcp_servers: {},
    "sandbox_workspace_write.network_access": false,
    "sandbox_workspace_write.exclude_slash_tmp": true,
  });
  const claude = adapterEnvironment("claude-agent-acp", "/iso", source);
  expect(Object.keys(claude).sort()).toEqual(
    [
      "ANTHROPIC_API_KEY",
      "CLAUDE_CONFIG_DIR",
      "HOME",
      "NO_BROWSER",
      "PATH",
    ].sort()
  );
});

test("only the direct Codex backend satisfies strict mode", () => {
  expect(strictGaps(harnessCapabilities["codex-direct"])).toEqual([]);
  expect(strictGaps(harnessCapabilities["codex-acp"])).toEqual([
    "workcopyWrite",
    "networkControl",
    "configIsolation",
  ]);
  expect(strictGaps(harnessCapabilities["claude-agent-acp"])).toEqual([
    "workcopyWrite",
    "networkControl",
    "configIsolation",
  ]);
});
