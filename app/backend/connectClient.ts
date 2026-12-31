/**
 * フロント PC 側 `skill-loom connect` の Pull + Reconcile クライアント。
 *
 * Hub の Desired Manifest と Content-Addressed Blobs を取得し、
 * クライアント側で SHA-256 を再検証した上で原子的ステージング・差し替えを行う。
 * Unmanaged ディレクトリとローカル改変（Drift）は安全側に保護する。
 */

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
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new ValueError(`Corrupted node state file: ${statePath}`);
  }
  const candidate = parsed as Partial<NodeLocalState>;
  if (
    candidate.schemaVersion !== 1 ||
    typeof candidate.nodeId !== "string" ||
    typeof candidate.revision !== "string" ||
    typeof candidate.managed !== "object" ||
    candidate.managed === null ||
    Array.isArray(candidate.managed)
  ) {
    throw new ValueError(`Invalid node state schema: ${statePath}`);
  }
  return candidate as NodeLocalState;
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

/**
 * Hub の Desired Manifest とローカル `targetDir` / state を比較し、同期計画を算出する。
 *
 * - Unmanaged ディレクトリ（state の `managed` に無く既に存在するもの）は上書き・削除しない。
 * - Managed だが実ディレクトリの `skillTreeHash` が記録値と違うものは `drifted` に分類する。
 * - Managed にあって Desired から消えたものは `toRemove`（ただし Drift していれば `drifted` 優先）。
 */
function planNodeSync(
  desired: NodeDesiredResponse,
  targetDir: string
): NodeSyncPlan {
  const state = readLocalState(targetDir);
  const managed = state?.managed ?? {};

  const toInstall: string[] = [];
  const toUpdate: string[] = [];
  const toRemove: string[] = [];
  const drifted: string[] = [];
  const unchanged: string[] = [];

  const desiredByName = new Map<string, SkillManifestEntry>();
  for (const skill of desired.manifest.skills) {
    assertSkillName(skill.name);
    desiredByName.set(skill.name, skill);
  }

  for (const skill of desired.manifest.skills) {
    const skillDir = resolveSafeSkillDir(targetDir, skill.name);
    const existsOnDisk = pathExistsNoFollow(skillDir);
    const managedEntry = managed[skill.name];

    if (!existsOnDisk) {
      toInstall.push(skill.name);
      continue;
    }

    if (!managedEntry) {
      // Unmanaged ディレクトリは保護し、上書き・削除対象に含めない
      continue;
    }

    const actualHash = safeCurrentTreeHash(skillDir);
    if (actualHash === null || actualHash !== managedEntry.treeHash) {
      drifted.push(skill.name);
    } else if (managedEntry.treeHash === skill.treeHash) {
      unchanged.push(skill.name);
    } else {
      toUpdate.push(skill.name);
    }
  }

  for (const [name, managedEntry] of Object.entries(managed)) {
    if (desiredByName.has(name)) continue;
    const skillDir = resolveSafeSkillDir(targetDir, name);
    if (!pathExistsNoFollow(skillDir)) {
      toRemove.push(name);
      continue;
    }
    const actualHash = safeCurrentTreeHash(skillDir);
    if (actualHash === null || actualHash !== managedEntry.treeHash) {
      drifted.push(name);
    } else {
      toRemove.push(name);
    }
  }

  return {
    nodeId: desired.nodeId,
    revision: desired.revision,
    toInstall: sortLex(toInstall),
    toUpdate: sortLex(toUpdate),
    toRemove: sortLex(toRemove),
    drifted: sortLex(drifted),
    unchanged: sortLex(unchanged),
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
    // ロールバックを試みる
    try {
      renameSync(backupDir, finalSkillDir);
    } catch {
      // 元の例外を優先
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
    rmSync(targetSkillDir, { recursive: true, force: true });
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

/**
 * Hub から Desired Manifest と必要 Blob を取得・検証し、`targetDir` へ原子的に反映する。
 */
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
