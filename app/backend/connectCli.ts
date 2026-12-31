import type { NodeKind } from "../shared/remote-types";
import { applyNodeSync, type FetchLike } from "./connectClient";
import { watchNode, type WatchEvent } from "./connectWatch";
import { isValidNodeKind } from "./domain/nodes";

export type ConnectAction = "register" | "sync" | "watch";

export type ParsedConnectArgs = {
  action: ConnectAction;
  baseUrl: string;
  nodeId: string;
  name: string;
  deck: string;
  kind: NodeKind;
  targetDir: string;
  token?: string;
  dryRun: boolean;
  force: boolean;
  intervalSeconds: number;
};

type ParseResult =
  | { ok: true; value: ParsedConnectArgs }
  | { ok: false; error: string };

type ConnectEnv = Record<string, string | undefined>;

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const BODY_EXCERPT_LIMIT = 200;
const DEFAULT_WATCH_INTERVAL_SECONDS = 300;
const MIN_WATCH_INTERVAL_SECONDS = 5;
const MAX_WATCH_INTERVAL_SECONDS = 86_400;

type ValueFlag =
  | "--hub"
  | "--node"
  | "--name"
  | "--deck"
  | "--kind"
  | "--target"
  | "--token"
  | "--interval";

const VALUE_FLAGS: ReadonlySet<string> = new Set<ValueFlag>([
  "--hub",
  "--node",
  "--name",
  "--deck",
  "--kind",
  "--target",
  "--token",
  "--interval",
]);

function extractFlagValues(args: readonly string[]):
  | {
      ok: true;
      values: Partial<Record<ValueFlag, string>>;
      dryRun: boolean;
      force: boolean;
    }
  | { ok: false; error: string } {
  const values: Partial<Record<ValueFlag, string>> = {};
  let dryRun = false;
  let force = false;

  for (let i = 1; i < args.length; i += 1) {
    const arg = args[i]!;
    if (arg === "--dry-run") {
      dryRun = true;
      continue;
    }
    if (arg === "--force") {
      force = true;
      continue;
    }
    if (VALUE_FLAGS.has(arg)) {
      const next = args[i + 1];
      if (next === undefined || next.startsWith("-")) {
        return { ok: false, error: `Missing value for ${arg}` };
      }
      values[arg as ValueFlag] = next;
      i += 1;
      continue;
    }
    return { ok: false, error: `Unknown connect option: ${arg}` };
  }

  return { ok: true, values, dryRun, force };
}

function validateHubUrl(
  rawUrl: string,
  hasToken: boolean
): { ok: true; baseUrl: string } | { ok: false; error: string } {
  if (!rawUrl) {
    return {
      ok: false,
      error: "--hub URL (or MY_SKILLS_HUB_URL) is required",
    };
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, error: `Invalid --hub URL: ${rawUrl}` };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return {
      ok: false,
      error: `--hub URL must use https:// or http://: ${rawUrl}`,
    };
  }
  if (
    parsed.protocol === "http:" &&
    hasToken &&
    !LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())
  ) {
    return {
      ok: false,
      error:
        "Refusing to send --token over plaintext http:// to a non-localhost hub (use https:// or localhost)",
    };
  }
  return { ok: true, baseUrl: rawUrl.replace(/\/+$/, "") };
}

function parseIntervalSeconds(
  raw: string | undefined
): { ok: true; seconds: number } | { ok: false; error: string } {
  if (raw === undefined) {
    return { ok: true, seconds: DEFAULT_WATCH_INTERVAL_SECONDS };
  }
  if (!/^\d+$/.test(raw)) {
    return {
      ok: false,
      error: `Invalid --interval value: ${raw} (expected 0 or ${MIN_WATCH_INTERVAL_SECONDS}-${MAX_WATCH_INTERVAL_SECONDS} seconds)`,
    };
  }
  const seconds = Number(raw);
  if (
    seconds !== 0 &&
    (seconds < MIN_WATCH_INTERVAL_SECONDS ||
      seconds > MAX_WATCH_INTERVAL_SECONDS)
  ) {
    return {
      ok: false,
      error: `Invalid --interval value: ${raw} (expected 0 or ${MIN_WATCH_INTERVAL_SECONDS}-${MAX_WATCH_INTERVAL_SECONDS} seconds)`,
    };
  }
  return { ok: true, seconds };
}

export function parseConnectArgs(
  args: readonly string[],
  defaultTargetDir: string,
  env: ConnectEnv = process.env
): ParseResult {
  const action = args[0];
  if (action !== "register" && action !== "sync" && action !== "watch") {
    return { ok: false, error: `Unknown connect action: ${action ?? ""}` };
  }

  const extracted = extractFlagValues(args);
  if (!extracted.ok) return extracted;

  const { values, dryRun, force } = extracted;
  const rawKind = values["--kind"] ?? "local-machine";
  if (!isValidNodeKind(rawKind)) {
    return {
      ok: false,
      error: `Invalid --kind value: ${rawKind} (expected local-machine, muse-vm, grok-bot, or hermes-profile)`,
    };
  }

  const interval = parseIntervalSeconds(values["--interval"]);
  if (!interval.ok) return interval;

  const token = values["--token"] ?? env.MY_SKILLS_HUB_TOKEN;
  const hubCheck = validateHubUrl(
    values["--hub"] ?? env.MY_SKILLS_HUB_URL ?? "",
    Boolean(token)
  );
  if (!hubCheck.ok) return hubCheck;

  return {
    ok: true,
    value: {
      action,
      baseUrl: hubCheck.baseUrl,
      nodeId: values["--node"] ?? env.MY_SKILLS_NODE_ID ?? "",
      name: values["--name"] ?? "",
      deck: values["--deck"] ?? "",
      kind: rawKind,
      targetDir: values["--target"] ?? defaultTargetDir,
      token,
      dryRun,
      force,
      intervalSeconds: interval.seconds,
    },
  };
}

function bodyExcerpt(rawText: string): string {
  const compact = rawText.replace(/\s+/g, " ").trim();
  if (!compact) return "(empty response body)";
  return compact.length > BODY_EXCERPT_LIMIT
    ? `${compact.slice(0, BODY_EXCERPT_LIMIT)}...`
    : compact;
}

function tryParseJson(
  rawText: string
): { ok: true; data: unknown } | { ok: false } {
  try {
    return { ok: true, data: JSON.parse(rawText) };
  } catch {
    return { ok: false };
  }
}

export async function runConnectRegister(
  parsed: ParsedConnectArgs,
  fetchImpl: FetchLike = fetch
): Promise<{ ok: true; payload: unknown } | { ok: false; error: string }> {
  if (!parsed.name || !parsed.deck) {
    return {
      ok: false,
      error: "connect register requires --name and --deck",
    };
  }

  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (parsed.token) headers.authorization = `Bearer ${parsed.token}`;

  const res = await fetchImpl(
    new Request(`${parsed.baseUrl}/api/nodes/register`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        ...(parsed.nodeId ? { id: parsed.nodeId } : {}),
        name: parsed.name,
        kind: parsed.kind,
        deck: parsed.deck,
      }),
    })
  );

  const rawText = await res.text();
  const json = tryParseJson(rawText);

  if (!res.ok) {
    const detail = json.ok ? JSON.stringify(json.data) : bodyExcerpt(rawText);
    return {
      ok: false,
      error: `Hub register failed (HTTP ${res.status}): ${detail}`,
    };
  }

  if (!json.ok) {
    return {
      ok: false,
      error: `Hub register returned invalid JSON (HTTP ${res.status}): ${bodyExcerpt(rawText)}`,
    };
  }

  return { ok: true, payload: json.data };
}

async function runConnectSync(
  parsed: ParsedConnectArgs,
  fetchImpl?: FetchLike
): Promise<{ ok: true; payload: unknown } | { ok: false; error: string }> {
  if (!parsed.nodeId) {
    return {
      ok: false,
      error: "connect sync requires --node ID (or MY_SKILLS_NODE_ID)",
    };
  }
  const result = await applyNodeSync({
    hubUrl: parsed.baseUrl,
    nodeId: parsed.nodeId,
    targetDir: parsed.targetDir,
    token: parsed.token,
    dryRun: parsed.dryRun,
    force: parsed.force,
    fetchImpl,
  });
  return { ok: true, payload: result };
}

export type RunConnectWatchOptions = {
  signal?: AbortSignal;
  onEvent?: (event: WatchEvent) => void;
  fetchImpl?: FetchLike;
};

export async function runConnectWatch(
  parsed: ParsedConnectArgs,
  options?: RunConnectWatchOptions
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!parsed.nodeId) {
    return {
      ok: false,
      error: "connect watch requires --node ID (or MY_SKILLS_NODE_ID)",
    };
  }
  await watchNode({
    hubUrl: parsed.baseUrl,
    nodeId: parsed.nodeId,
    targetDir: parsed.targetDir,
    token: parsed.token,
    dryRun: parsed.dryRun,
    force: parsed.force,
    fallbackIntervalMs: parsed.intervalSeconds * 1000,
    signal: options?.signal,
    onEvent: options?.onEvent,
    fetchImpl: options?.fetchImpl,
  });
  return { ok: true };
}

export function formatWatchEventText(event: WatchEvent): string {
  switch (event.type) {
    case "connected":
      return `[${event.timestamp}] connected node=${event.nodeId} attempt=${event.attempt}`;
    case "sync-complete": {
      const { plan, applied } = event.result;
      return `[${event.timestamp}] sync (${event.trigger}) node=${event.nodeId} rev=${plan.revision.slice(0, 8)} applied=${applied} +${plan.toInstall.length} ~${plan.toUpdate.length} -${plan.toRemove.length} drift=${plan.drifted.length}`;
    }
    case "sync-error":
      return `[${event.timestamp}] sync-error (${event.trigger}) node=${event.nodeId}: ${event.error}`;
    case "disconnected":
      return `[${event.timestamp}] disconnected node=${event.nodeId} (${event.reason}); retry in ${event.retryInMs}ms`;
    case "stopped":
      return `[${event.timestamp}] stopped node=${event.nodeId}`;
  }
}

export async function executeConnectAction(
  parsed: ParsedConnectArgs,
  fetchImpl?: FetchLike
): Promise<{ ok: true; payload: unknown } | { ok: false; error: string }> {
  if (parsed.action === "register") {
    return runConnectRegister(parsed, fetchImpl);
  }
  if (parsed.action === "watch") {
    const outcome = await runConnectWatch(parsed, { fetchImpl });
    return outcome.ok ? { ok: true, payload: { stopped: true } } : outcome;
  }
  return runConnectSync(parsed, fetchImpl);
}
