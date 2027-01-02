/**
 * 別 source への置き換えの途中で、ファイルの変更が 1 つでも失敗したときの行き先のテスト。
 *
 * 取り込みが行う変更を数え、N 番目を順に失敗させる。どの N でも、失敗を返した取り込みは
 * 再起動の後に元の状態へ、成功を返した取り込みは新しい状態へそろうことを見る。
 */

import { afterEach, describe, expect, mock, test } from "bun:test";
import * as realFs from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

/** 1 回だけ失敗、空き容量が要る変更が以後すべて失敗、それに加えて rename も失敗、以後の変更がすべて失敗（強制終了と同じ）。 */
const MODES = ["once", "disk-full", "disk-full-rename", "killed"] as const;
type Mode = (typeof MODES)[number];

const NEEDS_SPACE = new Set([
  "writeFileSync",
  "mkdirSync",
  "mkdtempSync",
  "cpSync",
  "symlinkSync",
]);

type Change = { operation: string; path: string; count: number };

let failing: ((change: Change) => boolean) | null = null;
let changes: string[] = [];
let installed = false;

function fails(operation: string, path: string): boolean {
  if (!failing) return false;
  changes.push(`${operation} ${path}`);
  return failing({ operation, path, count: changes.length });
}

const KEEPS_FAILING: Record<Mode, (operation: string) => boolean> = {
  once: () => false,
  "disk-full": (operation) => NEEDS_SPACE.has(operation),
  "disk-full-rename": (operation) =>
    NEEDS_SPACE.has(operation) || operation === "renameSync",
  killed: () => true,
};

const failFrom =
  (mode: Mode, first: number) =>
  ({ operation, count }: Change) =>
    (mode === "once" && count === first) ||
    (count >= first && KEEPS_FAILING[mode](operation));

const fs = { ...realFs };
const injectable = [
  "writeFileSync",
  "mkdirSync",
  "mkdtempSync",
  "cpSync",
  "symlinkSync",
  "renameSync",
  "unlinkSync",
  "rmdirSync",
] as const;
const faulty = Object.fromEntries(
  injectable.map((operation) => [
    operation,
    (...args: unknown[]) => {
      const path = operation === "symlinkSync" ? args[1] : args[0];
      const target = operation === "renameSync" ? ` -> ${args[1]}` : "";
      if (fails(operation, `${path}${target}`))
        throw Object.assign(
          new Error(`ENOSPC: injected, ${operation} '${path}'`),
          { code: "ENOSPC" }
        );
      return (fs[operation] as (...rest: unknown[]) => unknown)(...args);
    },
  ])
);
mock.module("node:fs", () => ({ ...fs, ...faulty }));

const { installExternalSelection, recoverPendingReplacements, resolveImport } =
  await import("./replacement");

const { spawn, spawnSync } = Bun;
let sandbox = "";
const at = (...parts: string[]) => join(sandbox, ...parts);

const ENV = {
  MY_SKILLS_ACTIVE_DIR: "active",
  MY_SKILLS_ARCHIVE_DIR: "archive",
  MY_SKILLS_CLAUDE_SKILLS_DIR: "claude",
  MY_SKILLS_GEMINI_SKILLS_DIR: "gemini",
  MY_SKILLS_GLOBAL_LOCK_FILE: "cli-lock.json",
  MY_SKILLS_LOCK_FILE: "skills.lock.json",
  MY_SKILLS_IGNORE_FILE: "ignore.json",
  MY_SKILLS_CATALOG_DIR: "catalog",
  MY_SKILLS_ADD_SCRIPT: "installer",
  MY_SKILLS_TRASH_BIN: "trash",
};

function writeText(path: string, text: string): void {
  fs.mkdirSync(join(path, ".."), { recursive: true });
  fs.writeFileSync(path, text);
}

const NAMES = ["external", "archived", "custom", "same", "off"];

/** skills CLI の代わり。差し込みの対象はアプリの変更だけなので、元の fs で直接書く。 */
function runInstaller(names: string[]): void {
  installed = true;
  for (const name of names) {
    writeText(at("active", name, "SKILL.md"), `new ${name}`);
    for (const agent of ["claude", "gemini"]) {
      fs.rmSync(at(agent, name), { recursive: true, force: true });
      fs.symlinkSync(join("../active", name), at(agent, name));
    }
  }
  const { skills } = JSON.parse(fs.readFileSync(at("cli-lock.json"), "utf8"));
  const added = Object.fromEntries(
    names.map((name) => [name, { source: "new/repo", skillFolderHash: "new" }])
  );
  writeText(
    at("cli-lock.json"),
    JSON.stringify({ version: 1, skills: { ...skills, ...added } })
  );
}

function createSandbox(): void {
  sandbox = fs.mkdtempSync(
    join(fs.realpathSync(tmpdir()), "my-skills-replacement-faults-")
  );
  for (const [name, path] of Object.entries(ENV)) process.env[name] = at(path);
  for (const dir of ["active", "archive", "claude", "gemini"])
    fs.mkdirSync(at(dir));
  writeText(at("trash"), "");
  const entry = (source: string) => ({
    source,
    sourceUrl: "x",
    skillPath: "x",
  });
  writeText(
    at("skills.lock.json"),
    JSON.stringify({
      version: 1,
      custom: {
        repo: "me/catalog",
        skills: { custom: { category: "x", repoPath: "skills/custom" } },
      },
      vendor: {},
      external: {
        external: entry("old/repo"),
        archived: entry("old/repo"),
        same: entry("new/repo"),
        off: entry("new/repo"),
      },
    })
  );
  writeText(
    at("cli-lock.json"),
    JSON.stringify({
      version: 1,
      skills: {
        external: { source: "old/repo", skillFolderHash: "old" },
        same: { source: "new/repo", skillFolderHash: "old" },
      },
    })
  );
  writeText(
    at("ignore.json"),
    JSON.stringify({ ignore: ["external", "custom"] })
  );
  writeText(at("catalog/skills/custom/SKILL.md"), "source custom");
  for (const place of [
    "active/external",
    "archive/archived",
    "archive/custom",
    "active/same",
  ])
    writeText(at(place, "SKILL.md"), `old ${basename(place)}`);
  for (const agent of ["claude", "gemini"])
    for (const name of ["external", "same"])
      fs.symlinkSync(at("mine", name), at(agent, name));
}

function discardSandbox(): void {
  if (sandbox) fs.rmSync(sandbox, { recursive: true, force: true });
  sandbox = "";
}

function canonical(value: unknown): string {
  return JSON.stringify(value, Object.keys(value as object).sort());
}

function state(): State {
  const found: Record<string, string> = {};
  for (const base of ["active", "archive", "claude", "gemini", "catalog"])
    for (const entry of fs.readdirSync(at(base), {
      recursive: true,
      withFileTypes: true,
    })) {
      const path = join(entry.parentPath, entry.name);
      const key = path.slice(sandbox.length + 1);
      if (key.startsWith("archive/.")) continue;
      if (entry.isSymbolicLink())
        found[key] = fs.readlinkSync(path).replace(sandbox, "");
      else if (entry.isFile()) found[key] = fs.readFileSync(path, "utf8");
    }
  const lock = JSON.parse(fs.readFileSync(at("skills.lock.json"), "utf8"));
  const cli = JSON.parse(fs.readFileSync(at("cli-lock.json"), "utf8"));
  for (const [section, entries] of [
    ["lock", lock.external],
    ["custom", lock.custom.skills],
    ["cli", cli.skills],
  ] as const)
    for (const [name, value] of Object.entries(entries))
      found[`${section}:${name}`] = canonical(value);
  found.ignore = fs.readFileSync(at("ignore.json"), "utf8").replace(/\s/g, "");
  return found;
}

function differences(
  actual: Record<string, string>,
  expected: Record<string, string>
): string[] {
  return [...new Set([...Object.keys(actual), ...Object.keys(expected)])]
    .filter((key) => actual[key] !== expected[key])
    .sort();
}

type Report = { ok: boolean; message: string };

async function importSkills(names = NAMES, exitCode = 0): Promise<Report> {
  installed = false;
  stubProcesses(names, exitCode);
  try {
    const [resolved, recovered] = resolveImport(
      "new/repo",
      new Set(names),
      names.map((name) => ({ name, path: `skills/${name}/SKILL.md` })),
      new Set(names)
    );
    const [, warning] = await installExternalSelection("new/repo", resolved);
    return {
      ok: true,
      message: [recovered, warning].filter(Boolean).join("\n"),
    };
  } catch (error) {
    return { ok: false, message: String(error) };
  }
}

function stubProcesses(names: string[], exitCode: number): void {
  Bun.spawn = ((cmd: string[]) => {
    if (cmd[1] !== at("installer")) throw new Error(`unexpected: ${cmd}`);
    runInstaller(names);
    return {
      exited: Promise.resolve(exitCode),
      stdout: new Response("").body,
      stderr: new Response("").body,
    };
  }) as unknown as typeof Bun.spawn;
  Bun.spawnSync = ((cmd: string[]) => {
    if (cmd[0] !== at("trash")) throw new Error(`unexpected: ${cmd}`);
    const path = cmd[1] as string;
    if (fails("trash", path)) return { exitCode: 1 };
    fs.rmSync(path, { recursive: true, force: true });
    return { exitCode: 0 };
  }) as typeof Bun.spawnSync;
}

const stashes = () =>
  fs.existsSync(at("archive/.replace"))
    ? fs.readdirSync(at("archive/.replace"))
    : [];

afterEach(() => {
  failing = null;
  discardSandbox();
  Object.assign(Bun, { spawn, spawnSync });
  for (const name of Object.keys(ENV)) delete process.env[name];
});

type State = Record<string, string>;

const RESUMES = "次回起動時に再開";

type Run = Report & { change: string; now: State; stashed: boolean };

async function importWithFault(
  mode: Mode,
  exitCode: number,
  n: number
): Promise<Run | null> {
  createSandbox();
  changes = [];
  failing = failFrom(mode, n);
  const result = await importSkills(NAMES, exitCode);
  failing = null;
  const change = changes[n - 1]?.replaceAll(sandbox, "");
  if (!change) return null;
  return { ...result, change, now: state(), stashed: stashes().length > 0 };
}

type Around = { before: State; replaced: State };

/** 失敗の後にやり直した結果。強制終了ならアプリは再起動してからやり直す。 */
async function retry(
  { before, replaced }: Around,
  mode: Mode
): Promise<Pick<Outcome, "retry" | "retried">> {
  if (mode === "killed") recoverPendingReplacements();
  const { ok } = await importSkills();
  recoverPendingReplacements();
  return {
    retry: ok ? "ok" : "error",
    retried: differences(state(), ok ? replaced : before),
  };
}

type Outcome = {
  mode: Mode;
  installer: "ok" | "fails";
  at: number;
  change: string;
  reported: "ok" | "error";
  message: string;
  stashed: boolean;
  now: string[];
  restarted: string[];
  retry: "ok" | "error" | null;
  retried: string[];
};

async function statesAround(names = NAMES): Promise<Around> {
  createSandbox();
  const before = state();
  expect(await importSkills(names)).toEqual({ ok: true, message: "" });
  const replaced = state();
  discardSandbox();
  return { before, replaced };
}

async function outcomeAt(
  around: Around,
  mode: Mode,
  exitCode: number,
  n: number
): Promise<Outcome | null> {
  const run = await importWithFault(mode, exitCode, n);
  if (!run) return null;
  recoverPendingReplacements();
  const restarted = state();
  discardSandbox();
  // 強制終了では結果が利用者に返らない。どちらかの状態にそろっていればよい。
  const finished =
    mode === "killed"
      ? differences(restarted, around.replaced).length === 0
      : run.ok;
  const expected = finished ? around.replaced : around.before;
  await importWithFault(mode, exitCode, n);
  const retried = finished
    ? { retry: null, retried: [] }
    : await retry(around, mode);
  discardSandbox();
  return {
    mode,
    installer: exitCode === 0 ? "ok" : "fails",
    at: n,
    change: run.change,
    reported: run.ok ? "ok" : "error",
    message: run.message,
    stashed: run.stashed,
    now: differences(run.now, expected),
    restarted: differences(restarted, expected),
    ...retried,
  };
}

async function outcomesOf(mode: Mode, exitCode: number): Promise<Outcome[]> {
  const around = await statesAround();
  const outcomes: Outcome[] = [];
  for (let n = 1; ; n++) {
    const outcome = await outcomeAt(around, mode, exitCode, n);
    if (!outcome) return outcomes;
    outcomes.push(outcome);
  }
}

describe("取り込みの N 番目の変更が失敗したとき", () => {
  for (const mode of MODES)
    for (const exitCode of [0, 1])
      test(`${mode}、installer は${exitCode === 0 ? "成功" : "失敗"}: 再起動の後とやり直しの後に、中身・登録・リンクがそろう`, async () => {
        const outcomes = await outcomesOf(mode, exitCode);

        expect(outcomes.length).toBeGreaterThan(20);
        expect(
          outcomes.filter(
            ({ restarted, retried }) => restarted.length + retried.length > 0
          )
        ).toEqual([]);
        if (mode === "killed") return;
        expect(
          outcomes.filter(({ now, message }) => now.length > 0 && !message)
        ).toEqual([]);
        expect(
          outcomes.filter(
            ({ message, stashed }) => message.includes(RESUMES) && !stashed
          )
        ).toEqual([]);
      }, 60_000);
});

describe("失敗が重なったとき", () => {
  const saves = (...files: string[]) =>
    new RegExp(`/(${files.join("|")})(\\.[^/]*)?\\.tmp$`);

  /** 登録を Inventory Lock に保存した直後から、空き容量が要る変更と確定が失敗する。 */
  function failAfterRegistered() {
    let registered = false;
    return ({ operation, path }: Change) => {
      if (registered)
        return NEEDS_SPACE.has(operation) || path.endsWith("/journal.json");
      registered =
        installed &&
        operation === "renameSync" &&
        path.endsWith("/skills.lock.json");
      return false;
    };
  }

  const CASES: Array<{
    label: string;
    names: string[];
    exitCode: number;
    faults: () => (change: Change) => boolean;
  }> = [
    ...["external", "custom"].map((name) => ({
      label: `登録を保存した後に失敗し、Inventory Lock も戻せない（${name}）`,
      names: [name],
      exitCode: 0,
      faults: failAfterRegistered,
    })),
    {
      label: "ディスク満杯の間に戻し、エージェントのリンクを張れない",
      names: ["external"],
      exitCode: 1,
      faults:
        () =>
        ({ operation }) =>
          installed && NEEDS_SPACE.has(operation),
    },
    {
      label: "Inventory Lock、CLI の lock、記録の 3 つとも保存できない",
      names: ["same"],
      exitCode: 1,
      faults:
        () =>
        ({ operation, path }) =>
          installed &&
          operation === "writeFileSync" &&
          saves("skills.lock.json", "cli-lock.json", "journal.json").test(path),
    },
    {
      label: "確定を保存できず、Archive への移動もできない",
      names: ["archived"],
      exitCode: 0,
      faults:
        () =>
        ({ operation, path }) =>
          installed &&
          ((operation === "writeFileSync" &&
            saves("journal.json").test(path)) ||
            path.endsWith("/journal.json") ||
            path.startsWith(`${at("active/archived")} -> `)),
    },
    {
      label: "確定を保存できず、置き換えと一緒に新しい skill も入れていた",
      names: ["external", "fresh"],
      exitCode: 0,
      faults:
        () =>
        ({ path }) =>
          installed && path.endsWith("/journal.json"),
    },
  ];

  for (const { label, names, exitCode, faults } of CASES)
    test(`${label}: 再起動すれば、報告した結果のとおりにそろう`, async () => {
      const { before, replaced } = await statesAround(names);
      createSandbox();
      failing = faults();
      const { ok, message } = await importSkills(names, exitCode);
      failing = null;

      expect(message).not.toBe("");
      expect(recoverPendingReplacements()).toBe("");

      expect(state()).toEqual(ok ? replaced : before);
      expect(stashes()).toEqual([]);
    });
});
