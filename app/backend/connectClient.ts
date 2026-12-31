import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type {
  NodeDesiredResponse,
  NodeReportRequest,
  NodeSyncPlan,
  SkillManifestEntry,
} from "../shared/remote-types";
import { canonicalPath } from "./domain/catalogPaths";
import { ValueError } from "./domain/errors";
import { readJsonFile } from "./domain/json-file";
import { assertNodeId } from "./domain/nodes";
import { trashPath } from "./domain/projection";
import {
  assertSkillName,
  skillFilePath,
  skillTreeHash,
  writeSkillJson,
} from "./domain/skill-files";

export const NODE_STATE_FILENAME = ".skill-loom-node-state.json";

const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/;

type NodeLocalState = {
  schemaVersion: 1;
  nodeId: string;
  revision: string;
  managed: Record<string, { treeHash: string }>;
};

export type FetchLike =
  | typeof fetch
  | ((request: Request) => Response | Promise<Response>);

export type ApplyNodeSyncOptions = {
  hubUrl: string;
  nodeId: string;
  targetDir: string;
  token?: string;
  force?: boolean;
  dryRun?: boolean;
  fetchImpl?: FetchLike;
};

export type ApplyNodeSyncResult = {
  plan: NodeSyncPlan;
  applied: boolean;
  reportSent: boolean;
};

type MutablePlanBuckets = {
  toInstall: string[];
  toUpdate: string[];
  toRemove: string[];
  drifted: string[];
  unchanged: string[];
};

function sortLex(items: string[]): string[] {
  return [...items].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function pathExistsNoFollow(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNodeLocalState(value: unknown): value is NodeLocalState {
  if (!isPlainObject(value)) return false;
  return (
    value.schemaVersion === 1 &&
    typeof value.nodeId === "string" &&
    typeof value.revision === "string" &&
    isPlainObject(value.managed)
  );
}

function resolveSafeSkillDir(targetDir: string, skillName: string): string {
  assertSkillName(skillName);
  const root = resolve(targetDir);
  const candidate = resolve(root, skillName);
  const rel = relative(root, candidate);
  if (rel !== skillName || isAbsolute(rel) || rel.includes(sep)) {
    throw new ValueError(`Skill directory escapes targetDir: ${skillName}`);
  }
  const realRoot = canonicalPath(root);
  const realParent = canonicalPath(dirname(candidate));
  if (realParent !== realRoot) {
    throw new ValueError(`Skill directory escapes targetDir: ${skillName}`);
  }
  return candidate;
}

function readLocalState(targetDir: string): NodeLocalState | undefined {
  const statePath = join(targetDir, NODE_STATE_FILENAME);
  if (!existsSync(statePath)) return undefined;
  const parsed = readJsonFile(statePath);
  if (!isPlainObject(parsed)) {
    throw new ValueError(`Corrupted node state file: ${statePath}`);
  }
  if (!isNodeLocalState(parsed)) {
    throw new ValueError(`Invalid node state schema: ${statePath}`);
  }
  return parsed;
}

function safeCurrentTreeHash(skillDir: string): string | null {
  try {
    const stat = lstatSync(skillDir);
    if (stat.isSymbolicLink() || !stat.isDirectory()) return null;
    return skillTreeHash(skillDir);
  } catch {
    return null;
  }
}

function classifyDesiredSkill(
  skill: SkillManifestEntry,
  targetDir: string,
  managed: Record<string, { treeHash: string }>,
  buckets: MutablePlanBuckets
): void {
  const skillDir = resolveSafeSkillDir(targetDir, skill.name);
  if (!pathExistsNoFollow(skillDir)) {
    buckets.toInstall.push(skill.name);
    return;
  }
  const managedEntry = managed[skill.name];
  if (!managedEntry) return;

  const actualHash = safeCurrentTreeHash(skillDir);
  if (actualHash !== managedEntry.treeHash) {
    buckets.drifted.push(skill.name);
  } else if (managedEntry.treeHash === skill.treeHash) {
    buckets.unchanged.push(skill.name);
  } else {
    buckets.toUpdate.push(skill.name);
  }
}

function classifyDroppedManagedSkill(
  name: string,
  managedEntry: { treeHash: string },
  targetDir: string,
  buckets: MutablePlanBuckets
): void {
  const skillDir = resolveSafeSkillDir(targetDir, name);
  if (!pathExistsNoFollow(skillDir)) {
    buckets.toRemove.push(name);
    return;
  }
  const actualHash = safeCurrentTreeHash(skillDir);
  if (actualHash !== managedEntry.treeHash) {
    buckets.drifted.push(name);
  } else {
    buckets.toRemove.push(name);
  }
}

function planNodeSync(
  desired: NodeDesiredResponse,
  targetDir: string
): NodeSyncPlan {
  const state = readLocalState(targetDir);
  const managed = state?.managed ?? {};
  const buckets: MutablePlanBuckets = {
    toInstall: [],
    toUpdate: [],
    toRemove: [],
    drifted: [],
    unchanged: [],
  };

  const desiredNames = new Set<string>();
  for (const skill of desired.manifest.skills) {
    assertSkillName(skill.name);
    desiredNames.add(skill.name);
    classifyDesiredSkill(skill, targetDir, managed, buckets);
  }

  for (const [name, managedEntry] of Object.entries(managed)) {
    if (desiredNames.has(name)) continue;
    classifyDroppedManagedSkill(name, managedEntry, targetDir, buckets);
  }

  return {
    nodeId: desired.nodeId,
    revision: desired.revision,
    toInstall: sortLex(buckets.toInstall),
    toUpdate: sortLex(buckets.toUpdate),
    toRemove: sortLex(buckets.toRemove),
    drifted: sortLex(buckets.drifted),
    unchanged: sortLex(buckets.unchanged),
  };
}

function sha256Hex(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

function buildAuthHeaders(
  token: string | undefined,
  extra?: Record<string, string>
): Headers {
  const headers = new Headers(extra);
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  return headers;
}

async function fetchBlobVerified(
  fetchFn: FetchLike,
  baseUrl: string,
  sha256: string,
  token: string | undefined,
  label: string
): Promise<Uint8Array> {
  if (!SHA256_HEX_PATTERN.test(sha256)) {
    throw new ValueError(`Invalid blob SHA-256 for ${label}: ${sha256}`);
  }
  const url = `${baseUrl}/api/blobs/${sha256}`;
  const res = await fetchFn(
    new Request(url, {
      method: "GET",
      headers: buildAuthHeaders(token),
    })
  );
  if (!res.ok) {
    throw new Error(
      `Failed to fetch blob ${sha256} for ${label}: HTTP ${res.status}`
    );
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  const actualSha = sha256Hex(bytes);
  if (actualSha !== sha256) {
    throw new ValueError(
      `Blob SHA-256 mismatch for ${label}: expected ${sha256}, got ${actualSha}`
    );
  }
  return bytes;
}

function replaceSkillDirAtomically(
  stagedSkillDir: string,
  finalSkillDir: string,
  backupDir: string
): void {
  if (!pathExistsNoFollow(finalSkillDir)) {
    renameSync(stagedSkillDir, finalSkillDir);
    return;
  }
  const stat = lstatSync(finalSkillDir);
  if (stat.isSymbolicLink()) {
    throw new ValueError(
      `Refusing to overwrite symlink skill directory: ${finalSkillDir}`
    );
  }
  renameSync(finalSkillDir, backupDir);
  try {
    renameSync(stagedSkillDir, finalSkillDir);
  } catch (error) {
    try {
      renameSync(backupDir, finalSkillDir);
    } catch {
      // Preserve the original replacement failure over rollback error.
    }
    throw error;
  }
}

async function fetchDesiredManifest(
  fetchFn: FetchLike,
  baseUrl: string,
  nodeId: string,
  token?: string
): Promise<NodeDesiredResponse> {
  const url = `${baseUrl}/api/nodes/${encodeURIComponent(nodeId)}/desired`;
  const res = await fetchFn(
    new Request(url, { method: "GET", headers: buildAuthHeaders(token) })
  );
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(
      `Failed to fetch desired manifest (${res.status}): ${detail}`
    );
  }
  return (await res.json()) as NodeDesiredResponse;
}

function partitionSyncActions(
  plan: NodeSyncPlan,
  desired: NodeDesiredResponse,
  force: boolean
): {
  skillsToWrite: SkillManifestEntry[];
  deleteList: string[];
  remainingDrifted: string[];
} {
  const desiredByName = new Map<string, SkillManifestEntry>(
    desired.manifest.skills.map((skill) => [skill.name, skill])
  );
  const writeNames = new Set<string>([...plan.toInstall, ...plan.toUpdate]);
  const deleteNames = new Set<string>(plan.toRemove);
  const remainingDrifted: string[] = [];

  for (const name of plan.drifted) {
    if (!force) {
      remainingDrifted.push(name);
      continue;
    }
    if (desiredByName.has(name)) writeNames.add(name);
    else deleteNames.add(name);
  }

  const skillsToWrite = sortLex([...writeNames]).map((name) => {
    const entry = desiredByName.get(name);
    if (!entry)
      throw new ValueError(`Missing manifest entry for skill: ${name}`);
    return entry;
  });

  return {
    skillsToWrite,
    deleteList: sortLex([...deleteNames]),
    remainingDrifted: sortLex(remainingDrifted),
  };
}

async function stageAndVerifySkills(
  stagingRoot: string,
  skillsToWrite: SkillManifestEntry[],
  fetchFn: FetchLike,
  baseUrl: string,
  token?: string
): Promise<void> {
  const blobCache = new Map<string, Uint8Array>();

  for (const skill of skillsToWrite) {
    assertSkillName(skill.name);
    const stagedSkillDir = join(stagingRoot, skill.name);
    mkdirSync(stagedSkillDir, { recursive: true });

    for (const file of skill.files) {
      const destPath = skillFilePath(stagedSkillDir, file.path);
      let bytes = blobCache.get(file.sha256);
      if (!bytes) {
        bytes = await fetchBlobVerified(
          fetchFn,
          baseUrl,
          file.sha256,
          token,
          `${skill.name}/${file.path}`
        );
        blobCache.set(file.sha256, bytes);
      }
      mkdirSync(dirname(destPath), { recursive: true });
      skillFilePath(stagedSkillDir, file.path);
      writeFileSync(destPath, bytes);
      chmodSync(destPath, (file.mode & 0o777) | 0o600);
    }

    const stagedHash = skillTreeHash(stagedSkillDir);
    if (stagedHash !== skill.treeHash) {
      throw new ValueError(
        `Tree hash mismatch after staging ${skill.name}: expected ${skill.treeHash}, got ${stagedHash}`
      );
    }
  }
}

function removeManagedSkills(targetDir: string, deleteList: string[]): void {
  for (const name of deleteList) {
    const targetSkillDir = resolveSafeSkillDir(targetDir, name);
    if (!pathExistsNoFollow(targetSkillDir)) continue;
    const stat = lstatSync(targetSkillDir);
    if (stat.isSymbolicLink()) {
      throw new ValueError(
        `Refusing to remove symlink skill target: ${targetSkillDir}`
      );
    }
    if (!stat.isDirectory()) {
      throw new ValueError(
        `Refusing to remove non-directory skill target: ${targetSkillDir}`
      );
    }
    trashPath(targetSkillDir);
  }
}

async function sendSyncReport(
  fetchFn: FetchLike,
  baseUrl: string,
  nodeId: string,
  reportBody: NodeReportRequest,
  token?: string
): Promise<boolean> {
  try {
    const reportUrl = `${baseUrl}/api/nodes/${encodeURIComponent(nodeId)}/report`;
    const res = await fetchFn(
      new Request(reportUrl, {
        method: "POST",
        headers: buildAuthHeaders(token, {
          "Content-Type": "application/json",
        }),
        body: JSON.stringify(reportBody),
      })
    );
    return res.ok;
  } catch {
    return false;
  }
}

export async function applyNodeSync(
  options: ApplyNodeSyncOptions
): Promise<ApplyNodeSyncResult> {
  assertNodeId(options.nodeId);
  const baseUrl = options.hubUrl.replace(/\/+$/, "");
  const fetchFn: FetchLike = options.fetchImpl ?? fetch;

  const desired = await fetchDesiredManifest(
    fetchFn,
    baseUrl,
    options.nodeId,
    options.token
  );
  if (desired.nodeId !== options.nodeId) {
    throw new ValueError(
      `Desired manifest nodeId mismatch: expected ${options.nodeId}, got ${desired.nodeId}`
    );
  }

  const plan = planNodeSync(desired, options.targetDir);
  if (options.dryRun) {
    return { plan, applied: false, reportSent: false };
  }

  const { skillsToWrite, deleteList, remainingDrifted } = partitionSyncActions(
    plan,
    desired,
    options.force === true
  );

  mkdirSync(options.targetDir, { recursive: true });
  const stagingRoot = mkdtempSync(
    join(options.targetDir, ".skill-loom-stage-")
  );
  try {
    await stageAndVerifySkills(
      stagingRoot,
      skillsToWrite,
      fetchFn,
      baseUrl,
      options.token
    );
    for (const skill of skillsToWrite) {
      replaceSkillDirAtomically(
        join(stagingRoot, skill.name),
        resolveSafeSkillDir(options.targetDir, skill.name),
        join(stagingRoot, `__backup_${skill.name}`)
      );
    }
    removeManagedSkills(options.targetDir, deleteList);
  } finally {
    rmSync(stagingRoot, { recursive: true, force: true });
  }

  const prevState = readLocalState(options.targetDir);
  const nextManaged: Record<string, { treeHash: string }> = {
    ...(prevState?.managed ?? {}),
  };
  for (const skill of skillsToWrite) {
    nextManaged[skill.name] = { treeHash: skill.treeHash };
  }
  for (const name of deleteList) {
    delete nextManaged[name];
  }
  writeSkillJson(join(options.targetDir, NODE_STATE_FILENAME), {
    schemaVersion: 1,
    nodeId: options.nodeId,
    revision: desired.revision,
    managed: nextManaged,
  } satisfies NodeLocalState);

  const reportSent = await sendSyncReport(
    fetchFn,
    baseUrl,
    options.nodeId,
    {
      observedRevision: desired.revision,
      driftSkills: remainingDrifted,
      appliedSkills: sortLex([
        ...plan.unchanged,
        ...skillsToWrite.map((skill) => skill.name),
      ]),
    },
    options.token
  );

  return {
    plan,
    applied: skillsToWrite.length > 0 || deleteList.length > 0,
    reportSent,
  };
}
