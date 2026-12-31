/**
 * Plane 1 (Tailnet Hub / Nodes) と Plane 2 (Read-Only Remote MCP / REST) で共有する
 * Manifest・Blob・Node 同期契約。
 */

export type SkillManifestFile = {
  /** スキルディレクトリからの相対パス（POSIX `/` 区切り）。 */
  path: string;
  size: number;
  /** Raw bytes の lowercase hex SHA-256（64 文字）。 */
  sha256: string;
  /** POSIX 実行ビット反映用のパーミッション（例: 0o644 / 0o755）。 */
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
  /** 全スキルの (name, treeHash) から決定論的に算出される SHA-256。 */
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
