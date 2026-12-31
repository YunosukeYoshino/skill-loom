/**
 * Plane 1 (Tailnet Hub) の Node レジストリと Desired/Report 状態管理。
 *
 * 各 Node は `nodesDir()` 配下の `<nodeId>.json` に `writeSkillJson` で原子的に永続化する。
 * SSE 通知向けに軽量なインメモリ pub/sub を提供する。
 */

import { existsSync, lstatSync, readdirSync, unlinkSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import type {
  NodeDesiredResponse,
  NodeKind,
  NodeRecord,
  NodeReportRequest,
  NodeSyncEvent,
  RegisterNodeRequest,
} from "../../shared/remote-types";
import { canonicalPath } from "./catalogPaths";
import { nodesDir } from "./config";
import { NotFoundError, ValueError } from "./errors";
import { readJsonFile } from "./json-file";
import { writeSkillJson } from "./skill-files";
import { buildDeckManifest } from "./skill-manifest";

const NODE_ID_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;

const VALID_NODE_KINDS: ReadonlySet<NodeKind> = new Set([
  "local-machine",
  "muse-vm",
  "grok-bot",
  "hermes-profile",
]);

type NodeEventListener = (event: NodeSyncEvent) => void;

const eventListeners = new Set<NodeEventListener>();

export function assertNodeId(id: string): void {
  if (typeof id !== "string" || !NODE_ID_PATTERN.test(id)) {
    throw new ValueError(`Invalid node id: ${String(id)}`);
  }
}

function slugifyNodeName(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
    .replace(/-+$/g, "");
  if (!NODE_ID_PATTERN.test(slug)) {
    throw new ValueError(`Cannot derive valid node id from name: ${name}`);
  }
  return slug;
}

function nodeRecordPath(id: string): string {
  assertNodeId(id);
  const base = resolve(nodesDir());
  const target = resolve(base, `${id}.json`);
  const rel = relative(base, target);
  if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new ValueError(`Node path escapes nodes directory: ${id}`);
  }
  const realBase = canonicalPath(base);
  const realTarget = canonicalPath(target);
  const realRel = relative(realBase, realTarget);
  if (
    !realRel ||
    realRel === ".." ||
    realRel.startsWith(`..${sep}`) ||
    isAbsolute(realRel)
  ) {
    throw new ValueError(`Node path escapes nodes directory: ${id}`);
  }
  return target;
}

function validateDeckName(deck: string): string {
  if (typeof deck !== "string" || !deck.trim()) {
    throw new ValueError("Deck name is required");
  }
  return deck.trim();
}

function readNodeRecordFile(path: string, id: string): NodeRecord {
  const stat = lstatSync(path);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new ValueError(`Invalid node record file: ${id}`);
  }
  const parsed = readJsonFile(path);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new ValueError(`Corrupted node record: ${id}`);
  }
  return parsed as NodeRecord;
}

/** SSE 通知イベントを購読する。返却される関数で購読を解除できる。 */
export function subscribeNodeEvents(listener: NodeEventListener): () => void {
  eventListeners.add(listener);
  return () => {
    eventListeners.delete(listener);
  };
}

/** 登録済みの全リスナーへイベントを配信する。個別リスナーの例外は握り潰して他へ影響させない。 */
export function publishNodeEvent(event: NodeSyncEvent): void {
  for (const listener of [...eventListeners]) {
    try {
      listener(event);
    } catch {
      // 切断済み SSE ストリーム等のエラーは他の購読者へ波及させない
    }
  }
}

/** Node を新規登録、または既存 ID のメタデータを冪等に更新する。 */
export function registerNode(input: RegisterNodeRequest): NodeRecord {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new ValueError("Expected register node request object");
  }
  if (typeof input.name !== "string" || !input.name.trim()) {
    throw new ValueError("Node name is required");
  }
  const name = input.name.trim();
  if (!VALID_NODE_KINDS.has(input.kind)) {
    throw new ValueError(`Invalid node kind: ${String(input.kind)}`);
  }
  const deck = validateDeckName(input.deck);
  if (input.hostname !== undefined && typeof input.hostname !== "string") {
    throw new ValueError("Node hostname must be a string");
  }
  if (input.os !== undefined && typeof input.os !== "string") {
    throw new ValueError("Node os must be a string");
  }
  if (
    input.agentTargets !== undefined &&
    (!Array.isArray(input.agentTargets) ||
      !input.agentTargets.every(
        (t) => typeof t === "string" && t.trim().length > 0
      ))
  ) {
    throw new ValueError(
      "Node agentTargets must be an array of non-empty strings"
    );
  }

  const id = input.id !== undefined ? input.id : slugifyNodeName(name);
  assertNodeId(id);

  // Deck 存在検証（存在しない場合は UnknownDeckError）
  const manifest = buildDeckManifest(deck);

  const path = nodeRecordPath(id);
  const existing = existsSync(path) ? readNodeRecordFile(path, id) : undefined;
  const now = new Date().toISOString();

  const record: NodeRecord = {
    id,
    name,
    kind: input.kind,
    deck,
    ...(input.hostname !== undefined
      ? { hostname: input.hostname }
      : existing?.hostname !== undefined
        ? { hostname: existing.hostname }
        : {}),
    ...(input.os !== undefined
      ? { os: input.os }
      : existing?.os !== undefined
        ? { os: existing.os }
        : {}),
    agentTargets:
      input.agentTargets !== undefined
        ? input.agentTargets.map((t) => t.trim())
        : (existing?.agentTargets ?? []),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    ...(existing?.lastSeenAt !== undefined
      ? { lastSeenAt: existing.lastSeenAt }
      : {}),
    ...(existing?.observedRevision !== undefined
      ? { observedRevision: existing.observedRevision }
      : {}),
    driftSkills: existing?.driftSkills ?? [],
    appliedSkills: existing?.appliedSkills ?? [],
    ...(existing?.lastError !== undefined
      ? { lastError: existing.lastError }
      : {}),
  };

  writeSkillJson(path, record);
  publishNodeEvent({
    type: "node-registered",
    nodeId: record.id,
    deck: record.deck,
    revision: manifest.revision,
    timestamp: now,
  });

  return record;
}

/** 登録済み全 Node を決定論的 ID 昇順で返す。 */
export function listNodes(): NodeRecord[] {
  const dir = nodesDir();
  if (!existsSync(dir)) return [];

  const records: NodeRecord[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    const id = entry.name.slice(0, -".json".length);
    if (!NODE_ID_PATTERN.test(id)) continue;
    const fullPath = join(dir, entry.name);
    records.push(readNodeRecordFile(fullPath, id));
  }

  records.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return records;
}

/** 指定 ID の Node レコードを取得する。無ければ NotFoundError。 */
export function getNode(id: string): NodeRecord {
  const path = nodeRecordPath(id);
  if (!existsSync(path)) {
    throw new NotFoundError(`Node not found: ${id}`);
  }
  return readNodeRecordFile(path, id);
}

/** 指定 ID の Node を登録解除する。無ければ NotFoundError。 */
export function unregisterNode(id: string): void {
  const path = nodeRecordPath(id);
  if (!existsSync(path)) {
    throw new NotFoundError(`Node not found: ${id}`);
  }
  const stat = lstatSync(path);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new ValueError(`Invalid node record file: ${id}`);
  }
  unlinkSync(path);
}

/** 指定 Node の割当 Deck を変更し、`deck-updated` イベントを発行する。 */
export function assignNodeDeck(id: string, deck: string): NodeRecord {
  const existing = getNode(id);
  const nextDeck = validateDeckName(deck);
  const manifest = buildDeckManifest(nextDeck);

  const now = new Date().toISOString();
  const updated: NodeRecord = {
    ...existing,
    deck: nextDeck,
    updatedAt: now,
  };

  writeSkillJson(nodeRecordPath(id), updated);
  publishNodeEvent({
    type: "deck-updated",
    nodeId: updated.id,
    deck: updated.deck,
    revision: manifest.revision,
    timestamp: now,
  });

  return updated;
}

/** 指定 Node の Desired Manifest を構築して返す。 */
export function getNodeDesired(
  id: string,
  options?: { includeCore?: boolean }
): NodeDesiredResponse {
  const node = getNode(id);
  const manifest = buildDeckManifest(node.deck, {
    includeCore: options?.includeCore,
  });
  return {
    nodeId: node.id,
    deck: node.deck,
    revision: manifest.revision,
    manifest,
  };
}

/** Node からの同期結果レポートを保存し、`node-reported` イベントを発行する。 */
export function reportNodeStatus(
  id: string,
  report: NodeReportRequest
): NodeRecord {
  const existing = getNode(id);
  if (typeof report !== "object" || report === null || Array.isArray(report)) {
    throw new ValueError("Expected node report object");
  }
  if (
    typeof report.observedRevision !== "string" ||
    !report.observedRevision.trim()
  ) {
    throw new ValueError("observedRevision must be a non-empty string");
  }
  if (
    !Array.isArray(report.driftSkills) ||
    !report.driftSkills.every((s) => typeof s === "string")
  ) {
    throw new ValueError("driftSkills must be an array of strings");
  }
  if (
    !Array.isArray(report.appliedSkills) ||
    !report.appliedSkills.every((s) => typeof s === "string")
  ) {
    throw new ValueError("appliedSkills must be an array of strings");
  }
  if (report.error !== undefined && typeof report.error !== "string") {
    throw new ValueError("error must be a string");
  }

  const now = new Date().toISOString();
  const updated: NodeRecord = {
    ...existing,
    updatedAt: now,
    lastSeenAt: now,
    observedRevision: report.observedRevision,
    driftSkills: [...report.driftSkills],
    appliedSkills: [...report.appliedSkills],
  };

  if (report.error) {
    updated.lastError = report.error;
  } else {
    delete updated.lastError;
  }

  writeSkillJson(nodeRecordPath(id), updated);
  publishNodeEvent({
    type: "node-reported",
    nodeId: updated.id,
    deck: updated.deck,
    revision: updated.observedRevision,
    timestamp: now,
  });

  return updated;
}
