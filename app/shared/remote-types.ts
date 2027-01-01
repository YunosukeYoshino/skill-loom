export type SkillManifestFile = {
  path: string;
  size: number;
  sha256: string;
  mode: number;
  binary: boolean;
  mimeType: string;
};

export type SkillManifestEntry = {
  name: string;
  description: string;
  treeHash: string;
  totalBytes: number;
  fileCount: number;
  frontmatter: Record<string, unknown>;
  files: SkillManifestFile[];
};

export type DeckKind = "project" | "shared";

export type DeckSummary = {
  name: string;
  kind: DeckKind;
  description: string;
  skillCount: number;
};

export type DeckManifest = {
  schemaVersion: 1;
  deck: string;
  deckKind: DeckKind;
  description: string;
  revision: string;
  generatedAt: string;
  skills: SkillManifestEntry[];
};

export type NodeKind =
  | "local-machine"
  | "muse-vm"
  | "grok-bot"
  | "hermes-profile";

export type NodeRecord = {
  id: string;
  name: string;
  kind: NodeKind;
  deck: string;
  hostname?: string;
  os?: string;
  agentTargets: string[];
  createdAt: string;
  updatedAt: string;
  lastSeenAt?: string;
  observedRevision?: string;
  driftSkills: string[];
  appliedSkills: string[];
  lastError?: string;
};

export type RegisterNodeRequest = {
  id?: string;
  name: string;
  kind: NodeKind;
  deck: string;
  hostname?: string;
  os?: string;
  agentTargets?: string[];
};

export type NodeDesiredResponse = {
  nodeId: string;
  deck: string;
  revision: string;
  manifest: DeckManifest;
};

export type NodeReportRequest = {
  observedRevision: string;
  driftSkills: string[];
  appliedSkills: string[];
  error?: string;
};

export type NodeSyncPlan = {
  nodeId: string;
  revision: string;
  toInstall: string[];
  toUpdate: string[];
  toRemove: string[];
  drifted: string[];
  unchanged: string[];
};

export type NodeSyncEvent = {
  type: "deck-updated" | "node-registered" | "node-reported" | "heartbeat";
  nodeId?: string;
  deck?: string;
  revision?: string;
  timestamp: string;
};

export type HubAuthMode =
  | "tailscale-and-bearer"
  | "tailscale-id"
  | "bearer"
  | "local-only";

export type RemoteOverviewDeck = DeckSummary & {
  revision?: string;
  skills: string[];
};

export type RemoteOverviewResponse = {
  hubAuthMode: HubAuthMode;
  decks: RemoteOverviewDeck[];
  coreSkills: string[];
  mcp: {
    port: number;
    authMode: "static-bearer" | "none (fail-closed)";
    publicResourceUrl?: string;
    allowedDecks: string[];
    includeCore: boolean;
  };
};
