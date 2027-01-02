import type {
  HubAuthMode,
  NodeKind,
  NodeRecord,
  RemoteOverviewDeck,
} from "@shared/remote-types";

export type NodeSyncState = "synced" | "drift" | "error" | "pending";
export type RemoteClientId = "grok" | "muse" | "claude";

export const NODE_KINDS: readonly NodeKind[] = [
  "local-machine",
  "muse-vm",
  "grok-bot",
  "hermes-profile",
];

export type NodesKpiSummary = {
  total: number;
  synced: number;
  drifted: number;
  pending: number;
  localCount: number;
  remoteCount: number;
  firstDriftedLabel: string | null;
};

export function nodeSyncState(
  node: NodeRecord,
  desiredRevision?: string
): NodeSyncState {
  if (node.lastError) return "error";
  if (node.driftSkills.length > 0) return "drift";
  if (!node.observedRevision) return "pending";
  if (desiredRevision && node.observedRevision !== desiredRevision) {
    return "pending";
  }
  return "synced";
}

export function deckRevisionMap(
  decks: readonly RemoteOverviewDeck[]
): ReadonlyMap<string, string> {
  const map = new Map<string, string>();
  for (const deck of decks) {
    if (deck.revision) map.set(deck.name, deck.revision);
  }
  return map;
}

export function summarizeNodes(
  nodes: readonly NodeRecord[],
  desiredRevisions?: ReadonlyMap<string, string>
): NodesKpiSummary {
  let synced = 0;
  let drifted = 0;
  let pending = 0;
  let localCount = 0;
  let remoteCount = 0;
  let firstDriftedLabel: string | null = null;

  for (const node of nodes) {
    if (node.kind === "local-machine") localCount += 1;
    else remoteCount += 1;

    const state = nodeSyncState(node, desiredRevisions?.get(node.deck));
    if (state === "synced") synced += 1;
    else if (state === "drift") {
      drifted += 1;
      if (!firstDriftedLabel) {
        firstDriftedLabel = `${node.id} · ${node.driftSkills[0]}`;
      }
    } else if (state === "pending") {
      pending += 1;
    }
  }

  return {
    total: nodes.length,
    synced,
    drifted,
    pending,
    localCount,
    remoteCount,
    firstDriftedLabel,
  };
}

export function shortRevision(revision?: string): string {
  if (!revision) return "—";
  return revision.slice(0, 8);
}

export function hubAuthLabel(mode: HubAuthMode): string {
  switch (mode) {
    case "tailscale-and-bearer":
      return "Tailscale ID + Bearer";
    case "tailscale-id":
      return "Tailscale ID";
    case "bearer":
      return "Bearer Token";
    case "local-only":
      return "Loopback Only";
  }
}

export function countExposedSkills(
  decks: readonly RemoteOverviewDeck[],
  selectedDecks: ReadonlySet<string>,
  options?: { includeCore?: boolean; coreSkills?: readonly string[] }
): number {
  const unique = new Set<string>();
  let matchedDecks = 0;
  for (const deck of decks) {
    if (!selectedDecks.has(deck.name)) continue;
    matchedDecks += 1;
    for (const skill of deck.skills) unique.add(skill);
  }
  if (matchedDecks > 0 && options?.includeCore && options.coreSkills) {
    for (const skill of options.coreSkills) unique.add(skill);
  }
  return unique.size;
}

export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

export function buildConnectWatchCommand(
  hubOrigin: string,
  nodeId: string
): string {
  const cleanOrigin = hubOrigin.replace(/\/+$/, "");
  return `./skill-loom connect watch --hub ${shellQuote(cleanOrigin)} --node ${shellQuote(nodeId)}`;
}

export function buildConnectSyncCommand(
  hubOrigin: string,
  nodeId: string,
  force = false
): string {
  const cleanOrigin = hubOrigin.replace(/\/+$/, "");
  const suffix = force ? " --force" : "";
  return `./skill-loom connect sync --hub ${shellQuote(cleanOrigin)} --node ${shellQuote(nodeId)}${suffix}`;
}

export function buildMcpLaunchCommand(
  selectedDecks: readonly string[],
  port: number,
  includeCore = false
): string {
  const deckCsv = [...selectedDecks].sort().join(",");
  return `MY_SKILLS_MCP_DECKS=${shellQuote(deckCsv)} MY_SKILLS_MCP_PORT=${port} MY_SKILLS_MCP_INCLUDE_CORE=${includeCore ? 1 : 0} ./skill-loom mcp`;
}

export function normalizeMcpEndpoint(mcpUrl: string): string {
  const base = mcpUrl.replace(/\/+$/, "");
  return base.endsWith("/mcp") ? base : `${base}/mcp`;
}

export function buildClientSnippet(
  client: RemoteClientId,
  mcpUrl: string
): string {
  const endpoint = normalizeMcpEndpoint(mcpUrl);

  if (client === "grok") {
    return [
      "# Grok Bot — Remote MCP (Streamable HTTP over Public HTTPS)",
      `Endpoint : ${endpoint}`,
      "Transport: Streamable HTTP (not SSE)",
      "Auth     : Bearer token / OAuth 2.1 (scope: skills:read)",
      "Surface  : 5 Read-Only Tools (readOnlyHint: true, outputSchema)",
    ].join("\n");
  }

  if (client === "muse") {
    return [
      "# Meta Muse — Remote MCP Connector (OAuth DCR) / Local Muse Code",
      `Connector: ${endpoint}`,
      "Discovery: /.well-known/oauth-protected-resource (RFC 9728)",
      "Tier     : Read-Only (5 tools / max 200)",
      "Local CLI: Muse Code reads ~/.agents/skills directly via Plane 1",
    ].join("\n");
  }

  return JSON.stringify(
    {
      mcpServers: {
        "skill-loom-remote": {
          type: "http",
          url: endpoint,
          headers: {
            Authorization: "Bearer ${SKILL_LOOM_MCP_TOKEN}",
          },
        },
      },
    },
    null,
    2
  );
}
