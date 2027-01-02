/**
 * Projection の書き込み経路。`bin/my-skills.py` の `apply_deck` 系の移植。
 *
 * ADR 0006 のとおり、projection から抜けることは 4 か所から抜けることを意味する。
 * Active ディレクトリ、Archive ディレクトリ、skills CLI の lock、そしてエージェントが
 * 実際に読む symlink ディレクトリ 2 種。1 か所でも取りこぼすと、
 *
 * - CLI lock を残す → 外部 CLI の update が Off にした skill を再インストールする
 * - symlink を残す → 実体が戻った瞬間にエージェントから見えてしまう
 *
 * `apply_deck` の手順の順序には意味がある。symlink を最初に全部外すのは、
 * 移動の途中経過をエージェントに見せないため。順序を変えないこと。
 */

import { randomUUID } from "node:crypto";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  rmdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { isDeepStrictEqual, stripVTControlCharacters } from "node:util";
import {
  activeDir,
  archiveDir,
  claudeSkillsDir,
  geminiSkillsDir,
  GLOBAL_INSTALL_AGENTS,
  globalLockFile,
  PRESET_LAST_NAME,
  SKILLS_CLI_PACKAGE,
  skillsAddBin,
  trashBin,
} from "./config";
import { resolveCatalogPath } from "./catalogPaths";
import { loadDeck } from "./decks";
import { errorMessage, ValueError, warningOf, withWarning } from "./errors";
import { copySkillTree } from "./skill-files";
import {
  type GlobalLockEntry,
  type Lock,
  difference,
  ignoredSkills,
  managedActiveSkills,
  sortNames,
  trackedSkills,
  visibleInstalledNames,
} from "./inventory";
import {
  backupActiveToLast,
  computePresetApplyPlan,
  computeSnapshotPlan,
  loadPreset,
  NO_PREVIOUS_STATE_MESSAGE,
  presetLastExists,
  type PresetPlan,
  snapshotProjection,
  validatePresetName,
  writePresetFile,
} from "./presets";
import { syncSkillMdName } from "./skillMd";

export { syncSkillMdName } from "./skillMd";

/** Python の `Path.exists()`。symlink を辿り、壊れた symlink では false。 */
function exists(path: string): boolean {
  return existsSync(path);
}

/** Python の `Path.is_symlink()`。リンク先の有無は問わない。 */
function isSymlink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * 削除は必ずゴミ箱経由。`rm -rf` にしないのは、Apply の誤爆が
 * ユーザーの skill を復元不能にするため。
 */
export function trashPath(path: string): void {
  if (!exists(path) && !isSymlink(path)) return;
  const result = Bun.spawnSync([trashBin(), path]);
  if (result.exitCode !== 0) {
    throw new Error(`trash failed (${result.exitCode}): ${path}`);
  }
}

const AGENT_SKILL_DIRS = {
  claude: claudeSkillsDir,
  gemini: geminiSkillsDir,
};

/** エージェントが実際に読むディレクトリ。どちらも ACTIVE_DIR への symlink を張る。 */
function agentSkillDirs(): string[] {
  return Object.values(AGENT_SKILL_DIRS).map((dir) => dir());
}

export type AgentName = keyof typeof AGENT_SKILL_DIRS;

/** ある名前のリンクが、エージェントごとに指していた先。リンクでなければ null。 */
export type AgentLinks = Record<AgentName, string | null>;

export const AGENT_NAMES = Object.keys(AGENT_SKILL_DIRS) as AgentName[];

export function isAgentLinks(value: unknown): value is AgentLinks {
  if (!value || typeof value !== "object") return false;
  const links = value as Record<string, unknown>;
  return AGENT_NAMES.every(
    (agent) => links[agent] === null || typeof links[agent] === "string"
  );
}

function linkTarget(path: string): string | null {
  return isSymlink(path) ? readlinkSync(path) : null;
}

export function readAgentLinks(name: string): AgentLinks {
  const targetIn = (agent: AgentName) =>
    linkTarget(join(AGENT_SKILL_DIRS[agent](), name));
  return { claude: targetIn("claude"), gemini: targetIn("gemini") };
}

/** `app-links` は、アプリが張る Active へのリンク以外を利用者のものとみなして残す。 */
export type LinkOverwrite = "anything" | "app-links";

/**
 * 控えたリンクへ戻す。控えたときに無かったリンクは外す。
 * 戻せないリンクがあっても残りを続け、戻せなかった分を警告文で返す。
 */
export function restoreAgentLinks(name: string, links: AgentLinks): string {
  return AGENT_NAMES.map(
    (agent) => restoreAgentLink(agent, name, links[agent], "anything").warning
  )
    .filter(Boolean)
    .join("\n");
}

/** `settled` は、戻し終えたか利用者に任せたので、もう試さなくてよいことを表す。 */
export function restoreAgentLink(
  agent: AgentName,
  name: string,
  target: string | null,
  overwrite: LinkOverwrite
): { settled: boolean; warning: string } {
  const link = join(AGENT_SKILL_DIRS[agent](), name);
  const failure = (reason: string) =>
    `エージェントのリンクを元に戻せませんでした（元のリンク先: ${target ?? "なし"}）: ${link}（${reason}）`;
  try {
    if (overwrite === "app-links" && belongsToUser(link, name)) {
      const expected = isSymlink(link) || target === null;
      return {
        settled: true,
        warning: expected ? "" : failure("リンクの場所に実体があります"),
      };
    }
    restoreLink(link, target);
    return { settled: true, warning: "" };
  } catch (error) {
    return { settled: false, warning: failure(errorMessage(error)) };
  }
}

function belongsToUser(link: string, name: string): boolean {
  return isSymlink(link) ? !pointsAtActive(link, name) : exists(link);
}

/** リンクの親や Active 自体が symlink でも、同じ場所を指すと分かるようにする。 */
function pointsAtActive(link: string, name: string): boolean {
  const target = readlinkSync(link);
  const real = (dir: string) => (exists(dir) ? realpathSync(dir) : dir);
  const places = [activeDir(), real(activeDir())].map((dir) =>
    resolve(dir, name)
  );
  return [dirname(link), real(dirname(link))].some((parent) =>
    places.includes(resolve(parent, target))
  );
}

function restoreLink(link: string, target: string | null): void {
  if (linkTarget(link) === target) return;
  if (isSymlink(link)) unlinkSync(link);
  if (target === null) return;
  trashPath(link);
  mkdirSync(dirname(link), { recursive: true });
  symlinkSync(target, link);
}

export function linkAgentSkillDirs(name: string): void {
  const target = join(activeDir(), name);
  if (!exists(target)) return;

  for (const agentDir of agentSkillDirs()) {
    mkdirSync(agentDir, { recursive: true });
    const link = join(agentDir, name);
    // 壊れた symlink は誰も張り直さないので、ここで落としてから張る。
    if (isSymlink(link) && !exists(link)) unlinkSync(link);
    if (exists(link) || isSymlink(link)) continue;
    symlinkSync(relative(agentDir, target), link);
  }
}

export function linkAgentSkillDirsMany(names: Iterable<string>): void {
  for (const name of sortNames(new Set(names))) linkAgentSkillDirs(name);
}

/** symlink だけを外す。実体のディレクトリは別の何かが置いたものなので触らない。 */
export function unlinkAgentSkillDirs(name: string): void {
  for (const agentDir of agentSkillDirs()) {
    const link = join(agentDir, name);
    if (isSymlink(link)) unlinkSync(link);
  }
}

function unlinkAgentSkillDirsMany(names: Iterable<string>): void {
  for (const name of sortNames(new Set(names))) unlinkAgentSkillDirs(name);
}

/**
 * 展開名で置いた実体とリンクを捨てる。別名登録を上流名で `skills remove` すると
 * CLI は上流名側しか外せないので、展開名の後始末はこちらで行う。
 */
export function discardDeployedSkill(name: string): void {
  unlinkAgentSkillDirs(name);
  for (const base of [activeDir(), archiveDir()]) {
    const path = join(base, name);
    if (exists(path) || isSymlink(path)) trashPath(path);
  }
}

/** 空白入りの上流名は CLI lock の key とフォルダ名が違う。どちらの名前でも引き当てる。 */
function cliLockKeyIn(key: string, names: Set<string>): boolean {
  return names.has(key) || names.has(cliInstallDirName(key));
}

/**
 * skills CLI の lock から名前を落とす。
 *
 * CLI は実体の有無を見ずに自分の lock を辿るので、ここに残った skill は
 * 数日後の `skills update` で戻ってくる。書き換えられなかったときは警告文を返し、
 * 呼び出し側は処理を続ける（projection 自体は既に正しいため）。
 */
/**
 * 同じフォルダを指す別の上流名の登録を CLI lock から外す。置き換え前の持ち主（`x-mcp-guide`）の
 * key が `X MCP guide` と並んで残ると、`skills update` が前の取得元で上書きする。戻り値は警告文。
 */
export function dropOtherCliLockKeys(
  deployName: string,
  upstreamName: string
): string {
  return editCliLock((entries) => {
    const stale = Object.keys(entries).filter(
      (key) => key !== upstreamName && cliInstallDirName(key) === deployName
    );
    for (const key of stale) delete entries[key];
    return stale.length > 0;
  });
}

export function deregisterFromCliLock(names: Set<string>): string {
  if (names.size === 0) return "";
  return editCliLock((entries) => {
    const dropped = Object.keys(entries).filter((key) =>
      cliLockKeyIn(key, names)
    );
    for (const name of dropped) delete entries[name];
    return dropped.length > 0;
  });
}

/**
 * CLI lock の `skills` を edit で書き換えて保存する。edit が false を返せば書かない。
 * 読めない・想定外の構造・書き込み失敗は警告文で返す（CLI lock は外部ツールの形式なので落とさない）。
 */
function editCliLock(
  edit: (entries: Record<string, unknown>) => boolean
): string {
  const lockPath = globalLockFile();
  if (!exists(lockPath)) return "";

  let data: unknown;
  try {
    data = JSON.parse(readFileSync(lockPath, "utf8"));
  } catch {
    return `CLI lock を更新できませんでした（読めない形式）: ${lockPath}`;
  }

  const skills = cliLockSkills(data);
  if (!skills)
    return `CLI lock を更新できませんでした（想定外の構造）: ${lockPath}`;
  if (!edit(skills)) return "";

  // tmp へ書いてから rename。途中で落ちても CLI lock が壊れた状態で残らない。
  const tmp = `${lockPath}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { flag: "wx" });
    renameSync(tmp, lockPath);
  } catch (error) {
    return `CLI lock を更新できませんでした（書き込み失敗: ${error instanceof Error ? error.message : String(error)}）: ${lockPath}`;
  }
  return "";
}

/** `{ skills: {...} }` の skills 部分。形が違えば null。 */
function cliLockSkills(data: unknown): Record<string, unknown> | null {
  const isRecord = (value: unknown): value is Record<string, unknown> =>
    Boolean(value) && typeof value === "object" && !Array.isArray(value);
  if (!isRecord(data) || !isRecord(data.skills)) return null;
  return data.skills;
}

/** 名前ごとに CLI lock のエントリを指定の値へ戻す。null はエントリ無し（消す）。 */
export function setCliLockEntries(
  entries: Record<string, GlobalLockEntry | null>
): string {
  if (Object.keys(entries).length === 0) return "";
  return editCliLock((current) => {
    const before = { ...current };
    for (const [name, entry] of Object.entries(entries)) {
      if (entry === null) delete current[name];
      else current[name] = entry;
    }
    return !isDeepStrictEqual(current, before);
  });
}

// ---- CLI lock エントリの預かり（archive 行き ⇄ 戻り）----

/** archive 直下のエントリ預かり所。skill 名のディレクトリだけが Projection 扱いなので見えない。 */
function cliLockStashFile(): string {
  return join(archiveDir(), ".cli-lock-stash.json");
}

function readCliLockStash(): Record<string, GlobalLockEntry> {
  const path = cliLockStashFile();
  if (!exists(path)) return {};
  try {
    const data = JSON.parse(readFileSync(path, "utf8"));
    if (!data || typeof data !== "object" || Array.isArray(data)) return {};
    return data as Record<string, GlobalLockEntry>;
  } catch {
    return {};
  }
}

function writeCliLockStash(stash: Record<string, GlobalLockEntry>): void {
  const path = cliLockStashFile();
  if (Object.keys(stash).length === 0) {
    if (exists(path)) unlinkSync(path);
    return;
  }
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(stash, null, 2)}\n`);
  renameSync(tmp, path);
}

/**
 * extra で archive へ送る前に CLI lock のエントリを預かる。active へ戻るとき
 * `installedAt` や `skillFolderHash` までそのまま戻せるように。
 */
// fallow-ignore-next-line complexity
function stashCliLockEntries(names: Set<string>): void {
  const lockPath = globalLockFile();
  if (names.size === 0 || !exists(lockPath)) return;
  let skills: unknown;
  try {
    skills = (
      JSON.parse(readFileSync(lockPath, "utf8")) as { skills?: unknown }
    )?.skills;
  } catch {
    return;
  }
  if (!skills || typeof skills !== "object" || Array.isArray(skills)) return;
  const entries = skills as Record<string, GlobalLockEntry>;
  const stash = readCliLockStash();
  let moved = 0;
  for (const [key, entry] of Object.entries(entries)) {
    if (cliLockKeyIn(key, names)) {
      stash[key] = entry;
      moved += 1;
    }
  }
  if (moved > 0) writeCliLockStash(stash);
}

/** names の預かり分を取り出して返す。stash からは外す（戻らない remove にも使える）。 */
function popCliLockStash(names: Set<string>): Record<string, GlobalLockEntry> {
  const stash = readCliLockStash();
  const popped: Record<string, GlobalLockEntry> = {};
  let dirty = false;
  for (const [key, entry] of Object.entries(stash)) {
    if (cliLockKeyIn(key, names)) {
      popped[key] = entry;
      delete stash[key];
      dirty = true;
    }
  }
  if (dirty) writeCliLockStash(stash);
  return popped;
}

/** 預かったエントリを CLI lock へ書き戻す。deregisterFromCliLock の逆。 */
function restoreCliLockEntries(
  entries: Record<string, GlobalLockEntry>
): string {
  if (Object.keys(entries).length === 0) return "";
  return editCliLock((current) => {
    for (const [name, entry] of Object.entries(entries)) {
      // 既にエントリがあればその方が新しい（別経路で入り直した）。預かり分は上書きしない。
      if (!(name in current)) current[name] = entry;
    }
    return true;
  });
}

/** 外部 skill の install コマンド。source ごとに 1 コマンドへまとめる。 */
export function installCommands(missing: Set<string>, lock: Lock): string[][] {
  const external = lock.external ?? {};
  const bySource = new Map<string, string[]>();

  for (const name of sortNames(missing)) {
    const meta = external[name];
    const source = meta?.source;
    if (!source) continue;
    const installName = meta?.installSkill ?? name;
    const names = bySource.get(source);
    if (names) names.push(installName);
    else bySource.set(source, [installName]);
  }

  return sortNames(bySource.keys()).map((source) => {
    const cmd = [skillsAddBin(), SKILLS_CLI_PACKAGE, "add", source];
    const skills = sortNames(new Set(bySource.get(source) ?? []));
    for (const name of skills) cmd.push("--skill", name);
    cmd.push("-g");
    for (const agent of GLOBAL_INSTALL_AGENTS) cmd.push("-a", agent);
    cmd.push("-y");
    return cmd;
  });
}

export class ProjectionInstallError extends Error {}

/** エラーメッセージに残す CLI 出力の長さ。UI に出すので全文は載せない。 */
const CLI_OUTPUT_TAIL_CHARS = 500;

type SkillsCliAttempt = { cmd: string[]; exitCode: number; output: string };

let epipeIgnored = false;
let progressStream: NodeJS.WriteStream = process.stdout;

export function sendInstallProgressTo(stream: NodeJS.WriteStream): void {
  progressStream = stream;
}

/**
 * 端末の pipe が閉じていると write は EPIPE を非同期の 'error' で返す。リスナーが
 * 無いと uncaught になり、server ごと落ちて CLI の失敗も UI へ届かない。
 * 書き戻しは表示の再現にすぎないので、EPIPE だけは捨てる。
 */
function ignoreTerminalEpipe(): void {
  if (epipeIgnored) return;
  epipeIgnored = true;
  for (const stream of [process.stdout, process.stderr]) {
    stream.on("error", (error: NodeJS.ErrnoException) => {
      if (error.code !== "EPIPE") throw error;
    });
  }
}

function replayToTerminal(stream: NodeJS.WriteStream, data: Uint8Array): void {
  ignoreTerminalEpipe();
  try {
    stream.write(data);
  } catch {
    // 同期で投げられても、書き戻しの失敗で install の結果は変えない。
  }
}

/**
 * stdout / stderr は pipe で捕まえ、終わってから端末へ流し直す。
 * inherit のままだと失敗理由が server の端末にしか残らず、UI へ渡せない。
 */
function spawnSkillsCli(cmd: string[]): SkillsCliAttempt {
  const result = Bun.spawnSync(cmd, {
    env: process.env,
    stdout: "pipe",
    stderr: "pipe",
  });
  replayToTerminal(progressStream, result.stdout);
  replayToTerminal(process.stderr, result.stderr);
  const output = stripVTControlCharacters(
    `${result.stdout.toString()}\n${result.stderr.toString()}`
  ).trim();
  return { cmd, exitCode: result.exitCode, output };
}

function describeAttempt(attempt: SkillsCliAttempt): string {
  const head = `skills CLI failed (${attempt.exitCode}): ${attempt.cmd.join(" ")}`;
  const tail = attempt.output.slice(-CLI_OUTPUT_TAIL_CHARS);
  return tail ? `${head}\n${tail}` : head;
}

export function runSkillsCli(cmd: string[]): void {
  const first = spawnSkillsCli(cmd);
  if (first.exitCode === 0) return;

  // bunx が無い環境向けの逃げ道。Python 側と同じ条件でだけ npx に落とす。
  if (cmd[0] === "bunx" && Bun.which("npx")) {
    const fallback = ["npx", ...cmd.slice(1)];
    console.error(`+ ${fallback.join(" ")}  # bunx failed, retrying with npx`);
    const retry = spawnSkillsCli(fallback);
    if (retry.exitCode === 0) return;
    throw new ProjectionInstallError(
      `${describeAttempt(retry)}\n\nearlier attempt:\n${describeAttempt(first)}`
    );
  }
  throw new ProjectionInstallError(describeAttempt(first));
}

export function installCustomFromRepo(names: Set<string>, lock: Lock): void {
  const custom = lock.custom?.skills ?? {};
  mkdirSync(activeDir(), { recursive: true });
  mkdirSync(claudeSkillsDir(), { recursive: true });
  mkdirSync(geminiSkillsDir(), { recursive: true });

  for (const name of sortNames(names)) {
    // lock の値が文字列のこともある。移行前も dict 以外は repoPath なしとして飛ばす。
    const meta = custom[name];
    const repoPath = typeof meta === "string" ? null : meta?.repoPath;
    if (!repoPath) continue;

    const src = resolveCatalogPath(repoPath);
    const dst = join(activeDir(), name);
    if (!exists(src))
      throw new ProjectionInstallError(`custom skill source not found: ${src}`);
    try {
      if (!exists(dst)) copySkillTree(src, dst);
    } catch (error) {
      throw new ProjectionInstallError(
        error instanceof Error ? error.message : String(error)
      );
    }

    linkAgentSkillDirs(name);
  }
}

/**
 * ディレクトリを移す。`shutil.move` と同じく、跨ぐファイルシステムでは
 * コピーしてから元を捨てる。
 */
export function movePath(src: string, dst: string): void {
  try {
    renameSync(src, dst);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
    cpSync(src, dst, { recursive: true, verbatimSymlinks: true });
    trashPath(src);
  }
}

/** skills CLI が install 先に使うフォルダ名。skills@1.7.6 の `sanitizeName` と同じ規則。 */
export function cliInstallDirName(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9._]+/g, "-")
      .replace(/^[.-]+|[.-]+$/g, "")
      .slice(0, 255) || "unnamed-skill"
  );
}

export function isAliasedExternal(
  name: string,
  meta: { installSkill?: string } | undefined
): meta is { installSkill: string } {
  return Boolean(meta?.installSkill && meta.installSkill !== name);
}

/**
 * skills CLI は上流名から作ったフォルダへ書く。先にそのフォルダを退避し、
 * 新規 install を展開名へ移してから、元のフォルダと上流名のリンクを戻す。
 * 戻り値は、リンクを戻せなかったときの警告文。
 */
function withStashedUpstream(installSkill: string, fn: () => void): string {
  const links = readAgentLinks(installSkill);
  try {
    withStashedUpstreamDir(installSkill, fn);
  } catch (error) {
    throw withWarning(error, restoreAgentLinks(installSkill, links));
  }
  const warning = restoreAgentLinks(installSkill, links);
  if (warning) console.warn(warning);
  return warning;
}

function withStashedUpstreamDir(installSkill: string, fn: () => void): void {
  const srcDir = join(activeDir(), installSkill);
  if (!exists(srcDir) && !isSymlink(srcDir)) {
    try {
      fn();
    } catch (error) {
      throw withWarning(
        error,
        warningOf(() => trashPath(srcDir))
      );
    }
    return;
  }

  const stashRoot = mkdtempSync(join(tmpdir(), "skill-loom-stash-"));
  const stashDir = join(stashRoot, installSkill);
  movePath(srcDir, stashDir);
  const putBack = () => {
    trashPath(srcDir);
    movePath(stashDir, srcDir);
    rmdirSync(stashRoot);
  };
  try {
    unlinkAgentSkillDirs(installSkill);
    fn();
  } catch (error) {
    throw withWarning(error, warningOf(putBack));
  }
  putBack();
}

function placeAliasedSkill(deployName: string, installSkill: string): void {
  const srcDir = join(activeDir(), installSkill);
  const dstDir = join(activeDir(), deployName);
  if (!exists(srcDir) && !isSymlink(srcDir)) return;
  if (exists(dstDir) || isSymlink(dstDir)) trashPath(dstDir);
  unlinkAgentSkillDirs(installSkill);
  movePath(srcDir, dstDir);
  syncSkillMdName(join(dstDir, "SKILL.md"), deployName);
  linkAgentSkillDirs(deployName);
}

/**
 * 展開名で入れている外部 skill を入れ直す。展開名でなければ何もせず null。
 * 戻り値は、入れ直せたが上流名のリンクを戻せなかったときの警告文。
 *
 * CLI lock には上流名で載っているので `skills update <展開名>` は空振りする。
 * install と同じく上流名で add し、展開名へ移し替える。
 */
export function reinstallAliasedExternal(
  name: string,
  lock: Lock,
  run: (cmd: string[]) => void = runSkillsCli
): string | null {
  const meta = lock.external?.[name];
  if (!isAliasedExternal(name, meta)) return null;
  const installedAs = cliInstallDirName(meta.installSkill);
  // add が 0 終了でも CLI のフォルダが無ければ入れ替えられていない。成功扱いにしない。
  const requirePlaced = (cmd: string[]) => {
    const placed = join(activeDir(), installedAs);
    if (!exists(placed) && !isSymlink(placed))
      throw new ProjectionInstallError(
        `skills CLI did not install ${meta.installSkill}: ${cmd.join(" ")}`
      );
  };
  const warnings: string[] = [];
  for (const cmd of installCommands(new Set([name]), lock)) {
    console.error(`+ ${cmd.join(" ")}`);
    // `X MCP guide` のように CLI のフォルダ名が展開名そのものなら、移し替えは要らない。
    if (installedAs === name) {
      run(cmd);
      requirePlaced(cmd);
      linkAgentSkillDirs(name);
      continue;
    }
    warnings.push(
      withStashedUpstream(installedAs, () => {
        run(cmd);
        requirePlaced(cmd);
        placeAliasedSkill(name, installedAs);
      })
    );
  }
  return warnings.filter(Boolean).join("\n");
}

/**
 * projection を書き換える。CLI lock を更新できなかったときだけ警告文を返す。
 *
 * 手順の順序は Python 実装のまま。特に「symlink を先に全部外す」を後ろへ動かすと、
 * 移動の途中経過がエージェントから見えてしまう。
 */
export function applyDeck(
  extra: Set<string>,
  restore: Set<string>,
  install: Set<string>,
  lock: Lock,
  remove: Set<string> = new Set()
): string {
  mkdirSync(activeDir(), { recursive: true });
  mkdirSync(archiveDir(), { recursive: true });

  const deregistered = new Set([...remove, ...extra]);
  unlinkAgentSkillDirsMany(deregistered);

  for (const name of sortNames(remove)) {
    for (const base of [activeDir(), archiveDir()]) {
      const path = join(base, name);
      if (exists(path) || isSymlink(path)) trashPath(path);
    }
  }

  for (const name of sortNames(restore)) {
    const src = join(archiveDir(), name);
    const dst = join(activeDir(), name);
    if (exists(src) && !exists(dst)) {
      movePath(src, dst);
      linkAgentSkillDirs(name);
    }
  }

  const external = new Set(Object.keys(lock.external ?? {}));
  installCustomFromRepo(
    new Set([...install].filter((name) => !external.has(name))),
    lock
  );

  const externalInstall = new Set(
    [...install].filter((name) => external.has(name))
  );
  const lockExt = lock.external ?? {};
  const aliased = sortNames(externalInstall).filter((name) =>
    isAliasedExternal(name, lockExt[name])
  );
  const standard = new Set(
    [...externalInstall].filter((name) => !aliased.includes(name))
  );

  for (const cmd of installCommands(standard, lock)) {
    progressStream.write(`+ ${cmd.join(" ")}\n`);
    runSkillsCli(cmd);
  }

  for (const name of aliased) reinstallAliasedExternal(name, lock);

  linkAgentSkillDirsMany(
    [...externalInstall].filter((name) => exists(join(activeDir(), name)))
  );

  moveActiveToArchive(extra);

  // archive 直行の skill は上の install で symlink を張られている。張り直しではなく外す。
  unlinkAgentSkillDirsMany([...extra].filter((name) => install.has(name)));

  // archive 行きのエントリは預かってから CLI lock を落とす。戻るときは預かった分を書き戻す。
  stashCliLockEntries(extra);
  const unstashed = popCliLockStash(restore);
  popCliLockStash(remove);
  return [deregisterFromCliLock(deregistered), restoreCliLockEntries(unstashed)]
    .filter((warning) => warning)
    .join("\n");
}

/** active の実体を archive へ移す。archive 側に既にあれば active 側を捨てる。 */
function moveActiveToArchive(names: Set<string>): void {
  for (const name of sortNames(names)) {
    const src = join(activeDir(), name);
    const dst = join(archiveDir(), name);
    if (!exists(src)) continue;
    if (exists(dst)) {
      trashPath(src);
      continue;
    }
    movePath(src, dst);
  }
}

/** install したばかりの skill を、リンクを外して archive へ送る。 */
export function moveInstalledToArchive(name: string): void {
  unlinkAgentSkillDirs(name);
  moveActiveToArchive(new Set([name]));
}

/** archive へ送った skill の CLI lock のエントリを、預かってから落とす。戻り値は警告文。 */
export function setAsideCliRegistration(name: string): string {
  stashCliLockEntries(new Set([name]));
  return deregisterFromCliLock(new Set([name]));
}

/**
 * preset の計画を projection に流し込む。
 *
 * install を tracked で絞るのは、lock に無い skill を preset の名前だけで
 * インストールしようとしないため（取得元が分からない）。
 */
function applyPresetPlan(plan: PresetPlan, lock: Lock): string {
  const tracked = trackedSkills(lock);
  const install = new Set(
    [...plan.install].filter((name) => tracked.has(name))
  );
  return applyDeck(plan.extra, plan.restore, install, lock, plan.remove);
}

export type ProjectionIntent = {
  target: ReadonlySet<string>;
  touchArchive?: boolean;
};

export type ProjectionPlan = PresetPlan;

export type ProjectionWarning = {
  kind: "cli-lock-update";
  detail: string;
};

export type ProjectionInstallFailure = {
  kind: "install";
  detail: string;
};

export type ProjectionOutcome = {
  applied: boolean;
  plan: ProjectionPlan;
  changed: ReadonlySet<string>;
  unresolved: ReadonlySet<string>;
  warning: ProjectionWarning | null;
  installFailure: ProjectionInstallFailure | null;
};

/** Projection の意図を preview と apply が共有する plan に変換する。 */
export function planProjection(
  intent: ProjectionIntent,
  lock: Lock
): ProjectionPlan {
  return computePresetApplyPlan(
    new Set(intent.target),
    lock,
    intent.touchArchive ?? true
  );
}

/** 既存の Projection writer を通して plan を適用し、事実を outcome で返す。 */
export function applyProjectionPlan(
  plan: ProjectionPlan,
  lock: Lock
): ProjectionOutcome {
  const changed = new Set([
    ...plan.remove,
    ...plan.restore,
    ...plan.install,
    ...plan.extra,
  ]);
  if (plan.unresolved.size > 0) {
    return {
      applied: false,
      plan,
      changed: new Set(),
      unresolved: new Set(plan.unresolved),
      warning: null,
      installFailure: null,
    };
  }

  try {
    const warning = applyPresetPlan(plan, lock);
    return {
      applied: true,
      plan,
      changed,
      unresolved: new Set(),
      warning: warning ? { kind: "cli-lock-update", detail: warning } : null,
      installFailure: null,
    };
  } catch (error) {
    if (!(error instanceof ProjectionInstallError)) throw error;
    return {
      applied: false,
      plan,
      changed: new Set(),
      unresolved: new Set(),
      warning: null,
      installFailure: { kind: "install", detail: error.message },
    };
  }
}

/**
 * 任意の skill 集合を「これが active のすべて」という状態にする。
 *
 * `skipUnresolved` は Restore 専用の逃げ道。通常の apply では 1 つでも解決できない
 * skill があれば書き込む前に投げる。
 */
export function applyPresetTarget(
  target: Set<string>,
  lock: Lock,
  options: {
    backup?: boolean;
    touchArchive?: boolean;
    skipUnresolved?: boolean;
  } = {}
): PresetPlan {
  const {
    backup = true,
    touchArchive = true,
    skipUnresolved = false,
  } = options;
  const plan = computePresetApplyPlan(target, lock, touchArchive);
  if (plan.unresolved.size > 0 && !skipUnresolved) {
    throw new ValueError(
      `Unresolved: ${sortNames(plan.unresolved).join(", ")}`
    );
  }
  if (backup) backupActiveToLast(lock);
  applyPresetPlan(plan, lock);
  return plan;
}

export function applyNamedPreset(
  name: string,
  lock: Lock,
  backup = true
): PresetPlan {
  validatePresetName(name);
  const preset = loadPreset(name);
  const skills = preset.skills ?? [];
  if (skills.length === 0)
    throw new ValueError("Cannot apply preset: no skills in preset");
  return applyPresetTarget(new Set(skills), lock, { backup });
}

/**
 * 直前の active に戻す。戻したあとの `_last` には「戻す前の状態」を入れ直すので、
 * Restore をもう一度押すと元に戻る（トグルとして使える）。
 */
export function restorePreviousPreset(lock: Lock): PresetPlan {
  if (!presetLastExists()) throw new ValueError(NO_PREVIOUS_STATE_MESSAGE);
  const last = loadPreset(PRESET_LAST_NAME);
  const plan = computeSnapshotPlan(
    new Set(last.skills ?? []),
    new Set(last.archive ?? []),
    lock
  );
  // 適用が通ったら、戻す前の状態が次の `_last`（もう一度押すと元に戻る）。
  const current = snapshotProjection(lock);
  applyPresetPlan(plan, lock);
  writePresetFile(current);
  return plan;
}

/** 管理下の active だけを Off にする。未追跡と archive は触らない。 */
export function bulkOffActive(lock: Lock, backup = true): Set<string> {
  const active = managedActiveSkills(lock);
  if (active.size === 0)
    throw new ValueError("No managed active skills to turn off");
  if (backup) backupActiveToLast(lock);
  applyDeck(new Set(), new Set(), new Set(), lock, active);
  return active;
}

export type ProjectDeckInstallResult = {
  unresolved: Set<string>;
  restore: Set<string>;
  install: Set<string>;
  alreadyActive: Set<string>;
};

export type ProjectDeckApplyMode = "apply" | "merge";

export type ProjectDeckApplyPlan = {
  target: Set<string>;
  unresolved: Set<string>;
  extra: Set<string>;
  restore: Set<string>;
  install: Set<string>;
};

/** Project Deck の apply / merge を、書き込み前に確認できる計画へ変換する。 */
export function planProjectDeckSelection(
  deckName: string,
  selected: Set<string>,
  mode: ProjectDeckApplyMode,
  lock: Lock
): ProjectDeckApplyPlan {
  loadDeck(deckName, new Set(), true);
  const active = visibleInstalledNames(lock, activeDir());
  const archived = visibleInstalledNames(lock, archiveDir());
  const target =
    mode === "merge"
      ? new Set([...active, ...selected])
      : new Set([...loadDeck("core")[1], ...selected]);
  const managed = trackedSkills(lock);
  // fallow-ignore-next-line code-duplication
  const unmanaged = ignoredSkills();
  // vendor skill は管理対象だがこの経路では install できない。ディスクに無いまま
  // install 行きにすると installCustomFromRepo が素通りして、無いのに適用成功になる。
  const vendor = new Set(Object.keys(lock.vendor ?? {}));
  const unresolved = new Set(
    [...target].filter(
      (name) =>
        (!managed.has(name) || vendor.has(name)) &&
        !unmanaged.has(name) &&
        !active.has(name) &&
        !archived.has(name)
    )
  );
  const extra = new Set([...active].filter((name) => !target.has(name)));
  // fallow-ignore-next-line code-duplication
  const restore = new Set(
    [...target].filter((name) => archived.has(name) && !active.has(name))
  );
  const install = new Set(
    [...target].filter(
      (name) =>
        !active.has(name) &&
        !archived.has(name) &&
        !unmanaged.has(name) &&
        managed.has(name) &&
        !vendor.has(name)
    )
  );
  return { target, unresolved, extra, restore, install };
}

/** Web UI と管理 CLI で共有する Project Deck の apply / merge semantics。 */
export function applyProjectDeckPlan(
  plan: ProjectDeckApplyPlan,
  lock: Lock
): ProjectDeckApplyPlan {
  if (plan.unresolved.size === 0)
    applyDeck(plan.extra, plan.restore, plan.install, lock);
  return plan;
}

export function applyProjectDeckSelection(
  deckName: string,
  selected: Set<string>,
  mode: ProjectDeckApplyMode,
  lock: Lock
): ProjectDeckApplyPlan {
  return applyProjectDeckPlan(
    planProjectDeckSelection(deckName, selected, mode, lock),
    lock
  );
}

/**
 * project deck の skill を active へ揃える（CLI の `install-deck`）。
 *
 * 取得元の分からない skill が 1 つでもあれば何も動かさない。半端に入れると、
 * どこまで入ったのかを利用者が追えなくなる。
 *
 * UI の Apply と違って off にはしない（`extra` は常に空）。deck に無い skill を
 * CLI から黙って落とすと、他の deck の作業中に足元が消える。
 */
export function installProjectDeck(
  deckName: string,
  lock: Lock
): ProjectDeckInstallResult {
  const [, skills] = loadDeck(deckName, new Set(), true);
  const target = new Set(skills);
  const active = visibleInstalledNames(lock, activeDir());
  const archived = visibleInstalledNames(lock, archiveDir());
  const managed = trackedSkills(lock);
  // fallow-ignore-next-line code-duplication
  const alreadyActive = new Set([...target].filter((name) => active.has(name)));
  const vendor = new Set(Object.keys(lock.vendor ?? {}));

  const unresolved = new Set(
    [...target].filter(
      (name) =>
        (!managed.has(name) || vendor.has(name)) &&
        !active.has(name) &&
        !archived.has(name)
    )
  );
  if (unresolved.size > 0) {
    return {
      unresolved,
      restore: new Set(),
      install: new Set(),
      alreadyActive,
    };
  }

  // fallow-ignore-next-line code-duplication
  const restore = new Set(
    [...target].filter((name) => archived.has(name) && !active.has(name))
  );
  const install = new Set(
    [...target].filter(
      (name) =>
        !active.has(name) &&
        !archived.has(name) &&
        managed.has(name) &&
        !vendor.has(name)
    )
  );
  applyDeck(new Set(), restore, install, lock);
  return { unresolved: new Set(), restore, install, alreadyActive };
}

// ---- restore all（CLI の `all` と Web UI で共有）----

export type RestoreAllPlan = {
  extra: Set<string>;
  restore: Set<string>;
  install: Set<string>;
};

/**
 * `all` の計画。target は tracked 全件、extra は archive 行き（off にはしない）。
 * target は ignore を差し引いた集合なので、unresolved も未管理の取りこぼしも起き得ない。
 */
export function planRestoreAll(lock: Lock): RestoreAllPlan {
  const target = trackedSkills(lock);
  const active = visibleInstalledNames(lock, activeDir());
  const archived = visibleInstalledNames(lock, archiveDir());
  const vendor = new Set(Object.keys(lock.vendor ?? {}));
  return {
    extra: difference(active, target),
    restore: difference(
      new Set([...target].filter((name) => archived.has(name))),
      active
    ),
    install: difference(target, active, archived, vendor),
  };
}

/**
 * restore all の適用。CLI の `all --apply` と Web UI の /api/all が同じ順序
 * （`_last` へ退避 → projection）を通るように、ここへ寄せる。
 */
export function applyRestoreAllPlan(
  plan: RestoreAllPlan,
  lock: Lock,
  backup = true
): void {
  if (backup) backupActiveToLast(lock);
  applyDeck(plan.extra, plan.restore, plan.install, lock);
}
