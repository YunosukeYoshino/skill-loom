import type { NodeKind } from "../shared/remote-types";
import { applyNodeSync, type FetchLike } from "./connectClient";
import { isValidNodeKind } from "./domain/nodes";

export type ConnectAction = "register" | "sync";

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
};

type ParseResult =
  | { ok: true; value: ParsedConnectArgs }
  | { ok: false; error: string };

type ConnectEnv = Record<string, string | undefined>;

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const BODY_EXCERPT_LIMIT = 200;

type ValueFlag =
  | "--hub"
  | "--node"
  | "--name"
  | "--deck"
  | "--kind"
  | "--target"
  | "--token";

const VALUE_FLAGS: ReadonlySet<string> = new Set<ValueFlag>([
  "--hub",
  "--node",
  "--name",
  "--deck",
  "--kind",
  "--target",
  "--token",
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

export function parseConnectArgs(
  args: readonly string[],
  defaultTargetDir: string,
  env: ConnectEnv = process.env
): ParseResult {
  const action = args[0];
  if (action !== "register" && action !== "sync") {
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

export async function executeConnectAction(
  parsed: ParsedConnectArgs,
  fetchImpl?: FetchLike
): Promise<{ ok: true; payload: unknown } | { ok: false; error: string }> {
  return parsed.action === "register"
    ? runConnectRegister(parsed, fetchImpl)
    : runConnectSync(parsed, fetchImpl);
}
