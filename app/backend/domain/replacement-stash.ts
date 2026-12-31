/**
 * Skill Replacement の退避所（ADR 0003）。何を戻し、何が残っているかの記録だけを受け持つ。
 *
 * 残りの手順は `steps/<skill>/<手順>` の空ファイルで表し、済むたびに消す。書き込みは全部、
 * 何かを動かす前に済ませる。途中からは消すことと rename だけで進み、ディスク満杯などで
 * それも失敗した手順はファイルが残るので、次の復旧がそこから続ける。どこまで済んだかを
 * 値の比較で推測しない。
 */

import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { archiveDir } from "./config";
import { warningOf, withWarning } from "./errors";
import { isArgvSafeSkillName } from "./external";
import type {
  CustomSkillMeta,
  ExternalSkillMeta,
  GlobalLockEntry,
} from "./inventory";
import {
  AGENT_NAMES,
  type AgentLinks,
  type AgentName,
  isAgentLinks,
  trashPath,
} from "./projection";

export const PLACES = ["active", "archive"] as const;

export type ReplacedState = (typeof PLACES)[number];

type LockRecord = {
  name: string;
  lockEntry: ExternalSkillMeta | null;
  cliLockEntry: GlobalLockEntry | null;
  /** 同じフォルダを指す、名前の違う CLI lock の key（上流名 `X MCP guide` など）。 */
  cliLockAliases?: Record<string, GlobalLockEntry>;
  /** 退避前のエージェントのリンク。この記録を持たない版の journal には無い。 */
  agentLinks?: AgentLinks;
};

/** 置き換える 1 件。`customEntry` は Custom を置き換えるときだけ付く。 */
export type ReplacedRow = LockRecord & {
  state: ReplacedState;
  customEntry?: CustomSkillMeta | string;
};

export type KeptRow = LockRecord & {
  /** 展開名と違う上流名で入れ直す skill の、CLI が書き換える上流名のリンク。 */
  upstream?: { name: string; agentLinks: AgentLinks };
  places: ReplacedState[];
};

export type StashRow = ReplacedRow | KeptRow;

type Phase = "prepared" | "committed";

export type LinkStep = `link.${AgentName}` | `upstream.${AgentName}`;

type RollbackStep = "files" | "catalog" | "lock" | "cli" | "links" | LinkStep;

type FinishStep = "supersede" | "unignore" | "archive" | "unregister";

export type Step = RollbackStep | FinishStep;

const PHASE_OF_STEP: Record<Step, Phase> = {
  files: "prepared",
  catalog: "prepared",
  lock: "prepared",
  cli: "prepared",
  links: "prepared",
  "link.claude": "prepared",
  "link.gemini": "prepared",
  "upstream.claude": "prepared",
  "upstream.gemini": "prepared",
  supersede: "committed",
  unignore: "committed",
  archive: "committed",
  unregister: "committed",
};

function isStep(name: string): name is Step {
  return Object.hasOwn(PHASE_OF_STEP, name);
}

type Journal = {
  version: 1;
  phase: Phase;
  rows: ReplacedRow[];
  kept?: KeptRow[];
  /** 手順の印を持つ退避所にだけある。後から始めた取り込みほど大きい。 */
  startedAt?: number;
  /** 済んだのに印を消せなかった手順。 */
  done?: string[];
};

type PendingSteps = Map<string, Set<Step>>;

export type ReplacementHandle = {
  dir: string;
  phase: Phase;
  rows: ReplacedRow[];
  kept: KeptRow[];
  startedAt: number;
  done: string[];
  pending: PendingSteps;
};

type StashContent = Pick<ReplacementHandle, "rows" | "kept">;

function replaceRoot(): string {
  return join(archiveDir(), ".replace");
}

const PREPARING = ".preparing-";
const READY = "r-";
const STEPS = "steps";
const SUPERSEDED = ".superseded";

export function present(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

export function stashedCatalogDir(
  { dir }: Pick<ReplacementHandle, "dir">,
  name: string
): string {
  return join(dir, ".catalog", name);
}

export function keptCopyPath(
  dir: string,
  place: ReplacedState,
  name: string
): string {
  return join(dir, ".kept", place, name);
}

function linkSteps({ agentLinks }: LockRecord): Step[] {
  if (!agentLinks) return ["links"];
  return AGENT_NAMES.map((agent): Step => `link.${agent}`);
}

function replacedSteps(row: ReplacedRow): Step[] {
  return [
    "files",
    "lock",
    "cli",
    ...linkSteps(row),
    ...(row.customEntry === undefined ? [] : (["catalog"] as const)),
    ...(row.state === "archive" ? (["archive", "unregister"] as const) : []),
  ];
}

function keptSteps(row: KeptRow): Step[] {
  return [
    "files",
    "lock",
    "cli",
    ...linkSteps(row),
    ...(row.upstream
      ? AGENT_NAMES.map((agent): Step => `upstream.${agent}`)
      : []),
  ];
}

function plannedSteps(
  { rows, kept }: StashContent,
  incoming: string[]
): PendingSteps {
  const pending: PendingSteps = new Map(
    incoming.map((name) => [name, new Set<Step>(["supersede", "unignore"])])
  );
  const plan = (name: string, steps: Step[]) =>
    pending.set(name, new Set([...(pending.get(name) ?? []), ...steps]));
  for (const row of rows) plan(row.name, replacedSteps(row));
  for (const row of kept) plan(row.name, keptSteps(row));
  return pending;
}

function writeMarks(dir: string, pending: PendingSteps): void {
  mkdirSync(join(dir, SUPERSEDED), { recursive: true });
  for (const [name, steps] of pending) {
    mkdirSync(join(dir, STEPS, name), { recursive: true });
    for (const step of steps) writeFileSync(join(dir, STEPS, name, step), "");
  }
}

function writeJournal(
  dir: string,
  { rows, kept, startedAt, done, phase }: Omit<ReplacementHandle, "dir">,
  file = "journal.json"
): void {
  const journal: Journal = { version: 1, phase, rows, kept, startedAt, done };
  const path = join(dir, file);
  writeFileSync(`${path}.tmp`, `${JSON.stringify(journal, null, 2)}\n`);
  renameSync(`${path}.tmp`, path);
}

/**
 * 退避所を用意する。`fill` まで済んでから名前を付けるので、途中で止まった分は復旧の
 * 対象にならない。確定の記録も先に書いておき、確定そのものは rename だけで済ませる。
 */
export function createStash(
  content: StashContent,
  incoming: string[],
  fill: (dir: string) => void
): ReplacementHandle {
  mkdirSync(replaceRoot(), { recursive: true });
  const preparing = mkdtempSync(join(replaceRoot(), PREPARING));
  const stash = {
    ...content,
    phase: "prepared" as const,
    startedAt: nextStart(),
    done: [],
    pending: plannedSteps(content, incoming),
  };
  const dir = join(
    replaceRoot(),
    `${READY}${basename(preparing).slice(PREPARING.length)}`
  );
  try {
    writeJournal(preparing, stash);
    writeJournal(preparing, { ...stash, phase: "committed" }, "commit.json");
    writeMarks(preparing, stash.pending);
    fill(preparing);
    renameSync(preparing, dir);
  } catch (error) {
    throw withWarning(
      error,
      warningOf(() => trashPath(preparing))
    );
  }
  return { ...stash, dir };
}

/** 時計が戻ったり同じ時刻に続いたりしても、残っている退避所より必ず後にする。 */
function nextStart(): number {
  return Math.max(
    Date.now(),
    ...openStashes().map(({ startedAt }) => startedAt + 1)
  );
}

export function commitStash(stash: ReplacementHandle): void {
  renameSync(join(stash.dir, "commit.json"), join(stash.dir, "journal.json"));
  stash.phase = "committed";
}

export function isPending(
  stash: ReplacementHandle,
  name: string,
  step: Step
): boolean {
  return stash.pending.get(name)?.has(step) === true;
}

export function completeStep(
  stash: ReplacementHandle,
  name: string,
  step: Step
): void {
  stash.pending.get(name)?.delete(step);
  const mark = join(stash.dir, STEPS, name, step);
  if (!present(mark)) return;
  try {
    unlinkSync(mark);
  } catch {
    stash.done.push(join(name, step));
    writeJournal(stash.dir, stash);
  }
}

export function hasPendingSteps(stash: ReplacementHandle): boolean {
  return [...stash.pending.values()].some((steps) =>
    [...steps].some((step) => PHASE_OF_STEP[step] === stash.phase)
  );
}

/** 古い版の journal が持つ、行ごとの進み具合。 */
type OldProgress = { restored?: true; filesRestored?: true };

function stepsOfOldJournal(journal: Journal): PendingSteps {
  const content = { rows: journal.rows, kept: journal.kept ?? [] };
  const pending = plannedSteps(content, []);
  const keepOnly = (name: string, left: Step[]) =>
    pending.set(
      name,
      new Set([...(pending.get(name) ?? [])].filter((s) => left.includes(s)))
    );
  for (const row of content.rows as Array<ReplacedRow & OldProgress>)
    if (row.restored) keepOnly(row.name, ["catalog"]);
  for (const row of content.kept as Array<KeptRow & OldProgress>)
    if (row.filesRestored) keepOnly(row.name, ["lock", "cli"]);
  return pending;
}

/**
 * Finder の `.DS_Store` など、アプリが書かないものは読み飛ばす。記録した skill の分が
 * フォルダでなければ壊れているので、済んだとはみなさずに投げる。
 */
function readMarks(
  dir: string,
  { rows, kept, done }: Pick<ReplacementHandle, "rows" | "kept" | "done">
): PendingSteps {
  const root = join(dir, STEPS);
  if (!existsSync(root)) return new Map();
  const recorded = new Set([...rows, ...kept].map(({ name }) => name));
  const names = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() || recorded.has(entry.name))
    .map(({ name }) => name);
  return new Map(
    names.map((name) => [
      name,
      new Set(
        readdirSync(join(root, name))
          .filter(isStep)
          .filter((step) => !done.includes(join(name, step)))
      ),
    ])
  );
}

function openStash(dir: string): ReplacementHandle | null {
  const journal = readJournal(dir);
  if (!journal) return null;
  const { phase, rows, kept = [], startedAt, done = [] } = journal;
  if (startedAt !== undefined)
    return {
      ...{ dir, phase, rows, kept, startedAt, done },
      pending: readMarks(dir, { rows, kept, done }),
    };
  const pending = stepsOfOldJournal(journal);
  const adopted = { dir, phase, rows, kept, startedAt: 0, done, pending };
  // 引き継ぎを保存できなくても、この起動での復旧は続けられる。次の起動でまた引き継ぐ。
  warningOf(() => {
    writeMarks(dir, pending);
    writeJournal(dir, adopted);
  });
  return adopted;
}

function stashDirs(): string[] {
  const root = replaceRoot();
  if (!existsSync(root)) return [];
  return readdirSync(root)
    .filter((entry) => entry.startsWith(READY))
    .map((entry) => join(root, entry));
}

function openStashes(): ReplacementHandle[] {
  return stashDirs()
    .map(openStash)
    .filter((stash) => stash !== null);
}

export function isAwaitedByAnyStash(names: string[]): boolean {
  return openStashes().some((stash) =>
    names.some((name) => stash.pending.has(name))
  );
}

/** 古い退避所の取り消しをまだ保存できていない名前。 */
function namesToSupersede({ pending }: ReplacementHandle): string[] {
  return [...pending]
    .filter(([, steps]) => steps.has("supersede"))
    .map(([name]) => name);
}

/**
 * 片付いていない退避所を新しい順に渡す。古い分は、新しい分の処理で不要になりうる。
 * 取り消しを保存できなかった名前も、古い分には戻させない。
 */
export function resumeStashes(
  resume: (stash: ReplacementHandle) => string
): string[] {
  const root = replaceRoot();
  if (!existsSync(root)) return [];
  const abandoned = readdirSync(root)
    .filter((entry) => entry.startsWith(PREPARING))
    .map((entry) => warningOf(() => trashPath(join(root, entry))));
  const unreadable = stashDirs()
    .filter((dir) => !readJournal(dir))
    .map((dir) => `置き換えの記録を読めませんでした: ${dir}`);
  const superseded = new Set<string>();
  const resumed = openStashes()
    .sort((a, b) => b.startedAt - a.startedAt)
    .map(({ dir }) => {
      const current = openStash(dir);
      if (!current) return "";
      for (const name of superseded) current.pending.delete(name);
      const warning = resume(current);
      if (current.phase === "committed")
        for (const name of namesToSupersede(current)) superseded.add(name);
      return warning;
    });
  return [...abandoned, ...unreadable, ...resumed];
}

/** 成功した取り込みより前の退避所に、その名前をもう戻させない。 */
export function supersedeOlderStashes(
  { startedAt }: ReplacementHandle,
  name: string
): void {
  const older = openStashes().filter(
    (stash) => stash.startedAt < startedAt && stash.pending.has(name)
  );
  for (const stash of older) {
    renameSync(join(stash.dir, STEPS, name), join(stash.dir, SUPERSEDED, name));
    stash.pending.delete(name);
    if (!hasPendingSteps(stash)) warningOf(() => trashPath(stash.dir));
  }
}

function isJournalAgentLinks(value: unknown): boolean {
  return value === undefined || isAgentLinks(value);
}

function isJournalCustomEntry(value: unknown): boolean {
  if (value === undefined || typeof value === "string") return true;
  return typeof value === "object" && value !== null && !Array.isArray(value);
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

function isValidReplacedRow(row: unknown): row is ReplacedRow {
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

function readJournal(dir: string): Journal | null {
  try {
    const journal = JSON.parse(
      readFileSync(join(dir, "journal.json"), "utf8")
    ) as Journal;
    return journal.version === 1 &&
      (journal.phase === "prepared" || journal.phase === "committed") &&
      Array.isArray(journal.rows) &&
      journal.rows.every(isValidReplacedRow) &&
      (journal.kept ?? []).every(isValidKeptRow)
      ? journal
      : null;
  } catch {
    return null;
  }
}
