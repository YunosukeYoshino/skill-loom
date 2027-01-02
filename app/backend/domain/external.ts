/**
 * 外部 skill（他リポジトリ由来）の source 単位の集計と更新確認。
 *
 * `bin/my-skills.py` の `external_*` 系ヘルパの移植。GitHub を叩く部分は
 * `github.ts` に寄せてあり、ここは lock を起点にした組み立てと並列化だけを持つ。
 *
 * 更新確認は source ごとではなく skill ごとに並べて一斉に投げる。source 単位で
 * 直列にすると、source が増えるほど一覧の表示が線形に遅くなる。
 */

import {
  existsSync,
  readdirSync,
  lstatSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import type { ApiNotice } from "../../shared/api-types";
import { loadLockPins } from "./lock-pins";
import {
  activeDir,
  archiveDir,
  externalCandidatesFile,
  externalUpdateCheckWorkers,
  projectDecksDir,
  SKILLS_CLI_PACKAGE,
  skillsAddScript,
  skillsRemoveBin,
  skillsUpdateBin,
} from "./config";
import { ValueError } from "./errors";
import {
  cliSkillNeedsUpdate,
  clearGithubTreeShaCache,
  type ExternalCandidate,
  externalSkillCandidates,
  fetchRemoteSkillContentHash,
  HttpError,
  installedSkillContentHash,
  normalizeGithubSource,
} from "../infrastructure/github";
import {
  type ExternalSkillMeta,
  type Lock,
  loadGlobalLock,
  loadLock,
  removeIgnoredSkills,
  saveLock,
  sortNames,
  visibleInstalledNames,
} from "./inventory";
import {
  cliInstallDirName,
  dropOtherCliLockKeys,
  isAliasedExternal,
  linkAgentSkillDirsMany,
  reinstallAliasedExternal,
} from "./projection";

// ---- 型 ----

export type ExternalSourceRow = {
  source: string;
  owner: string;
  repo: string;
  sourceUrl: string;
  skills: string[];
};

export type SourceUpdateStatus = {
  checked?: boolean;
  updatable?: string[];
  error?: string;
};

/** source、展開名、path、上流名。更新確認 1 件分の入力。 */
type UpdateTask = [string, string, string, string?];

/** [source, name, hasUpdate, error]。Python の tuple をそのまま写している。 */
type UpdateResult = [string, string, boolean, string | null];

// ---- source の集計 ----

export function activeExternalSkillNames(lock: Lock): Set<string> {
  const active = visibleInstalledNames(lock, activeDir());
  const external = new Set(Object.keys(lock.external ?? {}));
  return new Set([...active].filter((name) => external.has(name)));
}

/** source ごとに skill をまとめる。並びは source の小文字比較で、skill 名は lock の名前順。 */
export function externalSourceSummary(lock: Lock): ExternalSourceRow[] {
  const sources = new Map<string, ExternalSourceRow>();
  for (const name of sortNames(Object.keys(lock.external ?? {}))) {
    const meta = lock.external?.[name] ?? {};
    const source = meta.source || "external";
    let row = sources.get(source);
    if (!row) {
      const index = source.indexOf("/");
      row = {
        source,
        owner: (index < 0 ? source : source.slice(0, index)) || source,
        repo: (index < 0 ? "" : source.slice(index + 1)) || source,
        sourceUrl: meta.sourceUrl ?? "",
        skills: [],
      };
      sources.set(source, row);
    }
    row.skills.push(name);
  }
  return [...sources.values()].sort((a, b) => {
    const left = a.source.toLowerCase();
    const right = b.source.toLowerCase();
    return left < right ? -1 : left > right ? 1 : 0;
  });
}

/** source ごとの pin commit（重複なし）。pins ファイルが無い Catalog では全 source が空。 */
export function externalSourcePins(lock: Lock): Record<string, string[]> {
  const pins = loadLockPins()?.external ?? {};
  return Object.fromEntries(
    externalSourceSummary(lock).map((source) => [
      source.source,
      [
        ...new Set(
          source.skills.flatMap((name) => {
            const commit = pins[name]?.commit;
            return commit ? [commit] : [];
          })
        ),
      ],
    ])
  );
}

export function externalSourceStatusNotice(
  status: SourceUpdateStatus | undefined
): ApiNotice | null {
  if (!status || Object.keys(status).length === 0) return null;
  if (status.error || !status.checked) {
    return status.error
      ? { code: "api.updateCheckErrors", params: { detail: status.error } }
      : { code: "api.sourceCheckFailed" };
  }
  const count = status.updatable?.length ?? 0;
  return count
    ? { code: "api.sourceUpdates", params: { count } }
    : { code: "api.sourceUpToDate" };
}

// ---- 外部 CLI のコマンド ----

const EXTERNAL_SKILL_NAME_PATTERN = /^[a-z0-9]+(?:--?[a-z0-9]+)*$/;

/**
 * 単語を 1 つの空白かハイフンで区切った上流名（`X MCP guide`）。skills CLI はこれを
 * フォルダ名 `x-mcp-guide` へ直して入れ、`--skill x-mcp-guide` でも同じ skill を選ぶ。
 */
const EXTERNAL_DISPLAY_NAME_PATTERN = /^[A-Za-z0-9]+(?:[ -][A-Za-z0-9]+)*$/;

/** 上流名から展開名を決める。規約に寄せられない名前は null。 */
function externalDeployName(upstreamName: string): string | null {
  if (EXTERNAL_SKILL_NAME_PATTERN.test(upstreamName)) return upstreamName;
  if (!EXTERNAL_DISPLAY_NAME_PATTERN.test(upstreamName)) return null;
  const deployName = cliInstallDirName(upstreamName);
  return EXTERNAL_SKILL_NAME_PATTERN.test(deployName) ? deployName : null;
}

/** CLI lock は上流名を key に持つ。空白入りの上流名は key とフォルダ名が違うので、フォルダ名からも引く。 */
function cliLockEntryOf<T>(
  globalLock: Record<string, T>,
  name: string,
  upstreamName: string = name
): T | undefined {
  // 置き換え前の持ち主の key（`x-mcp-guide`）が残っていても、上流名の登録を優先する。
  return (
    globalLock[upstreamName] ??
    globalLock[name] ??
    Object.entries(globalLock).find(
      ([key]) => cliInstallDirName(key) === name
    )?.[1]
  );
}

export function assertValidExternalSkillName(name: string): void {
  if (!EXTERNAL_SKILL_NAME_PATTERN.test(name))
    throw new ValueError(`Invalid external skill name: ${name}`);
}

/**
 * lock 由来の既存 skill 名には、この規約ができる前の緩い入力で作られたものが
 * ある。新規の取り込みは `assertValidExternalSkillName` で規約に寄せるが、
 * update / remove は argv に載ることだけ危険を見ればよく、規約に合わなくても
 * argv として安全な既有名（`my_skill` など）を動かせなくしない。
 */
export function isArgvSafeSkillName(name: string): boolean {
  return !(
    name === "" ||
    name === "." ||
    name === ".." ||
    name.startsWith("-") ||
    /[\x00-\x1f\x7f\s'"`$;&|<>\\/]/.test(name)
  );
}

export function externalUpdateCommand(skillName: string): string[] {
  if (!isArgvSafeSkillName(skillName))
    throw new ValueError(`Invalid external skill name: ${skillName}`);
  return [
    skillsUpdateBin(),
    SKILLS_CLI_PACKAGE,
    "update",
    skillName,
    "-g",
    "-y",
  ];
}

/**
 * 利用者に見せる update コマンド。展開名で入れている skill は上流名での入れ直しが
 * 要り、skills CLI 1 本では書けないので `skill-loom external update` を案内する。
 */
export function externalSkillUpdateCommand(name: string, lock: Lock): string[] {
  if (!isAliasedExternal(name, lock.external?.[name]))
    return externalUpdateCommand(name);
  if (!isArgvSafeSkillName(name))
    throw new ValueError(`Invalid external skill name: ${name}`);
  return ["skill-loom", "external", "update", name, "--yes"];
}

/**
 * 外部 skill を 1 件 update する。展開名で入れている skill は CLI が名前を
 * 知らないので、`skills update` ではなく上流名での入れ直しに回す。
 */
export function runExternalSkillUpdate(
  name: string,
  lock: Lock,
  run: (cmd: string[]) => void
): void {
  // source が無いと入れ直しのコマンドが作られず、何もせずに成功したように見える。
  const meta = lock.external?.[name];
  if (isAliasedExternal(name, meta) && !lock.external?.[name]?.source)
    throw new ValueError(`Missing source for aliased external skill: ${name}`);
  if (reinstallAliasedExternal(name, lock, run)) return;
  run(externalUpdateCommand(name));
}

export function externalRemoveCommand(skillName: string): string[] {
  if (!isArgvSafeSkillName(skillName))
    throw new ValueError(`Invalid external skill name: ${skillName}`);
  return [
    skillsRemoveBin(),
    SKILLS_CLI_PACKAGE,
    "remove",
    skillName,
    "-g",
    "-y",
  ];
}

/**
 * 管理から外すとき CLI に渡す名前。別名登録は CLI lock が上流名で持っているので、
 * 展開名を渡すと登録だけが残って「外したのに復活する」状態になる。
 */
export function externalCliRemoveName(name: string, lock: Lock): string {
  const installSkill = lock.external?.[name]?.installSkill;
  // CLI はフォルダ名からも上流名の登録を引ける。空白入りの上流名は argv に載せない。
  if (!installSkill || cliInstallDirName(installSkill) === name) return name;
  return installSkill;
}

// ---- 更新確認 ----

function localContentHash(name: string, ignoreName = false): string {
  return installedSkillContentHash(
    [activeDir(), archiveDir()],
    name,
    ignoreName
  );
}

/**
 * 候補 1 件に更新があるか。CLI の判定を優先し、無ければ内容ハッシュを比べる。
 * 候補側にハッシュが無ければ「更新なし」に倒す（誤って更新ボタンを出さない）。
 */
export async function skillHasRemoteUpdate(
  name: string,
  candidate: ExternalCandidate,
  upstreamName = name
): Promise<boolean> {
  if (upstreamName === name) {
    const cliStatus = await cliSkillNeedsUpdate(name);
    if (cliStatus !== null) return cliStatus;
  }
  const aliased = upstreamName !== name;
  const remoteHash =
    (aliased ? candidate.contentHashWithoutName : candidate.contentHash) ?? "";
  const localHash = localContentHash(name, aliased);
  return Boolean(remoteHash && localHash && remoteHash !== localHash);
}

/** 確認対象は active な外部 skill だけ。off / archive は更新しても projection に出ない。 */
export function installedExternalUpdateTasks(
  lock: Lock,
  sourceFilter?: string | null
): UpdateTask[] {
  const normalized = sourceFilter ? normalizeGithubSource(sourceFilter) : null;
  const active = activeExternalSkillNames(lock);
  const tasks: UpdateTask[] = [];
  for (const [name, meta] of Object.entries(lock.external ?? {})) {
    if (!active.has(name)) continue;
    const source = meta.source ?? "";
    const skillPath = meta.skillPath ?? "";
    if (!source || !skillPath) continue;
    if (normalized && source !== normalized) continue;
    tasks.push([source, name, skillPath, meta.installSkill ?? name]);
  }
  return tasks;
}

/** lock の skillPath が古いとき、clone して見つけ直した実パスを書き戻す。 */
function updateSkillPathInLock(name: string, newPath: string): void {
  try {
    const lock = loadLock();
    if (lock.external?.[name]) {
      (lock.external[name] as { skillPath?: string }).skillPath = newPath;
      saveLock(lock);
      console.error(
        `Auto-healed skillPath for '${name}' to '${newPath}' in lock file`
      );
    }
  } catch (error) {
    console.error(
      `Error saving updated skillPath for ${name} to lock: ${error}`
    );
  }
}

function resolveAndUpdateSkillPath(
  name: string,
  source: string,
  upstreamName = name
): string | null {
  try {
    for (const candidate of externalSkillCandidates(source)) {
      if (candidate.name === upstreamName && candidate.path) {
        updateSkillPathInLock(name, candidate.path);
        return candidate.path;
      }
    }
  } catch (error) {
    console.error(
      `Failed to auto-heal path for skill '${name}' from '${source}': ${error}`
    );
  }
  return null;
}

// fallow-ignore-next-line complexity
async function checkInstalledSkillRemoteUpdate(
  task: UpdateTask
): Promise<UpdateResult> {
  const [source, name] = task;
  let skillPath = task[2];
  const upstreamName = task[3] ?? name;
  try {
    if (upstreamName === name) {
      const cliStatus = await cliSkillNeedsUpdate(name);
      if (cliStatus !== null) return [source, name, cliStatus, null];
    }

    const ownerRepo = normalizeGithubSource(source);
    let remoteHash: string;
    try {
      remoteHash = await fetchRemoteSkillContentHash(
        ownerRepo,
        skillPath,
        upstreamName !== name
      );
    } catch (error) {
      // 404 は「消えた」ではなく「リポジトリ内で移動した」ことが多い。clone して探し直す。
      if (!(error instanceof HttpError) || error.code !== 404) throw error;
      const newPath = resolveAndUpdateSkillPath(name, source, upstreamName);
      if (!newPath) throw error;
      skillPath = newPath;
      remoteHash = await fetchRemoteSkillContentHash(
        ownerRepo,
        skillPath,
        upstreamName !== name
      );
    }
    const localHash = localContentHash(name, upstreamName !== name);
    return [
      source,
      name,
      Boolean(remoteHash && localHash && remoteHash !== localHash),
      null,
    ];
  } catch (error) {
    return [
      source,
      name,
      false,
      error instanceof Error ? error.message : String(error),
    ];
  }
}

/** 並列度を絞って一斉に投げる。返す順は入力どおり。 */
async function parallelCheckInstalledSkillUpdates(
  tasks: UpdateTask[]
): Promise<UpdateResult[]> {
  if (tasks.length === 0) return [];
  const workers = Math.min(externalUpdateCheckWorkers(), tasks.length);
  const results: UpdateResult[] = new Array(tasks.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: workers }, async () => {
      while (next < tasks.length) {
        const index = next++;
        results[index] = await checkInstalledSkillRemoteUpdate(
          tasks[index] as UpdateTask
        );
      }
    })
  );
  return results;
}

async function updatableSkillsForSource(
  lock: Lock,
  source: string,
  candidates: ExternalCandidate[]
): Promise<string[]> {
  const ownerRepo = normalizeGithubSource(source);
  const activeExternal = activeExternalSkillNames(lock);
  const installed = Object.entries(lock.external ?? {})
    .filter(
      ([name, meta]) => meta.source === ownerRepo && activeExternal.has(name)
    )
    .map(([name]) => name);

  const candidateByName = new Map(
    candidates.map((candidate) => [candidate.name, candidate])
  );
  const updatable: string[] = [];
  for (const name of sortNames(installed)) {
    const upstreamName = lock.external?.[name]?.installSkill ?? name;
    const candidate = candidateByName.get(upstreamName) ??
      candidateByName.get(name) ?? { name: upstreamName };
    if (await skillHasRemoteUpdate(name, candidate, upstreamName))
      updatable.push(name);
  }
  return updatable;
}

/** 更新できる skill 名と、確認そのものに失敗した source のメッセージ。 */
export async function collectUpdatableSkillNames(
  lock: Lock,
  sourceFilter?: string | null
): Promise<[string[], string[]]> {
  clearGithubTreeShaCache();
  if (externalCandidatesFile()) {
    const updatable: string[] = [];
    const errors: string[] = [];
    for (const row of externalSourceSummary(lock)) {
      const source = row.source;
      if (sourceFilter && source !== normalizeGithubSource(sourceFilter))
        continue;
      try {
        updatable.push(
          ...(await updatableSkillsForSource(
            lock,
            source,
            externalSkillCandidates(source)
          ))
        );
      } catch (error) {
        errors.push(
          `${source}: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }
    return [sortNames(new Set(updatable)), errors];
  }

  const results = await parallelCheckInstalledSkillUpdates(
    installedExternalUpdateTasks(lock, sourceFilter)
  );
  const updatable = sortNames(
    results
      .filter(([, , hasUpdate, error]) => hasUpdate && !error)
      .map(([, name]) => name)
  );
  const errors = results
    .filter(([, , , error]) => error)
    .map(([source, name, , error]) => `${source}/${name}: ${error}`);
  return [updatable, errors];
}

/**
 * source ごとの更新確認結果。
 *
 * source 内の skill が「全部」失敗したときだけ source を確認失敗にする。1 件でも
 * 取れていれば残りの結果は使える情報なので、source ごと落とさない。
 */
// fallow-ignore-next-line complexity
export async function collectExternalUpdateStatus(
  lock: Lock
): Promise<[Record<string, SourceUpdateStatus>, string[]]> {
  clearGithubTreeShaCache();
  const sources = externalSourceSummary(lock);
  const statusBySource: Record<string, SourceUpdateStatus> = {};
  for (const row of sources)
    statusBySource[row.source] = { checked: true, updatable: [] };

  if (externalCandidatesFile()) {
    const errors: string[] = [];
    for (const row of sources) {
      const source = row.source;
      try {
        const updatable = await updatableSkillsForSource(
          lock,
          source,
          externalSkillCandidates(source)
        );
        (statusBySource[source] as SourceUpdateStatus).updatable = updatable;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        errors.push(`${source}: ${message}`);
        statusBySource[source] = {
          checked: false,
          error: message,
          updatable: [],
        };
      }
    }
    for (const status of Object.values(statusBySource))
      status.updatable = sortNames(status.updatable ?? []);
    return [statusBySource, errors];
  }

  const tasks = installedExternalUpdateTasks(lock);
  const results = await parallelCheckInstalledSkillUpdates(tasks);
  const errors: string[] = [];
  const sourceErrors = new Map<string, string[]>();
  for (const [source, name, hasUpdate, error] of results) {
    if (error) {
      const list = sourceErrors.get(source) ?? [];
      list.push(`${name}: ${error}`);
      sourceErrors.set(source, list);
      continue;
    }
    if (hasUpdate) statusBySource[source]?.updatable?.push(name);
  }
  for (const [source, sourceErrs] of sourceErrors) {
    const status = statusBySource[source];
    if (!status) continue;
    const totalForSource = tasks.filter(
      ([taskSource]) => taskSource === source
    ).length;
    if (totalForSource && sourceErrs.length >= totalForSource) {
      status.checked = false;
      status.updatable = [];
      status.error = sourceErrs.slice(0, 2).join("; ");
      errors.push(`${source}: ${status.error}`);
    }
  }
  for (const status of Object.values(statusBySource))
    status.updatable = sortNames(status.updatable ?? []);
  return [statusBySource, errors];
}

/**
 * update を走らせた後、まだ更新があるように見えるか。
 * 確認に失敗した場合も true を返す（「更新済み」と言い切らない側に倒す）。
 */
export async function externalSkillStillUpdatable(
  lock: Lock,
  name: string
): Promise<boolean> {
  const task = installedExternalUpdateTasks(lock).find(
    ([, taskName]) => taskName === name
  );
  if (!task) return false;
  if (externalCandidatesFile()) {
    try {
      const updatable = await updatableSkillsForSource(
        lock,
        task[0],
        externalSkillCandidates(task[0])
      );
      return updatable.includes(name);
    } catch {
      return true;
    }
  }
  const [, , hasUpdate, error] = await checkInstalledSkillRemoteUpdate(task);
  return Boolean(error) || hasUpdate;
}

export function externalUpdateNotices(
  updated: string[],
  unchanged: string[],
  failed: string[],
  fetchErrors: string[] = []
): ApiNotice[] {
  const parts: ApiNotice[] = [];
  if (updated.length)
    parts.push({ code: "api.updated", params: { names: updated.join(", ") } });
  if (unchanged.length)
    parts.push({
      code: "api.updateUnchanged",
      params: { names: unchanged.join(", ") },
    });
  if (failed.length)
    parts.push({
      code: "api.updateFailedNames",
      params: { names: failed.join(", ") },
    });
  if (fetchErrors.length)
    parts.push({
      code: "api.updateCheckErrors",
      params: { detail: fetchErrors.slice(0, 3).join("; ") },
    });
  return parts.length ? parts : [{ code: "api.updateComplete" }];
}

// ---- 管理から外す ----

/**
 * lock と project deck から skill を落とし、書き換えた deck の数を返す。
 *
 * lock だけ消して deck に残すと、その deck を install した時点で管理外の skill が
 * 復活する。両方を同じ操作で落とすのはそのため。lock の保存は呼び出し側の責任。
 */
// ---- 取り込み ----

export type ResolvedExternalCandidate = {
  candidate: ExternalCandidate;
  upstreamName: string;
  deployName: string;
  conflict?: string;
  /**
   * 承認すれば置き換えられる衝突だけに付く。`source: null` は取得元の分からない手元の
   * ディレクトリか、`custom` の立つ Archive 中の Custom skill。
   */
  replaces?: { source: string | null; custom?: true };
};

/** 取り込もうとした名前を既に使っているもの。conflict メッセージの材料にする。 */
type SkillNameOwner =
  | { kind: "custom"; archived: boolean }
  | { kind: "vendor" }
  | {
      kind: "external";
      source?: string;
      aliasOf?: string;
      registeredAs?: string;
    }
  | { kind: "installed"; source?: string }
  | { kind: "duplicate"; source: string };

function describeSkillNameOwner(owner: SkillNameOwner): string {
  switch (owner.kind) {
    case "custom":
      return "Custom skill";
    case "vendor":
      return "Vendor skill";
    case "external":
      return describeExternalOwner(owner);
    case "installed":
      return owner.source ?? "installed skill";
    case "duplicate":
      return `${owner.source} (duplicate path)`;
  }
}

function describeExternalOwner(
  owner: Extract<SkillNameOwner, { kind: "external" }>
): string {
  const source = owner.source ?? "external";
  if (owner.aliasOf) return `${source} (alias of ${owner.aliasOf})`;
  if (owner.registeredAs)
    return `${source} (registered as ${owner.registeredAs})`;
  return source;
}

/** owner/repo の表記揺れ（大文字小文字・URL 形式）を吸収して比べる。 */
/**
 * 置き換えを承認できる持ち主か（ADR 0003）。Vendor・Active の Custom・同 source 内の重複・
 * 別 key で登録済みの旧別名は、置き換えると管理の筋が崩れるので対象外。
 * Archive に退かせた Custom は使い終えたものとして、名前を明け渡せる。
 */
function replaceableOwner(
  owner: SkillNameOwner
): ResolvedExternalCandidate["replaces"] {
  if (owner.kind === "custom" && owner.archived)
    return { source: null, custom: true };
  if (owner.kind === "installed") return { source: owner.source ?? null };
  if (owner.kind === "external" && !owner.registeredAs)
    return { source: owner.source ?? null };
  return undefined;
}

function isSameGithubSource(
  a: string | undefined,
  b: string | undefined
): boolean {
  try {
    return (
      normalizeGithubSource(a ?? "").toLowerCase() ===
      normalizeGithubSource(b ?? "").toLowerCase()
    );
  } catch {
    return false;
  }
}

function matchResolvedCandidate(
  mapping: ResolvedExternalCandidate[],
  selectedName: string
): ResolvedExternalCandidate | undefined {
  return (
    mapping.find((row) => !row.conflict && row.deployName === selectedName) ??
    // `X MCP guide` も `x-mcp-guide` に寄るので、名前そのものの候補を先に選ぶ。
    mapping.find(
      (row) =>
        row.deployName === selectedName && row.upstreamName === selectedName
    ) ??
    mapping.find((row) => row.deployName === selectedName) ??
    mapping.find((row) => row.upstreamName === selectedName)
  );
}

export function resolveSelectedExternalSkills(
  lock: Lock,
  source: string,
  selected: Set<string>,
  candidates: ExternalCandidate[],
  replace: Set<string> = new Set()
): ResolvedExternalCandidate[] {
  const mapping = resolveExternalCandidatesMapping(lock, source, candidates);
  return sortNames(selected).map((name) => {
    const resolved = matchResolvedCandidate(mapping, name);
    if (!resolved) throw new ValueError(`Skill not found in source: ${name}`);
    const approved = resolved.replaces && replace.has(resolved.deployName);
    if (resolved.conflict && !approved) throw new ValueError(resolved.conflict);
    return resolved;
  });
}

/**
 * source の候補を、展開名（= 上流名）へ対応付ける。
 *
 * 展開名は常に上流名のまま。`owner--name` のような名前空間化はしない。
 * 名前が変わると管理が追いにくく、skill 同士で名前を指して invoke できなくなるため。
 * 同じ名前が別 source で使われているときは conflict にする。別 source の External と
 * 手元のディレクトリ、Archive 中の Custom だけは `replaces` を付け、承認があれば
 * 置き換えて取り込める（ADR 0003）。
 *
 * 手元にディレクトリがあっても、skills CLI の lock が同じ source を指していれば
 * 同じ skill の入れ直し・登録し直しとして扱う。
 */
export function resolveExternalCandidatesMapping(
  lock: Lock,
  source: string,
  candidates: ExternalCandidate[]
): ResolvedExternalCandidate[] {
  const ownerRepo = normalizeGithubSource(source);
  const sameSource = (value: string | undefined) =>
    isSameGithubSource(value, ownerRepo);

  const custom = lock.custom?.skills ?? {};
  const vendor = lock.vendor ?? {};
  const external = lock.external ?? {};
  const globalLock = loadGlobalLock();
  const placedIn = (dir: string, name: string): boolean => {
    try {
      lstatSync(join(dir, name));
      return true;
    } catch {
      return false;
    }
  };
  const onDisk = (name: string): boolean =>
    placedIn(activeDir(), name) || placedIn(archiveDir(), name);
  const archivedOnly = (name: string): boolean =>
    placedIn(archiveDir(), name) && !placedIn(activeDir(), name);
  const claimed = new Set<string>();
  const candidateNames = new Set(candidates.map((candidate) => candidate.name));

  const externalOwnerOf = (
    name: string,
    meta: ExternalSkillMeta
  ): SkillNameOwner | undefined => {
    // 旧来の別名エントリ（key と上流名が違う）は、key 側の名前も塞いでいる。
    if (meta.installSkill && meta.installSkill !== name)
      return {
        kind: "external",
        source: meta.source,
        aliasOf: meta.installSkill,
      };
    return sameSource(meta.source)
      ? undefined
      : { kind: "external", source: meta.source };
  };
  // 旧来の別名エントリが同じ上流名を別 source から入れていれば、同じ skill の二重管理になる。
  const aliasOwnerOf = (name: string): SkillNameOwner | undefined => {
    // 同一上流名の別名が複数 source にまたがることがある。同じ source の別名が
    // 先に見つかっても他を調べないと別 source 側を取りこぼすので、違うものを優先する。
    const aliased = Object.entries(external).find(
      ([key, entry]) =>
        entry.installSkill === name && key !== name && !sameSource(entry.source)
    );
    if (!aliased) return undefined;
    return {
      kind: "external",
      source: aliased[1].source,
      registeredAs: aliased[0],
    };
  };
  const installedOwnerOf = (name: string): SkillNameOwner | undefined => {
    if (!onDisk(name)) return undefined;
    const installed = cliLockEntryOf(globalLock, name)?.source;
    return sameSource(installed)
      ? undefined
      : { kind: "installed", source: installed };
  };
  const ownerOf = (name: string): SkillNameOwner | undefined => {
    if (claimed.has(name)) return { kind: "duplicate", source: ownerRepo };
    if (name in custom) return { kind: "custom", archived: archivedOnly(name) };
    if (name in vendor) return { kind: "vendor" };
    const meta = external[name];
    if (meta) return externalOwnerOf(name, meta);
    return aliasOwnerOf(name) ?? installedOwnerOf(name);
  };

  return candidates.map((candidate) => {
    const upstreamName = candidate.name;
    // 上流名は repo の frontmatter そのまま。規約に寄せられない名前はパスに使う前にここで止める。
    const deployName = externalDeployName(upstreamName);
    if (!deployName)
      return {
        candidate,
        upstreamName,
        deployName: upstreamName,
        conflict: `Invalid external skill name: ${upstreamName}`,
      };
    // 同じ source に `x-mcp-guide` もあると、CLI は `--skill x-mcp-guide` で完全一致の方を選ぶ。
    if (deployName !== upstreamName && candidateNames.has(deployName))
      return {
        candidate,
        upstreamName,
        deployName,
        conflict: `Skill name already used by ${describeSkillNameOwner({ kind: "duplicate", source: ownerRepo })}: ${deployName}`,
      };
    // 過去に別名で登録済みのものは、その名前をそのまま使う。
    const existing = Object.entries(external).find(
      ([name, meta]) =>
        sameSource(meta.source) &&
        (meta.installSkill ?? name) === upstreamName &&
        !(name in custom) &&
        !(name in vendor)
    );
    if (existing) {
      // 別名登録があっても上流名そのものの所有は別途調べる。放置すると別 source の
      // 実体の上にこの source の登録だけが重なり、再 install で中身を取り違える。
      const owner = ownerOf(upstreamName);
      if (owner) {
        // 別名の展開名と上流名の両方へ登録が広がるので、ここは承認置換にしない。
        // 先に別名を管理から外してから取り込めば、通常の置き換えとして扱える。
        return {
          candidate,
          upstreamName,
          deployName: upstreamName,
          conflict: `Skill name already used by ${describeSkillNameOwner(owner)}: ${upstreamName}`,
        };
      }
      claimed.add(existing[0]);
      return { candidate, upstreamName, deployName: existing[0] };
    }
    const owner = ownerOf(deployName);
    if (owner) {
      const replaces = replaceableOwner(owner);
      if (replaces) claimed.add(deployName);
      return {
        candidate,
        upstreamName,
        deployName,
        conflict: `Skill name already used by ${describeSkillNameOwner(owner)}: ${deployName}`,
        ...(replaces ? { replaces } : {}),
      };
    }
    claimed.add(deployName);
    return { candidate, upstreamName, deployName };
  });
}

/**
 * 外部 skill を実際に global へ install する。
 *
 * `--no-commit` を渡すのは、lock への登録と commit を呼び出し側でまとめて行うため。
 * timeout は 1 skill あたり 180 秒。まとめて選ぶほど当然長くかかる。
 *
 * `spawnSync` ではなく非同期で待つ。install は分単位でかかることがあり、同期で待つと
 * Bun の単一スレッドごと止まって、他のリクエストが 409 すら返せなくなる。
 */
export async function runExternalInstall(
  source: string,
  selected: Set<string>,
  selection?: ResolvedExternalCandidate[]
): Promise<void> {
  for (const name of selected) assertValidExternalSkillName(name);
  const ownerRepo = normalizeGithubSource(source);
  const resolved =
    selection ??
    resolveSelectedExternalSkills(
      loadLock(),
      ownerRepo,
      selected,
      externalSkillCandidates(ownerRepo)
    );

  const aliased: Array<{ deployName: string; upstreamName: string }> = [];
  const standard: string[] = [];
  const deployNames: string[] = [];

  for (const row of resolved) {
    deployNames.push(row.deployName);
    // CLI が上流名から作るフォルダ名と展開名が同じなら、展開名で選んでそのまま入る。
    if (cliInstallDirName(row.upstreamName) !== row.deployName) {
      aliased.push({
        deployName: row.deployName,
        upstreamName: row.upstreamName,
      });
    } else {
      standard.push(row.deployName);
    }
  }

  if (standard.length > 0) await runSkillsAdd(source, standard);
  // skills-add は候補を飛ばしても exit 0 で終わる。入っていないものを登録しないよう実体で確かめる。
  for (const name of standard) {
    if (!existsSync(join(activeDir(), name)))
      throw new Error(`Skill was not installed: ${name}`);
  }
  if (aliased.length > 0) reinstallAliases(aliased);
  dropReplacedCliLockKeys(resolved);

  linkAgentSkillDirsMany(deployNames);
}

function dropReplacedCliLockKeys(rows: ResolvedExternalCandidate[]): void {
  for (const row of rows) {
    if (row.upstreamName === row.deployName) continue;
    const warning = dropOtherCliLockKeys(row.deployName, row.upstreamName);
    if (warning) console.warn(warning);
  }
}

async function runSkillsAdd(source: string, names: string[]): Promise<void> {
  const command = ["bash", skillsAddScript(), source, "--no-commit"];
  for (const name of names) command.push("--skill", name);
  const proc = Bun.spawn(command, {
    env: { ...process.env, MY_SKILLS_INSPECTION: "caller" },
    stdout: "pipe",
    stderr: "pipe",
    timeout: 180_000 * names.length,
  });
  const [exitCode, stdout, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  if (exitCode !== 0) {
    const detail = stripVTControlCharacters(`${stdout}\n${stderr}`).trim();
    throw new Error(
      `Command '${command.join(" ")}' returned non-zero exit status ${exitCode}.${detail ? `\n${detail}` : ""}`
    );
  }
}

// 過去に別名で登録した lock エントリの入れ直しだけがここに来る。新規の別名は作らない。
function reinstallAliases(aliased: Array<{ deployName: string }>): void {
  const lock = loadLock();
  for (const item of aliased) {
    if (!reinstallAliasedExternal(item.deployName, lock)) {
      throw new ValueError(`Not a registered alias: ${item.deployName}`);
    }
  }
}

/**
 * install せずに lock へだけ載せる。「deck にだけ追加」の経路。
 *
 * source に無い名前は黙って足さず ValueError にする。存在しない skill が deck に
 * 載ると、その deck を install した時点で必ず unresolved で止まる。
 */
export function addExternalToLock(
  source: string,
  selected: Set<string>,
  candidates: ExternalCandidate[]
): void {
  // fallow-ignore-next-line code-duplication
  for (const name of selected) assertValidExternalSkillName(name);
  const ownerRepo = normalizeGithubSource(source);
  const lock = loadLock();
  const external = (lock.external ??= {});
  const custom = lock.custom?.skills ?? {};
  const resolved = resolveSelectedExternalSkills(
    lock,
    ownerRepo,
    selected,
    candidates
  );
  const ignored = new Set<string>();

  for (const row of resolved) {
    if (row.deployName in custom) continue;
    ignored.add(row.deployName);
    external[row.deployName] = externalLockEntry(ownerRepo, row);
  }
  saveLock(lock);
  removeIgnoredSkills(ignored.size > 0 ? ignored : selected);
}

function externalLockEntry(
  ownerRepo: string,
  { candidate, deployName, upstreamName }: ResolvedExternalCandidate
): ExternalSkillMeta {
  return {
    source: ownerRepo,
    sourceUrl: `https://github.com/${ownerRepo}.git`,
    skillPath: candidate.path ?? `skills/${upstreamName}/SKILL.md`,
    ...(deployName !== upstreamName ? { installSkill: upstreamName } : {}),
  };
}

/**
 * Off の既存を別 source の skill へ置き換える（ADR 0003）。手元に実体が無いので
 * install はせず、lock の取得元だけ付け替える。次に Active へ出すときに新しい方が入る。
 */
export function retargetExternalEntries(
  source: string,
  rows: ResolvedExternalCandidate[]
): void {
  if (rows.length === 0) return;
  const ownerRepo = normalizeGithubSource(source);
  const lock = loadLock();
  const external = (lock.external ??= {});
  for (const row of rows) {
    assertValidExternalSkillName(row.deployName);
    external[row.deployName] = externalLockEntry(ownerRepo, row);
  }
  saveLock(lock);
}

/**
 * install 済みの外部 skill を管理対象として lock に載せ、新しい lock を返す。
 * ignore の解除は、取り込みを確定してから呼び出し側が行う。
 *
 * skills CLI 側の lock に実際の取得元が残っているので、そちらを優先して写す。
 * 手元に無ければ source から組み立てた既定値へ倒す。
 */
export function registerInstalledExternalSelection(
  source: string,
  selected: Set<string>,
  selection?: ResolvedExternalCandidate[]
): Lock {
  // fallow-ignore-next-line code-duplication
  for (const name of selected) assertValidExternalSkillName(name);
  const ownerRepo = normalizeGithubSource(source);
  const lock = loadLock();
  const external = (lock.external ??= {});
  const custom = lock.custom?.skills ?? {};
  const globalSkills = loadGlobalLock();
  // selection が無くても衝突判定は必ず通す。通さないと別 source の既存エントリを付け替えてしまう。
  const resolved =
    selection ??
    resolveSelectedExternalSkills(
      lock,
      ownerRepo,
      selected,
      sortNames(selected).map((name) => ({
        name: external[name]?.installSkill ?? name,
        path: external[name]?.skillPath,
      }))
    );

  for (const row of resolved) {
    const deployName = row.deployName;
    const upstreamName = row.upstreamName;
    if (deployName in custom) continue;

    const existingMeta = external[deployName];
    const globalMeta =
      cliLockEntryOf(globalSkills, deployName, upstreamName) ?? {};

    external[deployName] = {
      source: ownerRepo,
      sourceUrl:
        globalMeta.sourceUrl ??
        existingMeta?.sourceUrl ??
        `https://github.com/${ownerRepo}.git`,
      skillPath:
        globalMeta.skillPath ??
        existingMeta?.skillPath ??
        row.candidate.path ??
        `skills/${upstreamName}/SKILL.md`,
      ...(upstreamName !== deployName
        ? { installSkill: existingMeta?.installSkill ?? upstreamName }
        : {}),
    };
  }
  saveLock(lock);
  return loadLock();
}

/** project deck の JSON を名前順に読む。deck ディレクトリが無ければ空。 */
function readProjectDecks(
  decksDir: string
): Array<{ path: string; deck: { skills?: string[] } }> {
  let entries: string[];
  try {
    entries = readdirSync(decksDir, { recursive: true }) as string[];
  } catch (error) {
    // 無いだけなら空。読めないのに空へ倒すと、deck に残った skill を外し残す。
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const decks: Array<{ path: string; deck: { skills?: string[] } }> = [];
  for (const entry of entries.filter((name) => name.endsWith(".json")).sort()) {
    const path = join(decksDir, entry);
    try {
      // lstat で symlink 自体を見る。statSync だと symlink 先の任意ファイルを deck として読んでしまう。
      if (!lstatSync(path).isFile()) continue;
    } catch {
      continue;
    }
    // 1 枚の壊れた JSON で詳細表示も remove も止めない。parse できない deck は
    // 中身を書き換えられないので、外す対象の抽出にも使えない。
    try {
      decks.push({ path, deck: JSON.parse(readFileSync(path, "utf-8")) });
    } catch {
      continue;
    }
  }
  return decks;
}

/**
 * External Source ごと管理から外すときの内訳。
 *
 * Vendor で上書きしている skill は、同じ名前で Vendor 版が展開されている。
 * CLI で remove すると Vendor 版まで消え、deck から外すと Vendor 版が deck から落ちるので、
 * これらは lock の external 登録だけを外す（`keepVendor`）。
 * `decks` は `remove` のどれかを含む deck の数で、確認ダイアログに出す。
 */
export function externalSourceRemovalPlan(
  lock: Lock,
  source: string,
  decksDir = projectDecksDir()
): { remove: string[]; keepVendor: string[]; decks: number } {
  const vendor = lock.vendor ?? {};
  const names = sortNames(
    Object.entries(lock.external ?? {})
      .filter(([, meta]) => meta.source === source)
      .map(([name]) => name)
  );
  const remove = names.filter((name) => !(name in vendor));
  const keepVendor = names.filter((name) => name in vendor);
  const decks = readProjectDecks(decksDir).filter(({ deck }) =>
    (deck.skills ?? []).some((name) => remove.includes(name))
  ).length;
  return { remove, keepVendor, decks };
}

/** skill を含む project deck の数。置き換え確認で「どれだけの deck に効くか」を見せる。 */
export function projectDeckCount(
  name: string,
  decksDir = projectDecksDir()
): number {
  return readProjectDecks(decksDir).filter(({ deck }) =>
    (deck.skills ?? []).includes(name)
  ).length;
}

export function removeExternalSkillFromManagement(
  lock: Lock,
  skill: string,
  decksDir = projectDecksDir()
): number {
  delete lock.external?.[skill];
  let removedFromDecks = 0;
  for (const { path, deck } of readProjectDecks(decksDir)) {
    const skills = deck.skills ?? [];
    if (!skills.includes(skill)) continue;
    deck.skills = skills.filter((name) => name !== skill);
    const tmp = `${path}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(deck, null, 2)}\n`);
    renameSync(tmp, path);
    removedFromDecks += 1;
  }
  return removedFromDecks;
}
