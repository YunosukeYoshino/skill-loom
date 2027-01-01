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

type ValidatedRegisterInput = {
  id: string;
  name: string;
  kind: NodeKind;
  deck: string;
  hostname?: string;
  os?: string;
  agentTargets?: string[];
};

const eventListeners = new Set<NodeEventListener>();

export function assertNodeId(id: string): void {
  if (typeof id !== "string" || !NODE_ID_PATTERN.test(id)) {
    throw new ValueError(`Invalid node id: ${String(id)}`);
  }
}

export function isValidNodeKind(kind: string): kind is NodeKind {
  return VALID_NODE_KINDS.has(kind as NodeKind);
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

function assertWithinNodesDir(base: string, target: string, id: string): void {
  const rel = relative(base, target);
  if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new ValueError(`Node path escapes nodes directory: ${id}`);
  }
}

function nodeRecordPath(id: string): string {
  assertNodeId(id);
  const base = resolve(nodesDir());
  const target = resolve(base, `${id}.json`);
  assertWithinNodesDir(base, target, id);
  assertWithinNodesDir(canonicalPath(base), canonicalPath(target), id);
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

function assertOptionalString(value: unknown, label: string): void {
  if (value !== undefined && typeof value !== "string") {
    throw new ValueError(`${label} must be a string`);
  }
}

function parseAgentTargets(targets: unknown): string[] | undefined {
  if (targets === undefined) return undefined;
  const valid =
    Array.isArray(targets) &&
    targets.every((t) => typeof t === "string" && t.trim().length > 0);
  if (!valid) {
    throw new ValueError(
      "Node agentTargets must be an array of non-empty strings"
    );
  }
  return targets.map((t) => t.trim());
}

function parseRegisterInput(
  input: RegisterNodeRequest
): ValidatedRegisterInput {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new ValueError("Expected register node request object");
  }
  if (typeof input.name !== "string" || !input.name.trim()) {
    throw new ValueError("Node name is required");
  }
  if (!VALID_NODE_KINDS.has(input.kind)) {
    throw new ValueError(`Invalid node kind: ${String(input.kind)}`);
  }
  assertOptionalString(input.hostname, "Node hostname");
  assertOptionalString(input.os, "Node os");

  const name = input.name.trim();
  const deck = validateDeckName(input.deck);
  const agentTargets = parseAgentTargets(input.agentTargets);
  const id = input.id !== undefined ? input.id : slugifyNodeName(name);
  assertNodeId(id);

  return {
    id,
    name,
    kind: input.kind,
    deck,
    hostname: input.hostname,
    os: input.os,
    agentTargets,
  };
}

function assignIfDefined<K extends keyof NodeRecord>(
  record: NodeRecord,
  key: K,
  value: NodeRecord[K] | undefined
): void {
  if (value !== undefined) record[key] = value;
}

function buildRegisteredNodeRecord(
  validated: ValidatedRegisterInput,
  existing: NodeRecord | undefined,
  now: string
): NodeRecord {
  const prev = existing ?? ({} as Partial<NodeRecord>);
  const record: NodeRecord = {
    id: validated.id,
    name: validated.name,
    kind: validated.kind,
    deck: validated.deck,
    agentTargets: validated.agentTargets ?? prev.agentTargets ?? [],
    createdAt: prev.createdAt ?? now,
    updatedAt: now,
    driftSkills: prev.driftSkills ?? [],
    appliedSkills: prev.appliedSkills ?? [],
  };
  assignIfDefined(record, "hostname", validated.hostname ?? prev.hostname);
  assignIfDefined(record, "os", validated.os ?? prev.os);
  assignIfDefined(record, "lastSeenAt", prev.lastSeenAt);
  assignIfDefined(record, "observedRevision", prev.observedRevision);
  assignIfDefined(record, "lastError", prev.lastError);
  return record;
}

function assertStringArray(value: unknown, label: string): void {
  if (!Array.isArray(value) || !value.every((s) => typeof s === "string")) {
    throw new ValueError(`${label} must be an array of strings`);
  }
}

function validateReportInput(report: NodeReportRequest): void {
  if (typeof report !== "object" || report === null || Array.isArray(report)) {
    throw new ValueError("Expected node report object");
  }
  if (
    typeof report.observedRevision !== "string" ||
    !report.observedRevision.trim()
  ) {
    throw new ValueError("observedRevision must be a non-empty string");
  }
  assertStringArray(report.driftSkills, "driftSkills");
  assertStringArray(report.appliedSkills, "appliedSkills");
  assertOptionalString(report.error, "error");
}

export function subscribeNodeEvents(listener: NodeEventListener): () => void {
  eventListeners.add(listener);
  return () => {
    eventListeners.delete(listener);
  };
}

export function publishNodeEvent(event: NodeSyncEvent): void {
  for (const listener of [...eventListeners]) {
    try {
      listener(event);
    } catch {
      // Prevent one disconnected SSE subscriber from blocking other listeners.
    }
  }
}

export function registerNode(input: RegisterNodeRequest): NodeRecord {
  const validated = parseRegisterInput(input);
  const manifest = buildDeckManifest(validated.deck);
  const path = nodeRecordPath(validated.id);
  const existing = existsSync(path)
    ? readNodeRecordFile(path, validated.id)
    : undefined;
  const now = new Date().toISOString();
  const record = buildRegisteredNodeRecord(validated, existing, now);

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

export function listNodes(): NodeRecord[] {
  const dir = nodesDir();
  if (!existsSync(dir)) return [];

  const records: NodeRecord[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    const id = entry.name.slice(0, -".json".length);
    if (!NODE_ID_PATTERN.test(id)) continue;
    records.push(readNodeRecordFile(join(dir, entry.name), id));
  }

  records.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return records;
}

export function getNode(id: string): NodeRecord {
  const path = nodeRecordPath(id);
  if (!existsSync(path)) {
    throw new NotFoundError(`Node not found: ${id}`);
  }
  return readNodeRecordFile(path, id);
}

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
  if (nextDeck !== existing.deck) {
    delete updated.observedRevision;
    delete updated.lastError;
  }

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

export function reportNodeStatus(
  id: string,
  report: NodeReportRequest
): NodeRecord {
  const existing = getNode(id);
  validateReportInput(report);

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
