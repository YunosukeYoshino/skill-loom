/**
 * Skill Replacement — 同じ名前の既存 skill を、別 source の skill へ入れ替える（ADR 0003）。
 *
 * 名前は変わらないので、deck の所属はそのまま残る。Active/Archive の状態は
 * 退避前に覚えておき、新しい skill の install 後に同じ状態へ戻す。Off の既存は
 * 手元に実体が無いので退避も install もせず、lock の取得元だけ付け替える。
 *
 * 手順は「退避所を用意する → 既存を退避 → 新しい方を install → commit → 後始末」。
 * commit より前に失敗したら退避した実体と lock のエントリを戻し、後なら後始末を
 * 最後までやり切る。どちらも手順ごとに残りを記録しており（replacement-stash.ts）、
 * 済まなかった手順だけを起動時に続ける。1 つでも残る間は退避所を捨てない。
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

import { cpSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { resolveCatalogPath } from "./catalogPaths";
import { activeDir, archiveDir } from "./config";
import { customSkillRepoDir } from "./custom";
import { errorMessage, ValueError, warningOf, withWarning } from "./errors";
import {
  assertValidExternalSkillName,
  registerInstalledExternalSelection,
  type ResolvedExternalCandidate,
  resolveSelectedExternalSkills,
  retargetExternalEntries,
  runExternalInstall,
} from "./external";
import {
  type GlobalLockEntry,
  ignoredSkills,
  type Lock,
  loadGlobalLock,
  loadLock,
  removeIgnoredSkills,
  saveLock,
} from "./inventory";
import type { ExternalCandidate } from "../infrastructure/github";
import {
  AGENT_NAMES,
  type AgentLinks,
  type LinkOverwrite,
  cliInstallDirName,
  deregisterFromCliLock,
  discardDeployedSkill,
  isAliasedExternal,
  linkAgentSkillDirs,
  moveInstalledToArchive,
  movePath,
  readAgentLinks,
  restoreAgentLink,
  restoreAgentLinks,
  setAsideCliRegistration,
  setCliLockEntries,
  trashPath,
  unlinkAgentSkillDirs,
} from "./projection";
import {
  commitStash,
  completeStep,
  createStash,
  hasPendingSteps,
  isAwaitedByAnyStash,
  isPending,
  keptCopyPath,
  type KeptRow,
  type LinkStep,
  PLACES,
  present,
  type ReplacedRow,
  type ReplacedState,
  type ReplacementHandle,
  resumeStashes,
  stashedCatalogDir,
  type StashRow,
  type Step,
  supersedeOlderStashes,
} from "./replacement-stash";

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

function lockRecordOf(
  lock: Lock,
  cliLock: Record<string, GlobalLockEntry>,
  name: string
): Omit<KeptRow, "places"> {
  const record: Omit<KeptRow, "places"> = {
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

function copyKept(dir: string, { name, places }: KeptRow): void {
  for (const place of places) {
    mkdirSync(join(dir, ".kept", place), { recursive: true });
    cpSync(join(dirOf(place), name), keptCopyPath(dir, place, name), {
      recursive: true,
      verbatimSymlinks: true,
      preserveTimestamps: true,
    });
  }
}

/**
 * 既存の実体を退避所へ移し、Inventory Lock から外す。`keep` は置き換えない導入済みの分で、
 * 元の場所に残して写しだけを取る。`added` は手元に無く、これから新しく入る名前。
 */
export function setAsideForReplacement(
  names: string[],
  keep: string[] = [],
  added: string[] = []
): ReplacementHandle {
  const incoming = [...names, ...keep, ...added];
  for (const name of incoming) assertValidExternalSkillName(name);
  const lock = loadLock();
  const cliLock = loadGlobalLock();
  const rows = names.map((name) => replacedRowOf(lock, cliLock, name));
  const kept: KeptRow[] = keep.map((name) => ({
    ...lockRecordOf(lock, cliLock, name),
    ...upstreamLinksOf(name, lock),
    places: PLACES.filter((place) => present(join(dirOf(place), name))),
  }));
  const handle = createStash({ rows, kept }, incoming, (dir) => {
    for (const row of kept) copyKept(dir, row);
  });
  if (rows.length === 0) return handle;

  try {
    for (const { name, state } of rows) {
      movePath(join(dirOf(state), name), join(handle.dir, name));
      if (state === "active") unlinkAgentSkillDirs(name);
      if (lock.external) delete lock.external[name];
      setAsideCatalogSource(lock, handle, name);
    }
    saveLock(lock);
  } catch (error) {
    throw withWarning(error, rollbackReplacement(handle));
  }
  return handle;
}

/** 新しい skill が入ったことを確かめた時点。以降は巻き戻さず後始末を進める。 */
export function commitReplacement(handle: ReplacementHandle): void {
  commitStash(handle);
}

/** 手順を実行し、済んだ分だけ印を消す。例外と警告文は「まだ済んでいない」を表す。 */
class StepRunner {
  private readonly warnings: string[] = [];

  constructor(
    private readonly handle: ReplacementHandle,
    private readonly interrupted: string
  ) {}

  warn(warning: string): void {
    if (warning && !this.warnings.includes(warning))
      this.warnings.push(warning);
  }

  attempt(run: () => void): void {
    try {
      run();
    } catch (error) {
      this.warn(
        `${this.interrupted}（次回起動時に再開）: ${errorMessage(error)}`
      );
    }
  }

  run(name: string, step: Step, action: () => string | void): void {
    if (!isPending(this.handle, name, step)) return;
    this.attempt(() => {
      const unfinished = action();
      if (unfinished) this.warn(unfinished);
      else completeStep(this.handle, name, step);
    });
  }

  /** 1 回の保存で複数の skill をまとめて済ませる手順。 */
  runTogether(
    names: string[],
    step: Step,
    action: (names: string[]) => string | void
  ): void {
    const waiting = names.filter((name) => isPending(this.handle, name, step));
    if (waiting.length === 0) return;
    this.attempt(() => {
      const unfinished = action(waiting);
      if (unfinished) this.warn(unfinished);
      else for (const name of waiting) completeStep(this.handle, name, step);
    });
  }

  finish(): string {
    if (!hasPendingSteps(this.handle))
      this.attempt(() => trashPath(this.handle.dir));
    return this.warnings.join("\n");
  }
}

/**
 * commit 前の失敗。新しく入りかけた分を捨て、退避した実体と lock のエントリを戻す。
 * 戻し先が既に埋まっていれば上書きしない。戻せなかった手順は投げずに警告文で返し、
 * 退避所に残して起動時の復旧に続けさせる。
 */
export function rollbackReplacement(
  handle: ReplacementHandle,
  overwrite: LinkOverwrite = "anything"
): string {
  const steps = new StepRunner(
    handle,
    "取り込み前の状態へ戻す処理が途中で止まりました"
  );
  const rows: StashRow[] = [...handle.rows, ...handle.kept];
  for (const row of handle.rows)
    steps.run(row.name, "catalog", () => restoreCatalogDir(handle, row));
  const unregistered = rows.filter(({ name }) =>
    isPending(handle, name, "lock")
  );
  const names = rows.map(({ name }) => name);
  const among = (waiting: string[]) =>
    rows.filter(({ name }) => waiting.includes(name));
  steps.runTogether(names, "lock", (waiting) =>
    restoreLockEntries(among(waiting))
  );
  steps.runTogether(names, "cli", (waiting) =>
    restoreCliLockEntries(among(waiting), unregistered)
  );
  for (const row of rows) {
    restoreRecordedLinks(steps, row, overwrite);
    steps.run(row.name, "files", () =>
      "state" in row ? restoreReplaced(handle, row) : restoreKept(handle, row)
    );
    // 実体がまだ戻っていない skill には、標準のリンクを張れない。
    if (!isPending(handle, row.name, "files"))
      steps.run(row.name, "links", () => setStandardLinks(row));
  }
  return steps.finish();
}

function customEntryOf(row: StashRow) {
  return "state" in row ? row.customEntry : undefined;
}

/** 失敗した後に、利用者が同じ名前を Custom として登録した。 */
function takenByCustom(lock: Lock, row: StashRow): boolean {
  const current = lock.custom?.skills?.[row.name];
  return (
    current !== undefined && !isDeepStrictEqual(current, customEntryOf(row))
  );
}

function restoreLockEntries(rows: StashRow[]): void {
  const lock = loadLock();
  const external = (lock.external ??= {});
  for (const row of rows.filter((row) => !takenByCustom(lock, row))) {
    if (row.lockEntry) external[row.name] = row.lockEntry;
    else delete external[row.name];
    const customEntry = customEntryOf(row);
    if (customEntry !== undefined) {
      const custom = (lock.custom ??= {});
      (custom.skills ??= {})[row.name] = customEntry;
    }
  }
  saveLock(lock);
}

/**
 * Inventory Lock だけ先に戻っていた行は、その後に利用者が登録を外すか変えていれば、
 * CLI の登録を古い値で復活させない。
 */
function restoreCliLockEntries(
  waiting: StashRow[],
  unregistered: StashRow[]
): string {
  const lock = loadLock();
  const rows = waiting.filter(
    (row) =>
      !takenByCustom(lock, row) &&
      (unregistered.includes(row) ||
        isDeepStrictEqual(lock.external?.[row.name] ?? null, row.lockEntry))
  );
  return setCliLockEntries({
    ...cliEntriesToDrop(rows),
    ...Object.assign(
      {},
      ...rows.map((row) => ({
        [row.name]: row.cliLockEntry,
        ...row.cliLockAliases,
      }))
    ),
  });
}

function cliEntriesToDrop(rows: StashRow[]): Record<string, null> {
  const names = new Set(rows.map((row) => row.name));
  return Object.fromEntries(
    Object.keys(loadGlobalLock())
      .filter((key) => names.has(cliInstallDirName(key)))
      .map((key) => [key, null])
  );
}

function restoreRecordedLinks(
  steps: StepRunner,
  row: StashRow,
  overwrite: LinkOverwrite
): void {
  const restore = (
    prefix: "link" | "upstream",
    link: { name: string; agentLinks: AgentLinks }
  ) => {
    for (const agent of AGENT_NAMES) {
      const step: LinkStep = `${prefix}.${agent}`;
      steps.run(row.name, step, () => {
        const { settled, warning } = restoreAgentLink(
          agent,
          link.name,
          link.agentLinks[agent],
          overwrite
        );
        steps.warn(warning);
        return settled ? "" : warning;
      });
    }
  };
  if (row.agentLinks)
    restore("link", { name: row.name, agentLinks: row.agentLinks });
  if ("places" in row && row.upstream) restore("upstream", row.upstream);
}

function setStandardLinks(row: StashRow): void {
  const active =
    "state" in row ? row.state === "active" : row.places.includes("active");
  if (active) linkAgentSkillDirs(row.name);
  else unlinkAgentSkillDirs(row.name);
}

function restoreReplaced(
  handle: ReplacementHandle,
  { name, state }: ReplacedRow
): string {
  const stashed = join(handle.dir, name);
  // 退避する前に止まった行の実体は、まだ元の場所にある。
  if (!present(stashed)) return "";
  trashPath(join(activeDir(), name));
  const target = join(dirOf(state), name);
  if (present(target))
    return `置き換え前の ${name} を戻せませんでした（戻し先が使用中）: ${stashed}`;
  movePath(stashed, target);
  return "";
}

function restoreKept(
  { dir }: ReplacementHandle,
  { name, places }: KeptRow
): void {
  const remaining = places.filter((place) =>
    present(keptCopyPath(dir, place, name))
  );
  // 写しは動かす前に全部そろえている。1 つも無ければ戻し終えた後で、今の実体は利用者のもの。
  if (places.length > 0 && remaining.length === 0) return;
  for (const place of PLACES)
    if (!places.includes(place)) trashPath(join(dirOf(place), name));
  for (const place of remaining) {
    const path = join(dirOf(place), name);
    trashPath(path);
    movePath(keptCopyPath(dir, place, name), path);
  }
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
 * commit 後。前に失敗した取り込みがこの名前を古い版へ戻さないようにし、Archive にあった分は
 * 新しい skill も Archive へ送る。残った手順は投げずに警告文で返し、起動時に続ける。
 */
export function finishReplacement(handle: ReplacementHandle): string {
  const steps = new StepRunner(handle, "置き換えの後始末が途中で止まりました");
  for (const name of handle.pending.keys())
    steps.run(name, "supersede", () => supersedeOlderStashes(handle, name));
  steps.runTogether([...handle.pending.keys()], "unignore", (names) => {
    removeIgnoredSkills(new Set(names));
  });
  for (const { name } of handle.rows) {
    // 移し終えた後のリンクは利用者のもの。
    steps.run(name, "archive", () => {
      if (present(join(activeDir(), name))) moveInstalledToArchive(name);
    });
    if (isPending(handle, name, "archive")) continue;
    // 移した後に利用者が有効化していれば、CLI の登録は使用中。
    steps.run(name, "unregister", () =>
      present(join(activeDir(), name)) ? "" : setAsideCliRegistration(name)
    );
  }
  return steps.finish();
}

type InstallScope = {
  keep?: string[];
  added?: string[];
  /** 退避所が受け持たない、新しく入った分の片付け。戻り値は警告文。 */
  undoInstall?: () => string;
};

/**
 * 退避 → install → commit → 後始末 を通す。commit までに失敗したら巻き戻してから投げ直す。
 * 後始末の失敗は投げない（新しい skill は入っている）。
 */
export async function replaceWhileInstalling<T>(
  names: string[],
  install: () => Promise<T>,
  { keep = [], added = [], undoInstall = () => "" }: InstallScope = {}
): Promise<[T, string]> {
  const handle = setAsideForReplacement(names, keep, added);
  let installed: T;
  try {
    installed = await install();
    commitReplacement(handle);
  } catch (error) {
    throw withWarning(
      withWarning(error, undoInstall()),
      rollbackReplacement(handle)
    );
  }
  return [installed, finishReplacement(handle)];
}

/**
 * 選んだ候補を取り込む。置き換える行のうち手元に実体があるものは退避してから入れ、
 * Off の既存は lock の付け替えだけで済ませる。どれか 1 つでも失敗すれば全部を元へ戻す。戻り値は [ignore 解除数, 警告文]。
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
  const offNames = off.map((row) => row.deployName);
  const incoming = resolved.map((row) => row.deployName);
  const ignored = ignoredSkills();
  const unignored = incoming.filter((name) => ignored.has(name)).length;

  const install = async () => {
    let warning = "";
    if (toInstall.length > 0) {
      const names = new Set(toInstall.map((row) => row.deployName));
      warning = await runExternalInstall(source, names, toInstall);
      registerInstalledExternalSelection(source, names, toInstall);
    }
    retargetExternalEntries(source, off);
    return warning;
  };
  const undoInstall = () => discardAdded(linksBefore);

  const keep = [...alreadyInstalled, ...offNames];
  if (placed.length + keep.length > 0 || isAwaitedByAnyStash([...added])) {
    const warnings = await replaceWhileInstalling(placed, install, {
      keep,
      added: [...added],
      undoInstall,
    });
    return [unignored, warnings.filter(Boolean).join("\n")];
  }
  try {
    const warning = await install();
    removeIgnoredSkills(new Set(incoming));
    return [unignored, warning];
  } catch (error) {
    throw withWarning(error, undoInstall());
  }
}

/** 新しく入りかけた分の実体・lock・CLI 登録を捨て、リンクを取り込み前へ戻す。 */
function discardAdded(linksBefore: Map<string, AgentLinks>): string {
  const added = [...linksBefore.keys()];
  const discarded = new Set<string>();
  const warnings = [
    warningOf(() => {
      const current = loadLock();
      for (const name of added) delete current.external?.[name];
      saveLock(current);
    }),
    ...added.map((name) =>
      warningOf(() => {
        discardDeployedSkill(name);
        discarded.add(name);
      })
    ),
    ...[...linksBefore].map(([name, links]) => restoreAgentLinks(name, links)),
  ];
  warnings.push(deregisterFromCliLock(discarded));
  return warnings.filter(Boolean).join("\n");
}

/**
 * 選んだ候補を、いまの登録と突き合わせる。前の取り込みの片付けが残っていれば先に済ませる。
 * 途中の状態を「導入済み」と読むと、Archive の skill を Active として入れ直してしまう。
 * 戻り値は [突き合わせた候補, 片付けの警告文]。
 */
export function resolveImport(
  source: string,
  selected: Set<string>,
  candidates: ExternalCandidate[],
  replace?: Set<string>
): [ResolvedExternalCandidate[], string] {
  const warning = warningOf(recoverPendingReplacements);
  try {
    const resolved = resolveSelectedExternalSkills(
      loadLock(),
      source,
      selected,
      candidates,
      replace
    );
    return [resolved, warning];
  } catch (error) {
    throw withWarning(error, warning);
  }
}

/** 起動時に、途中で止まった置き換えを journal の phase に従って片付ける。戻り値は警告文。 */
export function recoverPendingReplacements(): string {
  return resumeStashes((handle) =>
    handle.phase === "committed"
      ? finishReplacement(handle)
      : rollbackReplacement(handle, "app-links")
  )
    .filter(Boolean)
    .join("\n");
}
