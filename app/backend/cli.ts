#!/usr/bin/env bun
/**
 * CLI の入口。`./skill-loom` の全サブコマンドを処理する（#75 で Python 版から一本化）。
 *
 * 出力は移行前の `bin/my-skills.py` の `cmd_*` と 1 文字も変えない。移行後に追加した
 * サブコマンドも同じ規約に倣い、CLI への出力は英語で統一する。
 *
 * preset は Web UI と同じ `domain/presets.ts` と `domain/projection.ts` を呼ぶ。
 * CLI と UI で業務ルールを二重に持たないこと（ADR 0007）。
 */

import { readSync } from "node:fs";
import type { Project, ProjectStatus } from "../shared/project-types";
import {
  type CliCommandName,
  type GroupName,
  COMMAND_CHOICES,
  commandUsage,
  isCliCommand,
  isSubcommand,
  requestedHelp,
  subcommandUsage,
  USAGE,
} from "./cliCommands";
import {
  listProjects,
  importProjectSkill,
  previewProjectSkill,
  projectSkillAction,
  projectStatus,
  registerProject,
  syncProject,
  unregisterProject,
} from "./domain/projects";
import {
  deckPath,
  listProjectDecks,
  loadDeck,
  saveProjectDeckSelection,
  UnknownDeckError,
} from "./domain/decks";
import {
  activeDir,
  archiveDir,
  lockFile,
  PRESET_LAST_NAME,
} from "./domain/config";
import { collectCustomUpdatable, updateCustomFromRepo } from "./domain/custom";
import { draftRows, draftSourcesFor, promoteDrafts } from "./domain/drafts";
import {
  difference,
  ignoredSkills,
  type Lock,
  loadLock,
  type Selection,
  sortNames,
  trackedSkills,
  visibleInstalledNames,
} from "./domain/inventory";
import {
  activeExternalSkillNames,
  collectExternalUpdateStatus,
  externalSourceSummary,
  isArgvSafeSkillName,
  runExternalSkillUpdate,
} from "./domain/external";
import {
  type ExternalBulkUpdateSession,
  planExternalBulkUpdate,
} from "./domain/external-bulk-update";
import {
  applyExternalUpdatePlan,
  type BulkUpdateIo,
  EXTERNAL_UPDATE_ALL_USAGE,
  parseExternalUpdateAllArgs,
  reportExternalUpdatePlan,
} from "./externalBulkUpdateCli";
import {
  backupActiveToLast,
  computePresetApplyPlan,
  computeSnapshotPlan,
  formatPresetApplyPreview,
  deletePreset,
  hasPreviousPreset,
  listUserPresets,
  loadPreset,
  previewNamedPreset,
  savePresetFromActive,
} from "./domain/presets";
import {
  applyDeck,
  applyProjectDeckPlan,
  applyNamedPreset,
  applyRestoreAllPlan,
  installCustomFromRepo,
  installProjectDeck,
  linkAgentSkillDirsMany,
  planProjectDeckSelection,
  planRestoreAll,
  restorePreviousPreset,
  sendInstallProgressTo,
} from "./domain/projection";
import { trackExternalDeployments } from "./domain/external-deployments";
import { inspectAndReport } from "./inspectDeployments";
import { exportPlugin, UnresolvedPluginSkillsError } from "./domain/plugin";
import { applyNodeSync } from "./connectClient";
import type { NodeKind } from "../shared/remote-types";
import { computeTristateApplyDelta, TRISTATE_VALUES } from "./domain/tristate";
import {
  externalSkillCandidates,
  normalizeGithubSource,
} from "./infrastructure/github";
import { commitRepoChanges } from "./infrastructure/git";

/** Python の `f"{value:<width}"`。 */
function padRight(value: string, width: number): string {
  return value.length >= width
    ? value
    : value + " ".repeat(width - value.length);
}

/** Python の `f"{value:>width}"`（数値の既定は右寄せ）。 */
function padLeft(value: string, width: number): string {
  return value.length >= width
    ? value
    : " ".repeat(width - value.length) + value;
}

// ---- --json ----

/**
 * `--json` で stdout を機械可読にする opt-in。既定のテキスト出力は一切変えない。
 * list 系は 1 件 1 行の JSON Lines、それ以外は 1 コマンド 1 オブジェクトを出す。
 */
const jsonMode = Bun.argv.slice(2).includes("--json");
if (jsonMode) sendInstallProgressTo(process.stderr);

function emitJson(value: unknown): void {
  console.log(JSON.stringify(value));
}

/** `--json` 時のエラーも stderr の 1 行 JSON。`hint` は次に打つべきコマンドを名指しする。 */
function emitJsonError(
  error: string,
  hint: string,
  extra?: Record<string, unknown>
): void {
  console.error(JSON.stringify({ error, ...extra, hint }));
}

/**
 * エラー終了の共通部。`--json` では `{error, hint}` を stderr に出し、
 * text では `textLines`（省略時は `hint` そのもの）を出して 2 を返す。
 */
function cliError(error: string, hint: string, ...textLines: string[]): number {
  if (jsonMode) {
    emitJsonError(error, hint);
  } else {
    for (const line of textLines.length > 0 ? textLines : [hint])
      console.error(line);
  }
  return 2;
}

/** catch 節用。text では例外本文、JSON では本文を `error` にして `hint` を次の一手にする。 */
function failFromError(error: unknown, hint: string): number {
  if (isMissingCatalog(error)) return failMissingCatalog();
  const message = errorText(error);
  return cliError(message, hint, message);
}

function isMissingCatalog(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const { code, path } = error as NodeJS.ErrnoException;
  return code === "ENOENT" && path === lockFile();
}

function failMissingCatalog(): number {
  const error = `No Catalog found: ${lockFile()} does not exist`;
  const hint =
    "Select a Catalog with --catalog-dir PATH or MY_SKILLS_CATALOG_DIR, or copy examples/catalog to start one";
  return cliError(error, hint, error, hint);
}

const HINT_UNRESOLVED =
  "register the skill first (skills-add or draft promote), or check spelling via status --json";
const HINT_DECK_PRESET =
  "list available decks via list --json / presets via preset list --json";

/** preset apply / restore の plan を `--json` 用の同一 shape にする。 */
function presetPlanJson(
  target: string[],
  plan: {
    extra: Set<string>;
    restore: Set<string>;
    install: Set<string>;
    unresolved: Set<string>;
    remove: Set<string>;
  },
  applied: boolean
): Record<string, unknown> {
  return {
    target,
    archive: sortNames(plan.extra),
    restore: sortNames(plan.restore),
    install: sortNames(plan.install),
    unresolved: sortNames(plan.unresolved),
    remove: sortNames(plan.remove),
    applied,
  };
}

/** git commit note の連結用プレフィクス " / " を剥がす。空なら null。 */
function commitNoteText(note: string): string | null {
  return note ? note.replace(/^ \/ /, "") : null;
}

// fallow-ignore-next-line complexity
function cmdList(): number {
  const decks = listProjectDecks();
  if (decks.length === 0) {
    if (!jsonMode) console.log("No project decks.");
    return 0;
  }
  if (jsonMode) {
    for (const name of decks) {
      const [deck, skills] = loadDeck(name, new Set(), true);
      emitJson(
        deck.description
          ? { name, skills: skills.length, description: deck.description }
          : { name, skills: skills.length }
      );
    }
    return 0;
  }
  console.log("Project decks:");
  for (const name of decks) {
    const [deck, skills] = loadDeck(name, new Set(), true);
    console.log(
      `${padRight(name, 24)} ${padLeft(String(skills.length), 3)}  ${deck.description ?? ""}`
    );
  }
  return 0;
}

function cmdStatus(): number {
  const lock = loadLock();
  const known = trackedSkills(lock);
  const unmanaged = ignoredSkills();
  const active = visibleInstalledNames(lock, activeDir());
  const archived = visibleInstalledNames(lock, archiveDir());
  const untracked = difference(active, known, unmanaged);

  if (jsonMode) {
    emitJson({
      tracked: known.size,
      ignored: unmanaged.size,
      active: active.size,
      archive: archived.size,
      untracked: sortNames(untracked),
    });
    return 0;
  }

  console.log(`tracked:  ${known.size}`);
  console.log(`ignored:  ${unmanaged.size}`);
  console.log(`active:   ${active.size}`);
  console.log(`archive:  ${archived.size}`);
  console.log("");

  if (untracked.size > 0) {
    console.log("untracked active skills:");
    for (const name of sortNames(untracked)) console.log(`  ${name}`);
  } else {
    console.log("All active skills are tracked.");
  }
  return 0;
}

// fallow-ignore-next-line complexity
function cmdExternalList(): number {
  const sources = externalSourceSummary(loadLock());
  if (sources.length === 0) {
    if (!jsonMode) console.log("No external sources.");
    return 0;
  }
  if (jsonMode) {
    for (const source of sources)
      emitJson({ source: source.source, skills: source.skills });
    return 0;
  }
  console.log("External sources:");
  for (const source of sources) {
    console.log(
      `${padRight(source.source, 32)} ${padLeft(String(source.skills.length), 3)}  ${source.skills.join(", ")}`
    );
  }
  return 0;
}

// fallow-ignore-next-line complexity
async function cmdExternalCheck(): Promise<number> {
  const lock = loadLock();
  const [statuses, errors] = await collectExternalUpdateStatus(lock);
  if (jsonMode) {
    for (const source of externalSourceSummary(lock)) {
      const status = statuses[source.source];
      emitJson(
        status?.checked
          ? {
              source: source.source,
              checked: true,
              updatable: status.updatable ?? [],
            }
          : {
              source: source.source,
              checked: false,
              updatable: [],
              error: status?.error ?? "unknown error",
            }
      );
    }
    return errors.length > 0 ? 1 : 0;
  }
  console.log("External update check:");
  for (const source of externalSourceSummary(lock)) {
    const status = statuses[source.source];
    if (!status?.checked) {
      console.log(
        `${source.source}  check failed: ${status?.error ?? "unknown error"}`
      );
      continue;
    }
    const updatable = status.updatable ?? [];
    console.log(
      updatable.length > 0
        ? `${source.source}  updates: ${updatable.join(", ")}`
        : `${source.source}  up to date`
    );
  }
  return errors.length > 0 ? 1 : 0;
}

// fallow-ignore-next-line complexity
function cmdExternalPreview(source: string): number {
  try {
    const ownerRepo = normalizeGithubSource(source);
    const candidates = externalSkillCandidates(ownerRepo);
    if (jsonMode) {
      emitJson({
        source: ownerRepo,
        candidates: candidates.map((candidate) =>
          candidate.path
            ? { name: candidate.name, path: candidate.path }
            : { name: candidate.name }
        ),
      });
      return 0;
    }
    console.log(`External source: ${ownerRepo}`);
    if (candidates.length === 0) {
      console.log("No Skill candidates.");
      return 0;
    }
    for (const candidate of candidates) {
      const path = candidate.path ? `  ${candidate.path}` : "";
      console.log(`${candidate.name}${path}`);
    }
    return 0;
  } catch (error) {
    if (jsonMode) {
      emitJsonError(
        errorText(error),
        "check the source as owner/repo or a GitHub URL"
      );
      return 2;
    }
    console.error(errorText(error));
    return 2;
  }
}

function failInvalidSubcommand(
  group: GroupName,
  subcommand: string | undefined
): number {
  return cliError(
    "invalid choice",
    commandUsage(group),
    `skill-loom ${group}: invalid choice: ${subcommand ?? ""}`
  );
}

function runCommand(command: string[]): void {
  const result = Bun.spawnSync(command, {
    // `--json` では子プロセスの stdout がデータ行を汚さないよう stderr へ流す。
    stdout: jsonMode ? "pipe" : "inherit",
    stderr: "inherit",
    timeout: 180_000,
  });
  if (result.stdout) process.stderr.write(result.stdout);
  if (result.exitCode !== 0) {
    throw new Error(`Command failed with exit status ${result.exitCode}`);
  }
}

/**
 * 確認プロンプトの共通部分。返り値はそのまま exit code（0 = 続行）。
 *
 * `--json` では人間向けの出力（プロンプト・見出し・Aborted）をすべて stderr へ寄せ、
 * stdout をデータ行だけにする。
 */
// fallow-ignore-next-line complexity
function confirmProceed(yes: boolean, question = "Continue? [y/N] "): number {
  if (yes) return 0;
  // `--json` で stdin が TTY でなければ対話できない。書き込み前に 2 で抜ける。
  if (jsonMode && !process.stdin.isTTY) {
    emitJsonError("confirmation required", "re-run with -y");
    return 2;
  }
  if (confirmed(question)) return 0;
  if (jsonMode) console.error(JSON.stringify({ aborted: true }));
  else console.log("Aborted.");
  return 1;
}

function confirmedAction(label: string, names: string[], yes: boolean): number {
  if (jsonMode) console.error(`${label}: ${names.join(", ")}`);
  else console.log(`${label}: ${names.join(", ")}`);
  return confirmProceed(yes);
}

/** `-y/--yes` を外して、残りと yes フラグを返す。各 update 系サブコマンド共通。 */
function parseYesArgs(argv: string[]): { yes: boolean; names: string[] } {
  const yes = argv.includes("-y") || argv.includes("--yes");
  const names = argv.filter((arg) => arg !== "-y" && arg !== "--yes");
  return { yes, names };
}

// fallow-ignore-next-line complexity
function cmdExternalUpdate(argv: string[]): number {
  const { yes, names } = parseYesArgs(argv);
  if (names.length === 0)
    return cliError(
      "missing required argument",
      "skill-loom external update: the following arguments are required: names"
    );
  const lock = loadLock();
  const active = activeExternalSkillNames(lock);
  const inactive = names.filter((name) => !active.has(name));
  if (inactive.length > 0) {
    if (jsonMode) {
      emitJsonError(
        "cannot update because not active",
        `set them active first: skill-loom skill active ${inactive.join(" ")}`,
        { names: inactive }
      );
      return 2;
    }
    console.error(`cannot update because not active: ${inactive.join(", ")}`);
    return 2;
  }
  const denied = confirmedAction("Update External Skills", names, yes);
  if (denied) return denied;
  try {
    for (const name of names) runExternalSkillUpdate(name, lock, runCommand);
  } catch (error) {
    return failFromError(
      error,
      "check update status via external check --json"
    );
  }
  if (jsonMode) emitJson({ updated: names });
  else console.log(`Updated: ${names.join(", ")}`);
  return 0;
}

const bulkUpdateIo: BulkUpdateIo = {
  json: jsonMode,
  out: (line) => console.log(line),
  err: (line) => console.error(line),
  confirm: (yes) => confirmProceed(yes),
  run: runCommand,
};

async function planFromCatalog(
  source: string | null
): Promise<{ lock: Lock; session: ExternalBulkUpdateSession } | number> {
  try {
    const lock = loadLock();
    return { lock, session: await planExternalBulkUpdate(lock, source) };
  } catch (error) {
    return failFromError(error, "check the Catalog lock via status --json");
  }
}

/**
 * 既定は計画だけ（何も書かない）。`--apply` で初めて skills CLI を呼び、ピンを進める。
 * 終了コードは失敗の種類ごとのビットの OR。
 */
async function cmdExternalUpdateAll(argv: string[]): Promise<number> {
  const args = parseExternalUpdateAllArgs(argv);
  if (!args) return cliError("invalid arguments", EXTERNAL_UPDATE_ALL_USAGE);
  const planned = await planFromCatalog(args.source);
  if (typeof planned === "number") return planned;
  try {
    return args.apply
      ? applyExternalUpdatePlan(
          planned.session,
          planned.lock,
          args,
          bulkUpdateIo
        )
      : reportExternalUpdatePlan(planned.session.plan, args, bulkUpdateIo);
  } finally {
    planned.session.dispose();
  }
}

async function cmdExternalInspect(names: string[]): Promise<number> {
  if (names.length === 0)
    return cliError(
      "missing required argument",
      "skill-loom external inspect: the following arguments are required: names"
    );
  const invalid = names.filter((name) => !isArgvSafeSkillName(name));
  if (invalid.length > 0)
    return cliError(
      "invalid skill names",
      `skill-loom external inspect: invalid skill names: ${invalid.join(", ")}`
    );
  const inspections = await inspectAndReport([...new Set(names)]);
  if (jsonMode) emitJson({ inspections });
  return 0;
}

async function inspectingDeployments(
  run: () => number | Promise<number>
): Promise<number> {
  const placedSkills = trackExternalDeployments();
  try {
    return await run();
  } finally {
    await inspectAndReport(placedSkills());
  }
}

// fallow-ignore-next-line complexity
async function cmdExternal(argv: string[]): Promise<number> {
  const [subcommand, ...rest] = argv;
  if (!isSubcommand("external", subcommand))
    return failInvalidSubcommand("external", subcommand);
  if (subcommand === "list") return cmdExternalList();
  if (subcommand === "check") return await cmdExternalCheck();
  if (subcommand === "preview") {
    if (!rest[0])
      return cliError(
        "missing required argument",
        "skill-loom external preview: the following arguments are required: source"
      );
    return cmdExternalPreview(rest[0]);
  }
  if (subcommand === "update")
    return rest.includes("--all")
      ? await cmdExternalUpdateAll(rest)
      : cmdExternalUpdate(rest);
  if (subcommand === "inspect") return await cmdExternalInspect(rest);
  return subcommand satisfies never;
}

// fallow-ignore-next-line complexity
function cmdCustom(argv: string[]): number {
  const [subcommand, ...rest] = argv;
  if (!isSubcommand("custom", subcommand))
    return failInvalidSubcommand("custom", subcommand);
  if (subcommand === "check") {
    const rows = collectCustomUpdatable(loadLock());
    if (jsonMode) {
      emitJson({
        updatable: rows.map((row) => ({ name: row.name, state: row.state })),
      });
      return 0;
    }
    console.log("Custom update check:");
    if (rows.length === 0) console.log("All custom skills are up to date.");
    for (const row of rows) console.log(`${row.name}  ${row.state}`);
    return 0;
  }
  if (subcommand === "update") {
    const { yes, names } = parseYesArgs(rest);
    if (names.length === 0)
      return cliError(
        "missing required argument",
        "skill-loom custom update: the following arguments are required: names"
      );
    const lock = loadLock();
    const custom = lock.custom?.skills ?? {};
    const unknown = names.filter((name) => !(name in custom));
    if (unknown.length > 0) {
      if (jsonMode) {
        emitJsonError(
          "not custom skills",
          "check custom skill names via custom check --json",
          { names: unknown }
        );
        return 2;
      }
      console.error(`not custom skills: ${unknown.join(", ")}`);
      return 2;
    }
    const denied = confirmedAction("Update Custom Skills", names, yes);
    if (denied) return denied;
    try {
      const updated = updateCustomFromRepo(new Set(names), lock);
      if (jsonMode) emitJson({ updated });
      else console.log(`Updated: ${updated.join(", ")}`);
      return 0;
    } catch (error) {
      return failFromError(
        error,
        "check the custom skill state via custom check --json"
      );
    }
  }
  return subcommand satisfies never;
}

// fallow-ignore-next-line complexity
function cmdDraft(argv: string[]): number {
  const [subcommand, ...rest] = argv;
  if (!isSubcommand("draft", subcommand))
    return failInvalidSubcommand("draft", subcommand);
  if (subcommand === "list") {
    const rows = draftRows(loadLock());
    if (rows.length === 0) {
      if (!jsonMode) console.log("No draft skills.");
      return 0;
    }
    if (jsonMode) {
      for (const row of rows)
        emitJson({
          name: row.name,
          category: row.category,
          description: row.description,
          source: row.source,
        });
      return 0;
    }
    console.log("Draft skills:");
    for (const row of rows)
      console.log(
        `${padRight(row.name, 24)} ${padRight(row.category, 16)} ${row.description}`
      );
    return 0;
  }
  if (subcommand === "promote" || subcommand === "install") {
    const { yes, names } = parseYesArgs(rest);
    const force = rest.includes("--force");
    const skillNames = names.filter((arg) => arg !== "--force");
    if (skillNames.length === 0)
      return cliError(
        "missing required argument",
        `skill-loom draft ${subcommand}: the following arguments are required: names`
      );
    const label =
      subcommand === "install"
        ? "Install Draft Skills"
        : "Promote Draft Skills";
    const denied = confirmedAction(label, skillNames, yes);
    if (denied) return denied;
    try {
      const [promoted, newLock, commitPaths] = promoteDrafts(
        draftSourcesFor(skillNames),
        force
      );
      const paths = [lockFile(), ...commitPaths];
      const commitNote = commitRepoChanges(
        `feat: add ${promoted.join(", ")}`,
        paths
      );
      if (subcommand === "install")
        installCustomFromRepo(new Set(promoted), newLock);
      if (jsonMode) {
        emitJson({ promoted, committed: commitNoteText(commitNote) });
        return 0;
      }
      console.log(`Promoted: ${promoted.join(", ")}${commitNote}`);
      return 0;
    } catch (error) {
      return failFromError(error, "check draft names via draft list --json");
    }
  }
  return subcommand satisfies never;
}

// fallow-ignore-next-line complexity
function cmdDeck(argv: string[]): number {
  const [subcommand, deckName, ...rest] = argv;
  if (!deckName)
    return cliError(
      "missing required argument",
      `skill-loom deck ${subcommand ?? ""}: the following arguments are required: name`
    );
  if (!isSubcommand("deck", subcommand))
    return failInvalidSubcommand("deck", subcommand);
  if (subcommand === "show") {
    try {
      const [deck, skills] = loadDeck(deckName, new Set(), true);
      if (jsonMode) {
        emitJson(
          deck.description
            ? { name: deckName, description: deck.description, skills }
            : { name: deckName, skills }
        );
        return 0;
      }
      console.log(`Project deck: ${deckName}`);
      if (deck.description) console.log(deck.description);
      for (const name of skills) console.log(`  ${name}`);
      return 0;
    } catch (error) {
      return failFromError(error, HINT_DECK_PRESET);
    }
  }
  if (subcommand === "save") {
    const { yes, names } = parseYesArgs(rest);
    if (names.length === 0)
      return cliError(
        "missing required argument",
        "skill-loom deck save: the following arguments are required: names"
      );
    const denied = confirmedAction(`Save Project Deck ${deckName}`, names, yes);
    if (denied) return denied;
    try {
      const count = saveProjectDeckSelection(deckName, new Set(names));
      const commitNote = commitRepoChanges(
        `chore: save project deck ${deckName}`,
        [deckPath(deckName, true)]
      );
      if (jsonMode) {
        emitJson({
          deck: deckName,
          count,
          committed: commitNoteText(commitNote),
        });
        return 0;
      }
      console.log(
        `Saved deck: ${deckName} (${count} direct skills)${commitNote}`
      );
      return 0;
    } catch (error) {
      return failFromError(error, HINT_DECK_PRESET);
    }
  }
  if (subcommand === "apply" || subcommand === "merge") {
    const { yes } = parseYesArgs(rest);
    try {
      const [, skills] = loadDeck(deckName, new Set(), true);
      const lock = loadLock();
      const selected = new Set(skills);
      const plan = planProjectDeckSelection(
        deckName,
        selected,
        subcommand,
        lock
      );
      const planJson = (applied: boolean) => ({
        deck: deckName,
        target: sortNames(plan.target),
        archive: sortNames(plan.extra),
        restore: sortNames(plan.restore),
        install: sortNames(plan.install),
        unresolved: sortNames(plan.unresolved),
        applied,
      });
      const printPlan = (write: (text: string) => void): void => {
        write(
          `${subcommand === "merge" ? "Merge" : "Apply"} Project Deck ${deckName}`
        );
        const printNames = (label: string, names: Set<string>): void => {
          write(`${label}: ${sortNames(names).join(", ") || "(none)"}`);
        };
        printNames("target", plan.target);
        printNames("archive", plan.extra);
        printNames("restore", plan.restore);
        printNames("install", plan.install);
        printNames("unresolved", plan.unresolved);
      };
      printPlan(jsonMode ? console.error : console.log);
      const denied = confirmProceed(yes);
      if (denied) {
        if (jsonMode) emitJson(planJson(false));
        return denied;
      }
      const result = applyProjectDeckPlan(plan, lock);
      if (result.unresolved.size > 0) {
        if (jsonMode) {
          emitJson(planJson(false));
          emitJsonError("unresolved skills", HINT_UNRESOLVED, {
            names: sortNames(result.unresolved),
          });
          return 2;
        }
        console.error(`Unresolved: ${sortNames(result.unresolved).join(", ")}`);
        return 2;
      }
      if (jsonMode) emitJson(planJson(true));
      else console.log(`Applied deck: ${deckName}`);
      return 0;
    } catch (error) {
      return failFromError(error, HINT_DECK_PRESET);
    }
  }
  return subcommand satisfies never;
}

/**
 * `all`。tracked skill を全件 active へ揃える。
 *
 * `--apply` が無ければ dry-run。`--apply` があれば直前の active を `_last` へ退避してから
 * projection を走らせる。計画も適用も Web UI の /api/all と同じ関数を通る。
 */
function cmdAll(argv: string[]): number {
  const lock = loadLock();
  const plan = planRestoreAll(lock);
  const active = visibleInstalledNames(lock, activeDir());
  const archived = visibleInstalledNames(lock, archiveDir());

  if (jsonMode) {
    const planJson = (applied: boolean) => ({
      counts: {
        active: active.size,
        target: trackedSkills(lock).size,
        archive: archived.size,
      },
      extra: sortNames(plan.extra),
      restore: sortNames(plan.restore),
      install: sortNames(plan.install),
      applied,
    });
    if (!argv.includes("--apply")) {
      emitJson(planJson(false));
      return 0;
    }
    applyRestoreAllPlan(plan, lock);
    emitJson(planJson(true));
    return 0;
  }

  console.log(`active:   ${active.size}`);
  console.log(`target:   ${trackedSkills(lock).size}`);
  console.log(`archive:  ${archived.size}`);
  console.log("");

  const section = (label: string, names: Set<string>): void => {
    console.log(`${label} ${names.size}`);
    for (const name of sortNames(names)) console.log(`  ${name}`);
  };

  section("move to archive:", plan.extra);
  console.log("");
  section("restore from archive:", plan.restore);
  console.log("");
  section("install missing:", plan.install);

  if (!argv.includes("--apply")) {
    console.log("");
    console.log("dry-run only; add --apply to restore all tracked skills");
    return 0;
  }
  applyRestoreAllPlan(plan, lock);
  return 0;
}

/**
 * `link-agents`。指定 skill の agent symlink を張る。
 *
 * install 系が内部で呼ぶ `link_agent_skill_dirs_many` を単体で出す、保守用の抜け道。
 */
function cmdLinkAgents(names: string[]): number {
  const usage = commandUsage("link-agents");
  if (names.length === 0)
    return cliError(
      "missing required argument",
      usage,
      usage,
      "skill-loom link-agents: error: the following arguments are required: names"
    );
  linkAgentSkillDirsMany(names);
  if (jsonMode) emitJson({ linked: names });
  return 0;
}

/**
 * `install-deck`。deck の skill を active へ揃える。
 *
 * 取得元の分からない skill が 1 つでもあれば、何も動かさずに 2 で抜ける。
 * 半端に入れると、どこまで入ったのかを利用者が追えなくなる。
 */
// fallow-ignore-next-line complexity
function cmdInstallDeck(name: string): number {
  const lock = loadLock();
  let result: ReturnType<typeof installProjectDeck>;
  try {
    result = installProjectDeck(name, lock);
  } catch (error) {
    // 移行前は `SystemExit(f"Unknown project deck: ...")`。メッセージだけ出して 1 で抜ける。
    if (!(error instanceof UnknownDeckError)) throw error;
    if (jsonMode) emitJsonError(errorText(error), HINT_DECK_PRESET);
    else console.error(errorText(error));
    return 1;
  }
  if (result.unresolved.size > 0) {
    if (jsonMode) {
      emitJsonError("unresolved skills", HINT_UNRESOLVED, {
        names: sortNames(result.unresolved),
      });
      return 2;
    }
    console.log("unresolved deck skills:");
    for (const skill of sortNames(result.unresolved)) console.log(`  ${skill}`);
    return 2;
  }
  if (jsonMode) {
    emitJson({
      deck: name,
      alreadyActive: result.alreadyActive.size,
      restored: result.restore.size,
      installed: result.install.size,
    });
    return 0;
  }
  console.log(`deck:           ${name}`);
  console.log(`already active: ${result.alreadyActive.size}`);
  console.log(`restored:       ${result.restore.size}`);
  console.log(`installed:      ${result.install.size}`);
  return 0;
}

/**
 * `skill`。名前を挙げた skill を active / archive / off のどれかへ移す。
 *
 * UI の Apply と同じ computeTristateApplyDelta → applyDeck の経路を通す。
 * unresolved が 1 つでもあれば書き込む前に 2 で抜ける（install-deck と同じ方針）。
 */
// fallow-ignore-next-line complexity
function cmdSkill(argv: string[]): number {
  const usage = commandUsage("skill");
  const { yes, names: args } = parseYesArgs(argv);
  const [desired, ...names] = args;
  if (desired === undefined || !TRISTATE_VALUES.has(desired))
    return cliError(
      desired === undefined ? "missing required argument" : "invalid choice",
      usage,
      usage,
      desired === undefined
        ? "skill-loom skill: error: the following arguments are required: state, names"
        : `skill-loom skill: error: argument state: invalid choice: '${desired}' (choose from active,archive,off)`
    );
  if (names.length === 0)
    return cliError(
      "missing required argument",
      usage,
      usage,
      "skill-loom skill: error: the following arguments are required: names"
    );

  const lock = loadLock();
  const state = desired as Selection;
  const states = Object.fromEntries(names.map((name) => [name, state]));
  const delta = computeTristateApplyDelta(states, lock);

  // 名前を挙げて動かすコマンドでは「変化なし」を黙って成功にしない。
  // UI の delta が no-op として許す 2 種（off への未知名、install 経路の無い
  // ignored な active/archive 指定）もここで unresolved に畳み込む。
  const active = visibleInstalledNames(lock, activeDir());
  const archived = visibleInstalledNames(lock, archiveDir());
  const managed = trackedSkills(lock);
  const known = new Set([
    ...managed,
    ...ignoredSkills(),
    ...active,
    ...archived,
  ]);
  const blocked = names.filter((name) =>
    state === "off"
      ? !known.has(name)
      : !managed.has(name) && !active.has(name) && !archived.has(name)
  );
  const unresolved = sortNames(new Set([...blocked, ...delta.unresolved]));
  if (unresolved.length > 0) {
    if (jsonMode) {
      emitJsonError("unresolved skills", HINT_UNRESOLVED, {
        names: unresolved,
      });
      return 2;
    }
    console.error(`Unresolved: ${unresolved.join(", ")}`);
    return 2;
  }

  const changed = sortNames(
    new Set([
      ...delta.extra,
      ...delta.restore,
      ...delta.install,
      ...delta.remove,
    ])
  );
  if (changed.length === 0) {
    if (jsonMode) emitJson({ state, changed, applied: false });
    else console.log("No changes.");
    return 0;
  }
  const denied = confirmedAction(`Set ${state}`, changed, yes);
  if (denied) {
    if (jsonMode) emitJson({ state, changed, applied: false });
    return denied;
  }

  backupActiveToLast(lock);
  try {
    // 戻り値の warning は日本語。CLI は英語出力の規約なので、失敗の事実だけ出す。
    const warning = applyDeck(
      delta.extra,
      delta.restore,
      delta.install,
      lock,
      delta.remove
    );
    if (warning) console.error("warning: could not update the skills CLI lock");
  } catch (error) {
    return failFromError(error, "check skill state via status --json");
  }
  if (jsonMode) emitJson({ state, changed, applied: true });
  else console.log(`Set ${state}: ${changed.join(", ")}`);
  return 0;
}

// ---- plugin ----

/**
 * `plugin export`。Deck の skill 群を Agent Plugins パッケージへ写す。
 *
 * 出力先は新規か空のディレクトリ。前回の生成物の上書きには `--overwrite` が要る。
 */
// fallow-ignore-next-line complexity
function cmdPluginExport(argv: string[]): number {
  let deckName = "";
  let outDir = "";
  let name: string | undefined;
  let version: string | undefined;
  let description: string | undefined;
  let repository: string | undefined;
  let overwrite = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--out") outDir = argv[++i] ?? "";
    else if (arg.startsWith("--out=")) outDir = arg.slice("--out=".length);
    else if (arg === "--name") name = argv[++i];
    else if (arg.startsWith("--name=")) name = arg.slice("--name=".length);
    else if (arg === "--version") version = argv[++i];
    else if (arg.startsWith("--version="))
      version = arg.slice("--version=".length);
    else if (arg === "--description") description = argv[++i];
    else if (arg.startsWith("--description="))
      description = arg.slice("--description=".length);
    else if (arg === "--repository") repository = argv[++i];
    else if (arg.startsWith("--repository="))
      repository = arg.slice("--repository=".length);
    else if (arg === "--overwrite") overwrite = true;
    else if (!deckName) deckName = arg;
  }

  const usage = subcommandUsage("plugin", "export");
  if (!deckName || !outDir)
    return cliError(
      "missing required argument",
      usage,
      usage,
      "skill-loom plugin export: the following arguments are required: deck, --out"
    );

  try {
    const result = exportPlugin(loadLock(), {
      deck: deckName,
      outDir,
      name,
      version,
      description,
      repository,
      overwrite,
    });
    if (jsonMode) {
      emitJson(result);
      return 0;
    }
    console.log(`Exported plugin: ${result.name}`);
    console.log(`deck:       ${result.deck} (${result.deckKind})`);
    console.log(`version:    ${result.version}`);
    console.log(`skills:     ${result.skills.length}`);
    console.log(`output:     ${result.dir}`);
    return 0;
  } catch (error) {
    if (error instanceof UnresolvedPluginSkillsError) {
      if (jsonMode) {
        emitJsonError("unresolved skills", HINT_UNRESOLVED, {
          names: error.names,
        });
        return 2;
      }
      console.error(`Unresolved: ${error.names.join(", ")}`);
      return 2;
    }
    return failFromError(error, HINT_DECK_PRESET);
  }
}

function cmdPlugin(argv: string[]): number {
  const [subcommand, ...rest] = argv;
  if (!isSubcommand("plugin", subcommand))
    return failInvalidSubcommand("plugin", subcommand);
  if (subcommand === "export") return cmdPluginExport(rest);
  return subcommand satisfies never;
}

// ---- preset ----

/** 例外を `str(exc)` 相当の 1 行にする。 */
function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Python の `input()` 相当。プロンプトを改行なしで出し、1 行読む。
 *
 * 1 バイトずつ読むのは、返事の後ろに続く入力を食べてしまわないため。
 * EOF は空文字を返し、呼び出し側では「y ではない」= 中止になる。
 */
// fallow-ignore-next-line complexity
function askLine(
  question: string,
  // `--json` では stdout をデータ専用にするため、プロンプトは stderr へ出す。
  output: NodeJS.WritableStream = jsonMode ? process.stderr : process.stdout
): string {
  output.write(question);
  const byte = Buffer.alloc(1);
  let line = "";
  while (true) {
    let read = 0;
    try {
      read = readSync(0, byte, 0, 1, null);
    } catch {
      break;
    }
    if (read === 0) break;
    const char = byte.toString("utf8");
    if (char === "\n") break;
    line += char;
  }
  return line;
}

function confirmed(question: string, output?: NodeJS.WritableStream): boolean {
  const answer = askLine(question, output).trim().toLowerCase();
  return answer === "y" || answer === "yes";
}

// fallow-ignore-next-line complexity
function cmdPresetList(): number {
  const presets = listUserPresets();
  if (presets.length === 0) {
    if (!jsonMode) console.log("No presets.");
    return 0;
  }
  if (jsonMode) {
    for (const preset of presets)
      emitJson(
        preset.description
          ? {
              name: preset.name,
              skillCount: preset.skillCount,
              description: preset.description,
            }
          : { name: preset.name, skillCount: preset.skillCount }
      );
    return 0;
  }
  for (const preset of presets) {
    const suffix = preset.description ? `  ${preset.description}` : "";
    console.log(
      `${padRight(preset.name, 24)} ${padLeft(String(preset.skillCount), 3)}${suffix}`
    );
  }
  return 0;
}

function cmdPresetSave(args: PresetArgs): number {
  let saved: ReturnType<typeof savePresetFromActive>;
  try {
    saved = savePresetFromActive(
      args.name,
      loadLock(),
      args.description,
      args.overwrite
    );
  } catch (error) {
    return failFromError(error, HINT_DECK_PRESET);
  }
  if (jsonMode) emitJson({ name: saved.name, skills: saved.skills });
  else
    console.log(`Saved preset ${saved.name} (${saved.skills.length} skills)`);
  return 0;
}

// fallow-ignore-next-line complexity
function cmdPresetApply(args: PresetArgs): number {
  const lock = loadLock();
  let preview: ReturnType<typeof previewNamedPreset>;
  try {
    preview = previewNamedPreset(args.name, lock);
  } catch (error) {
    return failFromError(error, HINT_DECK_PRESET);
  }

  const plan = computePresetApplyPlan(new Set(preview.skills), lock);
  if (jsonMode) console.error(formatPresetApplyPreview(plan));
  else console.log(formatPresetApplyPreview(plan));
  if (preview.blocked) {
    if (jsonMode) {
      emitJson(presetPlanJson(preview.skills, plan, false));
      emitJsonError("unresolved skills", HINT_UNRESOLVED, {
        names: sortNames(plan.unresolved),
      });
    }
    return 2;
  }
  const denied = confirmProceed(args.yes, "Apply this preset? [y/N] ");
  if (denied) {
    if (jsonMode) emitJson(presetPlanJson(preview.skills, plan, false));
    return denied;
  }

  try {
    applyNamedPreset(args.name, lock, true);
  } catch (error) {
    return failFromError(error, HINT_DECK_PRESET);
  }
  if (jsonMode) emitJson(presetPlanJson(preview.skills, plan, true));
  else console.log(`Applied preset: ${args.name}`);
  return 0;
}

// fallow-ignore-next-line complexity
function cmdPresetRestore(args: PresetArgs): number {
  const lock = loadLock();
  if (!hasPreviousPreset())
    return cliError(
      "no previous state saved",
      "presets save a snapshot before each apply/skill change",
      "No previous state saved"
    );

  // preview と同じ条件（_last のスナップショットへ戻す）で計画してから見せる。
  let plan: ReturnType<typeof computeSnapshotPlan>;
  let targetActive: string[] = [];
  try {
    const last = loadPreset(PRESET_LAST_NAME);
    targetActive = last.skills ?? [];
    plan = computeSnapshotPlan(
      new Set(targetActive),
      new Set(last.archive ?? []),
      lock
    );
  } catch (error) {
    return failFromError(error, HINT_DECK_PRESET);
  }
  if (jsonMode) console.error(formatPresetApplyPreview(plan));
  else console.log(formatPresetApplyPreview(plan));
  if (plan.unresolved.size > 0) {
    if (jsonMode)
      emitJsonError("skip unresolved", HINT_UNRESOLVED, {
        names: sortNames(plan.unresolved),
      });
    else
      console.error(
        `skip unresolved: ${sortNames(plan.unresolved).join(", ")}`
      );
  }
  const denied = confirmProceed(
    args.yes,
    "Restore previous active set? [y/N] "
  );
  if (denied) {
    if (jsonMode) emitJson(presetPlanJson(targetActive, plan, false));
    return denied;
  }

  try {
    restorePreviousPreset(lock);
  } catch (error) {
    return failFromError(error, HINT_DECK_PRESET);
  }
  if (jsonMode) emitJson(presetPlanJson(targetActive, plan, true));
  else console.log("Restored previous active set");
  return 0;
}

function cmdPresetDelete(args: PresetArgs): number {
  try {
    deletePreset(args.name);
  } catch (error) {
    return failFromError(error, HINT_DECK_PRESET);
  }
  if (jsonMode) emitJson({ deleted: args.name });
  else console.log(`Deleted preset: ${args.name}`);
  return 0;
}

type PresetArgs = {
  name: string;
  description: string;
  overwrite: boolean;
  yes: boolean;
};

/** argparse の `preset` サブパーサ相当。位置引数は name 1 つだけ。 */
// fallow-ignore-next-line complexity
function parsePresetArgs(argv: string[]): PresetArgs {
  const args: PresetArgs = {
    name: "",
    description: "",
    overwrite: false,
    yes: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--description") args.description = argv[++i] ?? "";
    else if (arg.startsWith("--description="))
      args.description = arg.slice("--description=".length);
    else if (arg === "--overwrite") args.overwrite = true;
    else if (arg === "-y" || arg === "--yes") args.yes = true;
    else if (!args.name) args.name = arg;
  }
  return args;
}

// fallow-ignore-next-line complexity
function cmdPreset(argv: string[]): number {
  const [subcommand, ...rest] = argv;
  if (!isSubcommand("preset", subcommand))
    return failInvalidSubcommand("preset", subcommand);
  const args = parsePresetArgs(rest);

  switch (subcommand) {
    case "list":
      return cmdPresetList();
    case "save":
    case "apply":
    case "delete":
      if (!args.name)
        return cliError(
          "missing required argument",
          `skill-loom preset ${subcommand}: the following arguments are required: name`
        );
      if (subcommand === "save") return cmdPresetSave(args);
      if (subcommand === "apply") return cmdPresetApply(args);
      return cmdPresetDelete(args);
    case "restore":
      return cmdPresetRestore(args);
  }
}

function confirmProjectRemovals(project: Project, removed: string[]): number {
  console.error(
    [
      "Skills that are not in the deck are removed from this project. Once committed, this removes them for everyone using this repository.",
      `Skills to remove: ${removed.join(", ")}`,
      "Use -y to sync without this question.",
    ].join("\n")
  );
  const question = `Sync ${project.name} with ${project.deck}? [y/N] `;
  if (confirmed(question, process.stderr)) return 0;
  console.error(jsonMode ? JSON.stringify({ aborted: true }) : "Aborted.");
  return 1;
}

function printProjectDiff(diff: string): void {
  if (jsonMode) console.error(diff);
  else console.log(diff);
}

function isPersonAtTerminal(): boolean {
  return process.stdin.isTTY && process.stderr.isTTY;
}

function removalsToApprove(
  preview: ProjectStatus,
  yes: boolean
): string[] | undefined {
  if (yes || !isPersonAtTerminal()) return undefined;
  return preview.plan
    .filter(({ action }) => action === "remove")
    .map(({ name }) => name);
}

function confirmProjectSync(
  project: Project,
  removals: string[] | undefined,
  yes: boolean
): number {
  return removals?.length
    ? confirmProjectRemovals(project, removals)
    : confirmedAction("Sync project", [project.name], yes);
}

function previewProjectSync(
  name: string,
  lock: Lock,
  force: boolean
): ProjectStatus {
  const preview = syncProject(name, lock, { force, dryRun: true });
  if (preview.review) printProjectDiff(preview.review.diff);
  return preview;
}

function cmdProjectSync(
  name: string,
  options: { force: boolean; dryRun: boolean; yes: boolean }
): ProjectStatus | number {
  const lock = loadLock();
  const preview = previewProjectSync(name, lock, options.force);
  if (options.dryRun) return preview;
  const approvedRemovals = removalsToApprove(preview, options.yes);
  const denied = confirmProjectSync(
    preview.project,
    approvedRemovals,
    options.yes
  );
  if (denied) return denied;
  return syncProject(name, lock, {
    force: options.force,
    revision: preview.review?.revision,
    approvedRemovals,
  });
}

// fallow-ignore-next-line complexity
function cmdProject(argv: string[]): number {
  const { yes, names } = parseYesArgs(argv);
  const force = names.includes("--force");
  const dryRun = names.includes("--dry-run");
  const [action, name, ...args] = names.filter(
    (n) => n !== "--force" && n !== "--dry-run"
  );
  if (!isSubcommand("project", action))
    return cliError("invalid project arguments", commandUsage("project"));
  const usage = subcommandUsage("project", action);
  try {
    let result: unknown;
    if (action === "list" && !name) result = listProjects();
    else if (action === "add" && name && args[0] && args.length <= 2) {
      const denied = confirmedAction("Register project", [name, args[0]], yes);
      if (denied) return denied;
      result = registerProject(name, args[0], args[1]);
    } else if (action === "status" && name && !args.length)
      result = projectStatus(name, loadLock());
    else if (action === "sync" && name && !args.length) {
      const synced = cmdProjectSync(name, { force, dryRun, yes });
      if (typeof synced === "number") return synced;
      result = synced;
    } else if (action === "import" && name && args[0] && args.length <= 2) {
      const denied = confirmedAction(
        "Import project skill as draft (no promotion)",
        [name, args[0]],
        yes
      );
      if (denied) return denied;
      result = importProjectSkill(name, args[0], loadLock(), args[1]);
    } else if (
      name &&
      args.length === 1 &&
      args[0] &&
      (action === "install" || action === "update" || action === "remove")
    ) {
      const lock = loadLock();
      const preview =
        action === "update"
          ? previewProjectSkill(name, args[0], lock)
          : undefined;
      if (dryRun) {
        if (jsonMode) emitJson(preview ?? { action, skill: args[0] });
        else console.log(preview?.diff ?? `${action}: ${args[0]}`);
        return 0;
      }
      if (preview) printProjectDiff(preview.diff);
      const denied = confirmedAction(
        `${action} project skill`,
        [name, args[0]],
        yes
      );
      if (denied) return denied;
      result = projectSkillAction(
        name,
        args[0],
        action,
        lock,
        force,
        preview?.revision
      );
    } else if (action === "remove" && name && !args.length) {
      const denied = confirmedAction(
        "Unregister project (leave files)",
        [name],
        yes
      );
      if (denied) return denied;
      unregisterProject(name);
      result = { removed: name };
    } else return cliError("invalid project arguments", usage);
    if (jsonMode) emitJson(result);
    else console.log(JSON.stringify(result, null, 2));
    return 0;
  } catch (error) {
    return failFromError(error, usage);
  }
}

async function cmdInstallDeckArgs(argv: string[]): Promise<number> {
  const [name, ...extra] = argv;
  const usage = commandUsage("install-deck");
  if (!name || extra.length > 0)
    return cliError(
      "missing required argument",
      usage,
      usage,
      "skill-loom install-deck: error: the following arguments are required: name"
    );
  return await inspectingDeployments(() => cmdInstallDeck(name));
}

async function cmdConnect(args: string[]): Promise<number> {
  const usage = commandUsage("connect");
  const action = args[0];
  if (!action || action === "-h" || action === "--help") {
    process.stdout.write(`${usage}\n`);
    return 0;
  }

  let hubUrl = process.env.MY_SKILLS_HUB_URL ?? "";
  let nodeId = process.env.MY_SKILLS_NODE_ID ?? "";
  let name = "";
  let deck = "";
  let kind: NodeKind = "local-machine";
  let targetDir = activeDir();
  let token = process.env.MY_SKILLS_HUB_TOKEN;
  let dryRun = false;
  let force = false;

  for (let i = 1; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--hub" && args[i + 1]) hubUrl = args[++i]!;
    else if (arg === "--node" && args[i + 1]) nodeId = args[++i]!;
    else if (arg === "--name" && args[i + 1]) name = args[++i]!;
    else if (arg === "--deck" && args[i + 1]) deck = args[++i]!;
    else if (arg === "--kind" && args[i + 1]) kind = args[++i]! as NodeKind;
    else if (arg === "--target" && args[i + 1]) targetDir = args[++i]!;
    else if (arg === "--token" && args[i + 1]) token = args[++i]!;
    else if (arg === "--dry-run") dryRun = true;
    else if (arg === "--force") force = true;
    else return cliError(`Unknown connect option: ${arg}`, usage);
  }

  if (!hubUrl)
    return cliError("--hub URL (or MY_SKILLS_HUB_URL) is required", usage);
  const baseUrl = hubUrl.replace(/\/+$/, "");

  try {
    if (action === "register") {
      if (!name || !deck) {
        return cliError("connect register requires --name and --deck", usage);
      }
      const headers: Record<string, string> = {
        "content-type": "application/json",
      };
      if (token) headers.authorization = `Bearer ${token}`;
      const res = await fetch(`${baseUrl}/api/nodes/register`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          ...(nodeId ? { id: nodeId } : {}),
          name,
          kind,
          deck,
        }),
      });
      const payload = await res.json();
      if (!res.ok) {
        return cliError(
          `Hub register failed (${res.status}): ${JSON.stringify(payload)}`,
          usage
        );
      }
      if (jsonMode) emitJson(payload);
      else console.log(JSON.stringify(payload, null, 2));
      return 0;
    }

    if (action === "sync") {
      if (!nodeId) {
        return cliError(
          "connect sync requires --node ID (or MY_SKILLS_NODE_ID)",
          usage
        );
      }
      const result = await applyNodeSync({
        hubUrl: baseUrl,
        nodeId,
        targetDir,
        token,
        dryRun,
        force,
      });
      if (jsonMode) emitJson(result);
      else console.log(JSON.stringify(result, null, 2));
      return 0;
    }

    return cliError(`Unknown connect action: ${action}`, usage);
  } catch (error) {
    return failFromError(error, usage);
  }
}

const COMMAND_HANDLERS: Record<
  CliCommandName,
  (argv: string[]) => number | Promise<number>
> = {
  list: cmdList,
  status: cmdStatus,
  all: (argv) => inspectingDeployments(() => cmdAll(argv)),
  "install-deck": cmdInstallDeckArgs,
  "link-agents": cmdLinkAgents,
  preset: (argv) => inspectingDeployments(() => cmdPreset(argv)),
  external: (argv) => inspectingDeployments(() => cmdExternal(argv)),
  custom: cmdCustom,
  draft: cmdDraft,
  deck: (argv) => inspectingDeployments(() => cmdDeck(argv)),
  project: cmdProject,
  skill: (argv) => inspectingDeployments(() => cmdSkill(argv)),
  plugin: cmdPlugin,
  connect: cmdConnect,
};

async function runHandler(
  command: CliCommandName,
  argv: string[]
): Promise<number> {
  try {
    return await COMMAND_HANDLERS[command](argv);
  } catch (error) {
    if (isMissingCatalog(error)) return failMissingCatalog();
    throw error;
  }
}

async function main(argv: string[]): Promise<number> {
  const help = requestedHelp(argv);
  if (help !== null) {
    console.log(help);
    return 0;
  }
  const [command, ...rest] = argv;
  if (command === undefined)
    return cliError(
      "missing required argument",
      USAGE,
      USAGE,
      "skill-loom: error: the following arguments are required: command"
    );
  if (!isCliCommand(command))
    return cliError(
      "invalid choice",
      USAGE,
      USAGE,
      `skill-loom: error: argument command: invalid choice: '${command}' (choose from ${COMMAND_CHOICES})`
    );
  return await runHandler(command, rest);
}

process.exit(await main(Bun.argv.slice(2).filter((arg) => arg !== "--json")));
