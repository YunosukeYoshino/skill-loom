/**
 * Skill Replacement — 同じ名前の既存 skill を、別 source の skill へ入れ替える（ADR 0003）。
 *
 * 名前は変わらないので、deck の所属はそのまま残る。Active/Archive の状態は
 * 退避前に覚えておき、新しい skill の install 後に同じ状態へ戻す。Off の既存は
 * 手元に実体が無いので退避も install もせず、lock の取得元だけ付け替える。
 *
 * 手順は「journal を書く → 既存を退避 → 新しい方を install → commit → 後始末」。
 * commit より前に失敗したら退避した実体と lock のエントリを戻し、後なら後始末を
 * 最後までやり切る。途中でプロセスが落ちても、起動時に journal から同じ判断で続きを行う。
 *
 * 退避所は archive 直下の `.replace/<id>/`。同じ FS 上なので rename で済み、
 * dot で始まるので Projection からは見えない。
 *
 * 同じ source から導入済みの skill を一緒に選んだときは、置き換えではないので元の場所に
 * 置いたまま、写しだけを退避所の `.kept/` に取る。失敗したら写しから戻し、成功なら捨てる。
 *
 * Archive 中の Custom を置き換えるときは、Catalog 側の原本も `.catalog/` へ退避して
 * Inventory Lock の custom から外す。後始末で退避所ごとゴミ箱へ送り、原本の削除は
 * 取り込みの commit に含める。巻き戻しでは原本と custom のエントリを戻す。
 */

import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { resolveCatalogPath } from "./catalogPaths";
import { activeDir, archiveDir } from "./config";
import { customSkillRepoDir } from "./custom";
import { errorMessage, ValueError, warningOf, withWarning } from "./errors";
import {
  assertValidExternalSkillName,
  isArgvSafeSkillName,
  registerInstalledExternalSelection,
  type ResolvedExternalCandidate,
  retargetExternalEntries,
  runExternalInstall,
} from "./external";
import {
  type CustomSkillMeta,
  type ExternalSkillMeta,
  type GlobalLockEntry,
  type Lock,
  loadGlobalLock,
  loadLock,
  removeIgnoredSkills,
  saveLock,
} from "./inventory";
import {
  type AgentLinks,
  type LinkOverwrite,
  archiveInstalledSkills,
  cliInstallDirName,
  deregisterFromCliLock,
  discardDeployedSkill,
  isAgentLinks,
  isAliasedExternal,
  linkAgentSkillDirs,
  movePath,
  readAgentLinks,
  restoreAgentLinks,
  setCliLockEntries,
  trashPath,
  unlinkAgentSkillDirs,
} from "./projection";

const PLACES = ["active", "archive"] as const;

type ReplacedState = (typeof PLACES)[number];

type LockRecord = {
  name: string;
  lockEntry: ExternalSkillMeta | null;
  cliLockEntry: GlobalLockEntry | null;
  /** 同じフォルダを指す、名前の違う CLI lock の key（上流名 `X MCP guide` など）。 */
  cliLockAliases?: Record<string, GlobalLockEntry>;
  /** 退避前のエージェントのリンク。この記録を持たない版の journal には無い。 */
  agentLinks?: AgentLinks;
  /** 一度戻そうとしたリンクは利用者のもの。起動時の復旧でも、もう戻さない。 */
  linksAttempted?: true;
  /** 実体は戻したが Inventory Lock を保存できなかった。 */
  recordsPending?: true;
};

/** 置き換える 1 件。`customEntry` は Custom を置き換えるときだけ付く。 */
type ReplacedRow = LockRecord & {
  state: ReplacedState;
  customEntry?: CustomSkillMeta | string;
  /** 本体と lock は戻し済み。Catalog の原本だけが戻し待ちの行に立つ。 */
  restored?: true;
};

type KeptRow = LockRecord & {
  /** 展開名と違う上流名で入れ直す skill の、CLI が書き換える上流名のリンク。 */
  upstream?: { name: string; agentLinks: AgentLinks };
  places: ReplacedState[];
  filesRestored?: true;
};

type LockRow = LockRecord & Pick<ReplacedRow, "customEntry">;

type Journal = {
  version: 1;
  phase: "prepared" | "committed";
  rows: ReplacedRow[];
  kept?: KeptRow[];
  /** 退避した物の有無だけで戻し待ちかどうかが分かる。古い版の journal には無い。 */
  stashTracksRestore?: boolean;
};

export type ReplacementHandle = {
  dir: string;
  rows: ReplacedRow[];
  kept: KeptRow[];
  stashTracksRestore: boolean;
};

function present(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

function replaceRoot(): string {
  return join(archiveDir(), ".replace");
}

function isPlaced(name: string): boolean {
  return present(join(activeDir(), name)) || present(join(archiveDir(), name));
}

function stateOf(name: string): ReplacedState {
  const active = present(join(activeDir(), name));
  const archived = present(join(archiveDir(), name));
  // どちらを残すべきか決められない。退避・巻き戻しの前提が崩れるので入口で止める。
  if (active && archived)
    throw new ValueError(`${name} is in both Active and Archive`);
  if (active) return "active";
  if (archived) return "archive";
  throw new ValueError(`${name} is not installed`);
}

function dirOf(state: ReplacedState): string {
  return state === "active" ? activeDir() : archiveDir();
}

function stashedCatalogDir(handle: ReplacementHandle, name: string): string {
  return join(handle.dir, ".catalog", name);
}

function keptCopyPath(
  handle: ReplacementHandle,
  place: ReplacedState,
  name: string
): string {
  return join(handle.dir, ".kept", place, name);
}

function writeJournal(
  handle: ReplacementHandle,
  phase: Journal["phase"]
): void {
  const journal: Journal = {
    version: 1,
    phase,
    rows: handle.rows,
    kept: handle.kept,
    stashTracksRestore: handle.stashTracksRestore,
  };
  const path = join(handle.dir, "journal.json");
  writeFileSync(`${path}.tmp`, `${JSON.stringify(journal, null, 2)}\n`);
  renameSync(`${path}.tmp`, path);
}

function lockRecordOf(
  lock: Lock,
  cliLock: Record<string, GlobalLockEntry>,
  name: string
): LockRecord {
  const record: LockRecord = {
    name,
    lockEntry: lock.external?.[name] ?? null,
    cliLockEntry: cliLock[name] ?? null,
    agentLinks: readAgentLinks(name),
  };
  const aliases = Object.entries(cliLock).filter(
    ([key]) => key !== name && cliInstallDirName(key) === name
  );
  if (aliases.length > 0) record.cliLockAliases = Object.fromEntries(aliases);
  return record;
}

function upstreamLinksOf(name: string, lock: Lock): Pick<KeptRow, "upstream"> {
  const meta = lock.external?.[name];
  if (!isAliasedExternal(name, meta)) return {};
  const upstream = cliInstallDirName(meta.installSkill);
  if (upstream === name) return {};
  return {
    upstream: { name: upstream, agentLinks: readAgentLinks(upstream) },
  };
}

function replacedRowOf(
  lock: Lock,
  cliLock: Record<string, GlobalLockEntry>,
  name: string
): ReplacedRow {
  const row: ReplacedRow = {
    ...lockRecordOf(lock, cliLock, name),
    state: stateOf(name),
  };
  const customEntry = lock.custom?.skills?.[name];
  if (customEntry === undefined) return row;
  // 有効なまま使っている Custom の原本を、取り込みの副作用で消さない。
  if (row.state !== "archive")
    throw new ValueError(`Custom skill ${name} is not archived`);
  return { ...row, customEntry };
}

/** Custom の原本を退避所へ移し、custom のエントリを外す。Custom でなければ何もしない。 */
function setAsideCatalogSource(
  lock: Lock,
  handle: ReplacementHandle,
  name: string
): void {
  const source = customSkillRepoDir(lock, name);
  if (source) {
    mkdirSync(join(handle.dir, ".catalog"), { recursive: true });
    movePath(source, stashedCatalogDir(handle, name));
  }
  if (lock.custom?.skills) delete lock.custom.skills[name];
}

function offMarkPath(handle: ReplacementHandle, name: string): string {
  return join(handle.dir, ".kept", "off", name);
}

function copyKept(handle: ReplacementHandle, { name, places }: KeptRow): void {
  if (places.length === 0)
    mkdirSync(offMarkPath(handle, name), { recursive: true });
  for (const place of places) {
    const copy = keptCopyPath(handle, place, name);
    mkdirSync(join(handle.dir, ".kept", place), { recursive: true });
    cpSync(join(dirOf(place), name), `${copy}.tmp`, {
      recursive: true,
      verbatimSymlinks: true,
      preserveTimestamps: true,
    });
    renameSync(`${copy}.tmp`, copy);
  }
}

/**
 * 既存の実体を退避所へ移し、Inventory Lock から外す。`keep` は置き換えない導入済みの分で、
 * 元の場所に残して写しだけを取る。何か動かす前に journal を書く。
 */
export function setAsideForReplacement(
  names: string[],
  keep: string[] = []
): ReplacementHandle {
  for (const name of [...names, ...keep]) assertValidExternalSkillName(name);
  const lock = loadLock();
  const cliLock = loadGlobalLock();
  const rows = names.map((name) => replacedRowOf(lock, cliLock, name));
  const kept: KeptRow[] = keep.map((name) => ({
    ...lockRecordOf(lock, cliLock, name),
    ...upstreamLinksOf(name, lock),
    places: PLACES.filter((place) => present(join(dirOf(place), name))),
  }));

  mkdirSync(replaceRoot(), { recursive: true });
  const handle = {
    dir: mkdtempSync(join(replaceRoot(), "r-")),
    rows,
    kept,
    stashTracksRestore: true,
  };
  writeJournal(handle, "prepared");

  try {
    for (const row of kept) copyKept(handle, row);
    for (const { name, state } of rows) {
      movePath(join(dirOf(state), name), join(handle.dir, name));
      if (state === "active") unlinkAgentSkillDirs(name);
      if (lock.external) delete lock.external[name];
      setAsideCatalogSource(lock, handle, name);
    }
    saveLock(lock);
  } catch (error) {
    // 退避の途中で止まった分はすぐ戻す。戻しきれなくても journal が残り、
    // 起動時の復旧が同じ判断で続きを行う。
    throw withWarning(error, rollbackReplacement(handle));
  }
  return handle;
}

/** 新しい skill が入ったことを確かめた時点。以降は巻き戻さず後始末を進める。 */
export function commitReplacement(handle: ReplacementHandle): void {
  writeJournal(handle, "committed");
}

function isStashed(handle: ReplacementHandle, { name }: LockRow): boolean {
  return present(join(handle.dir, name));
}

/**
 * 退避した実体や写しが残っている間だけ、その行は戻し待ち。戻すと無くなるので、
 * journal を保存できずに古い記録が残っても、戻し済みの行を二度は戻さない。
 */
function awaitsRestore(
  handle: ReplacementHandle,
  row: ReplacedRow | KeptRow
): boolean {
  if ("state" in row) return isStashed(handle, row);
  if (row.filesRestored) return false;
  if (row.places.length === 0 && !handle.stashTracksRestore) return true;
  return [
    ...PLACES.map((place) => keptCopyPath(handle, place, row.name)),
    offMarkPath(handle, row.name),
  ].some(present);
}

/**
 * commit 前の失敗。新しく入りかけた分を捨て、退避した実体と lock のエントリを戻す。
 * 戻し先が既に埋まっていれば上書きせず、退避所を残して警告文を返す。途中で止まっても
 * 投げずに警告文で返し、残りは journal から起動時の復旧が続ける。
 */
export function rollbackReplacement(
  handle: ReplacementHandle,
  overwrite: LinkOverwrite = "anything"
): string {
  const rows = [...handle.rows.filter((row) => !row.restored), ...handle.kept];
  const waiting = rows.filter((row) => awaitsRestore(handle, row));
  const alreadyRestored = rows.filter((row) => !waiting.includes(row));
  const warnings: string[] = [];
  const attempt = (step: () => void): boolean => {
    try {
      step();
      return true;
    } catch (error) {
      warnings.push(
        `取り込み前の状態へ戻す処理が途中で止まりました（次回起動時に再開）: ${errorMessage(error)}`
      );
      return false;
    }
  };

  // 古い版は実体、リンク、登録の順に戻すので、実体が戻っていても残りは済んでいない。
  if (!handle.stashTracksRestore)
    for (const row of alreadyRestored) {
      row.recordsPending = true;
      if (!("places" in row && row.filesRestored))
        warnings.push(restoreLinksOnce(row, overwrite));
    }
  for (const row of handle.rows)
    attempt(() => warnings.push(restoreCatalogDir(handle, row)));
  // 実体が戻ると戻し待ちでなくなる。登録を先に戻し、間で落ちても登録が欠けないようにする。
  const records: LockRow[] = [...waiting];
  const registered = attempt(() => {
    const lock = loadLock();
    records.push(...alreadyRestored.filter((row) => lacksRecords(lock, row)));
    restoreLockEntries(lock, records);
  });
  warnings.push(warningOf(() => restoreCliLockEntries(records)));
  const left = waiting.filter((row) => {
    if (row.agentLinks) warnings.push(restoreLinksOnce(row, overwrite));
    const moved = attempt(() => warnings.push(restoreFiles(handle, row)));
    if (!moved || isStashed(handle, row)) return true;
    warnings.push(restoreLinksOnce(row, overwrite));
    return false;
  });
  if (registered) forgetRestored(handle, left);
  else
    for (const row of rows) if (!left.includes(row)) row.recordsPending = true;
  attempt(() => saveOrDiscardStash(handle));
  return warnings.filter(Boolean).join("\n");
}

/** 実体を戻し終えた後に成功した取り込みの登録は、古い登録で上書きしない。 */
function lacksRecords(lock: Lock, row: LockRow): boolean {
  if (lock.custom?.skills?.[row.name] !== undefined) return false;
  const current = lock.external?.[row.name];
  if (!current) return true;
  return (
    row.recordsPending === true && isDeepStrictEqual(current, row.lockEntry)
  );
}

function restoreLockEntries(lock: Lock, records: LockRow[]): void {
  const external = (lock.external ??= {});
  for (const { name, lockEntry, customEntry } of records) {
    if (lockEntry) external[name] = lockEntry;
    else delete external[name];
    if (customEntry !== undefined) {
      const custom = (lock.custom ??= {});
      (custom.skills ??= {})[name] = customEntry;
    }
  }
  saveLock(lock);
}

function restoreCliLockEntries(records: LockRecord[]): string {
  return setCliLockEntries({
    ...cliEntriesToDrop(records),
    ...Object.assign(
      {},
      ...records.map((row) => ({
        [row.name]: row.cliLockEntry,
        ...row.cliLockAliases,
      }))
    ),
  });
}

function restoreLinksOnce(
  row: ReplacedRow | KeptRow,
  overwrite: LinkOverwrite
): string {
  if (row.linksAttempted) return "";
  row.linksAttempted = true;
  return warningOf(() => restoreLinks(row, overwrite));
}

function forgetRestored(handle: ReplacementHandle, left: LockRow[]): void {
  handle.rows = handle.rows.map((row) =>
    left.includes(row) ? row : { ...row, restored: true }
  );
  handle.kept = handle.kept.filter((row) => left.includes(row));
}

function saveOrDiscardStash(handle: ReplacementHandle): void {
  const finished =
    handle.kept.length === 0 &&
    handle.rows.every(
      (row) => row.restored && !present(stashedCatalogDir(handle, row.name))
    );
  if (!finished) return writeJournal(handle, "prepared");
  // 捨てるのに失敗したときのための更新なので、保存できなくても捨てる方へ進む。
  warningOf(() => writeJournal(handle, "prepared"));
  trashPath(handle.dir);
}

function cliEntriesToDrop(records: LockRecord[]): Record<string, null> {
  const names = new Set(records.map((row) => row.name));
  return Object.fromEntries(
    Object.keys(loadGlobalLock())
      .filter((key) => names.has(cliInstallDirName(key)))
      .map((key) => [key, null])
  );
}

function restoreFiles(
  handle: ReplacementHandle,
  row: ReplacedRow | KeptRow
): string {
  if ("state" in row) return restoreReplaced(handle, row);
  return restoreKept(handle, row);
}

function restoreReplaced(
  handle: ReplacementHandle,
  { name, state }: ReplacedRow
): string {
  const stashed = join(handle.dir, name);
  trashPath(join(activeDir(), name));
  const target = join(dirOf(state), name);
  if (present(target))
    return `置き換え前の ${name} を戻せませんでした（戻し先が使用中）: ${stashed}`;
  movePath(stashed, target);
  return "";
}

function restoreLinks(
  row: ReplacedRow | KeptRow,
  overwrite: LinkOverwrite
): string {
  const { name, agentLinks } = row;
  const upstream = "places" in row ? row.upstream : undefined;
  if (agentLinks)
    return [{ name, agentLinks }, ...(upstream ? [upstream] : [])]
      .map((link) => restoreAgentLinks(link.name, link.agentLinks, overwrite))
      .filter(Boolean)
      .join("\n");
  const active =
    "state" in row ? row.state === "active" : row.places.includes("active");
  if (active) linkAgentSkillDirs(name);
  else unlinkAgentSkillDirs(name);
  return "";
}

function restoreKept(handle: ReplacementHandle, row: KeptRow): string {
  const { name, places } = row;
  for (const place of PLACES)
    if (!places.includes(place)) trashPath(join(dirOf(place), name));
  for (const place of places) {
    const copy = keptCopyPath(handle, place, name);
    if (!present(copy)) continue;
    const path = join(dirOf(place), name);
    trashPath(path);
    movePath(copy, path);
  }
  row.filesRestored = true;
  const mark = offMarkPath(handle, name);
  return present(mark) ? warningOf(() => rmdirSync(mark)) : "";
}

/** Custom の原本を Catalog の元の場所へ戻す。戻せなければ警告文を返す。 */
function restoreCatalogDir(
  handle: ReplacementHandle,
  row: ReplacedRow
): string {
  const stashed = stashedCatalogDir(handle, row.name);
  const entry = row.customEntry;
  const repoPath = typeof entry === "object" ? entry.repoPath : undefined;
  if (!repoPath || !present(stashed)) return "";
  // journal は書き換えられうるので、戻し先は必ず Catalog Root の内側に解決する。
  const target = resolveCatalogPath(repoPath);
  if (present(target))
    return `置き換え前の ${row.name} の原本を戻せませんでした（戻し先が使用中）: ${stashed}`;
  movePath(stashed, target);
  return "";
}

/**
 * commit 後。Archive にあった分は新しい skill も Archive へ送り、退避所を捨てる。
 * 起動時の復旧からも呼ぶので、既に済んだ手順は飛ばす。戻り値は警告文。
 */
export function finishReplacement(handle: ReplacementHandle): string {
  const archived = handle.rows
    .filter(
      (row) => row.state === "archive" && present(join(activeDir(), row.name))
    )
    .map((row) => row.name);
  const warnings = [archiveInstalledSkills(new Set(archived))];
  // archive への移動が途中で止まっても CLI lock 側はここで収束させる。
  // journal を捨てる前に行わないと、中途半端なエントリが残り続ける。
  if (archived.length > 0)
    warnings.push(deregisterFromCliLock(new Set(archived)));
  trashPath(handle.dir);
  return warnings.filter(Boolean).join("\n");
}

/**
 * commit を保存できなくても、退避所が無ければ起動時に巻き戻されない。どちらもできなければ
 * 新しい skill を動かさずに警告文を返す。Archive へ動かすと、巻き戻しの戻し先が埋まる。
 */
function commitOrDiscardStash(handle: ReplacementHandle): string {
  const unsaved = warningOf(() => commitReplacement(handle));
  if (!unsaved) return "";
  const kept = warningOf(() => trashPath(handle.dir));
  return kept
    ? `置き換えを確定できませんでした（次回起動時に取り込み前へ巻き戻し）: ${unsaved}\n${kept}`
    : "";
}

/**
 * 退避 → install → commit → 後始末 を通す。install が投げたら巻き戻してから投げ直す。
 * 後始末の失敗は投げない（新しい skill は入っている）。journal が残り、次回起動時に続きを行う。
 */
export async function replaceWhileInstalling<T>(
  names: string[],
  install: () => Promise<T>,
  keep: string[] = []
): Promise<[T, string]> {
  const handle = setAsideForReplacement(names, keep);
  let installed: T;
  try {
    installed = await install();
  } catch (error) {
    throw withWarning(error, rollbackReplacement(handle));
  }
  const uncommitted = commitOrDiscardStash(handle);
  if (uncommitted) return [installed, uncommitted];
  try {
    return [installed, finishReplacement(handle)];
  } catch (error) {
    return [
      installed,
      `置き換えの後始末が途中で止まりました（次回起動時に再開）: ${errorMessage(error)}`,
    ];
  }
}

/**
 * 選んだ候補を取り込む。置き換える行のうち手元に実体があるものは退避してから入れ、
 * Off の既存は lock の付け替えだけで済ませる。戻り値は [ignore 解除数, 警告文]。
 */
export async function installExternalSelection(
  source: string,
  resolved: ResolvedExternalCandidate[]
): Promise<[number, string]> {
  const off = resolved.filter(
    (row) => row.conflict && !isPlaced(row.deployName)
  );
  const toInstall = resolved.filter((row) => !off.includes(row));
  const placed = toInstall
    .filter((row) => row.conflict)
    .map((row) => row.deployName);
  const registered = loadLock().external ?? {};
  const withoutConflict = toInstall
    .filter((row) => !row.conflict)
    .map((row) => row.deployName);
  const alreadyInstalled = withoutConflict.filter(
    (name) => name in registered || isPlaced(name)
  );
  // 置き換え以外で新たに入る分。install の途中失敗は巻き戻しの対象外なので、
  // 入りかけた実体・lock・CLI 登録をここで落とす。
  const added = new Set(
    withoutConflict.filter((name) => !alreadyInstalled.includes(name))
  );
  const linksBefore = new Map(
    [...added].map((name) => [name, readAgentLinks(name)])
  );
  const install = async () => {
    if (toInstall.length === 0) return 0;
    const names = new Set(toInstall.map((row) => row.deployName));
    try {
      await runExternalInstall(source, names, toInstall);
      return registerInstalledExternalSelection(source, names, toInstall)[1];
    } catch (error) {
      const discarded = new Set<string>();
      const warnings = [
        warningOf(() => {
          const current = loadLock();
          for (const name of added) delete current.external?.[name];
          saveLock(current);
        }),
        ...[...added].map((name) =>
          warningOf(() => {
            discardDeployedSkill(name);
            discarded.add(name);
          })
        ),
        ...[...linksBefore].map(([name, links]) =>
          restoreAgentLinks(name, links)
        ),
      ];
      warnings.push(deregisterFromCliLock(discarded));
      throw withWarning(error, warnings.filter(Boolean).join("\n"));
    }
  };
  const [unignored, warning] =
    placed.length + alreadyInstalled.length === 0
      ? [await install(), ""]
      : await replaceWhileInstalling(placed, install, alreadyInstalled);
  retargetExternalEntries(source, off);
  // 取り込んだ source の管理対象になるので、ignore に残したままにすると見えなくなる。
  if (off.length > 0)
    removeIgnoredSkills(new Set(off.map((row) => row.deployName)));
  return [unignored, warning];
}

function isValidJournalRow(row: unknown): row is ReplacedRow {
  if (!row || typeof row !== "object" || Array.isArray(row)) return false;
  const candidate = row as Record<string, unknown>;
  return (
    typeof candidate.name === "string" &&
    isArgvSafeSkillName(candidate.name) &&
    (candidate.state === "active" || candidate.state === "archive") &&
    isJournalCustomEntry(candidate.customEntry) &&
    isJournalAgentLinks(candidate.agentLinks)
  );
}

function isJournalAgentLinks(value: unknown): boolean {
  return value === undefined || isAgentLinks(value);
}

function isJournalUpstream(value: unknown): boolean {
  if (value === undefined) return true;
  if (!value || typeof value !== "object") return false;
  const { name, agentLinks } = value as Record<string, unknown>;
  return (
    typeof name === "string" &&
    isArgvSafeSkillName(name) &&
    isAgentLinks(agentLinks)
  );
}

function isValidKeptRow(row: unknown): row is KeptRow {
  if (!row || typeof row !== "object" || Array.isArray(row)) return false;
  const { name, places, agentLinks, upstream } = row as Record<string, unknown>;
  return (
    typeof name === "string" &&
    isArgvSafeSkillName(name) &&
    Array.isArray(places) &&
    places.every((place) => PLACES.includes(place)) &&
    isJournalAgentLinks(agentLinks) &&
    isJournalUpstream(upstream)
  );
}

function isJournalCustomEntry(value: unknown): boolean {
  if (value === undefined || typeof value === "string") return true;
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readJournal(dir: string): Journal | null {
  try {
    const journal = JSON.parse(
      readFileSync(join(dir, "journal.json"), "utf8")
    ) as Journal;
    return journal.version === 1 &&
      (journal.phase === "prepared" || journal.phase === "committed") &&
      Array.isArray(journal.rows) &&
      journal.rows.every(isValidJournalRow) &&
      (journal.kept ?? []).every(isValidKeptRow)
      ? journal
      : null;
  } catch {
    return null;
  }
}

/** 起動時に、途中で止まった置き換えを journal の phase に従って片付ける。戻り値は警告文。 */
export function recoverPendingReplacements(): string {
  const root = replaceRoot();
  if (!existsSync(root)) return "";
  const warnings: string[] = [];
  for (const entry of readdirSync(root)) {
    const dir = join(root, entry);
    const journal = readJournal(dir);
    if (!journal) {
      warnings.push(`置き換えの記録を読めませんでした: ${dir}`);
      continue;
    }
    const handle = {
      dir,
      rows: journal.rows,
      kept: journal.kept ?? [],
      stashTracksRestore: journal.stashTracksRestore === true,
    };
    warnings.push(
      journal.phase === "committed"
        ? finishReplacement(handle)
        : rollbackReplacement(handle, "app-links")
    );
  }
  return warnings.filter(Boolean).join("\n");
}
