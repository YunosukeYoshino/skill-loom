/**
 * 取り込みの失敗で、利用者が前から張っていたエージェントのリンクを変えないことのテスト。
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withWarning } from "./errors";
import { resolveSelectedExternalSkills } from "./external";
import { loadLock } from "./inventory";
import { ProjectionInstallError } from "./projection";
import {
  installExternalSelection,
  recoverPendingReplacements,
  setAsideForReplacement,
} from "./replacement";

const AGENTS = ["claude", "gemini"] as const;

let sandbox: string;
const touched: string[] = [];
const at = (...parts: string[]) => join(sandbox, ...parts);

function setEnv(name: string, value: string): void {
  touched.push(name);
  process.env[name] = value;
}

function writeScript(name: string, body: string): string {
  writeFileSync(at(name), `#!/bin/bash\n${body}\n`);
  chmodSync(at(name), 0o755);
  return at(name);
}

function placeSkill(where: "active" | "archive", name: string): void {
  mkdirSync(at(where, name), { recursive: true });
  writeFileSync(at(where, name, "SKILL.md"), `old ${name}`);
}

function linkByUser(name: string, target = at("mine", name)): void {
  for (const agent of AGENTS) symlinkSync(target, at(agent, name));
}

function linksOf(name: string) {
  return AGENTS.map((agent) => {
    const link = at(agent, name);
    const stat = lstatSync(link, { throwIfNoEntry: false });
    if (!stat) return "none";
    return stat.isSymbolicLink() ? readlinkSync(link) : "not a link";
  });
}

function register(entries: Record<string, object>): void {
  const lock = {
    version: 1,
    custom: { repo: "me/catalog", skills: {} },
    vendor: {},
    external: entries,
  };
  writeFileSync(at("skills.lock.json"), JSON.stringify(lock));
}

const fromSource = (source: string, installSkill?: string) => ({
  source,
  sourceUrl: "x",
  skillPath: "SKILL.md",
  ...(installSkill ? { installSkill } : {}),
});

function importSkills(names: string[], replace: string[] = []) {
  return installExternalSelection(
    "new/repo",
    resolveSelectedExternalSkills(
      loadLock(),
      "new/repo",
      new Set(names),
      names.map((name) => ({ name, path: `skills/${name}/SKILL.md` })),
      new Set(replace)
    )
  );
}

function stubInstaller(body: string): void {
  setEnv(
    "MY_SKILLS_ADD_SCRIPT",
    writeScript(
      "add-stub",
      `put() { mkdir -p '${at("active")}'/"$1" && echo half > '${at("active")}'/"$1/SKILL.md"; }
relink() { for agent in claude gemini; do rm -f '${sandbox}'/"$agent/$1"; ln -s ../active/"$1" '${sandbox}'/"$agent/$1"; done; }
copy() { for agent in claude gemini; do rm -f '${sandbox}'/"$agent/$1"; mkdir '${sandbox}'/"$agent/$1"; done; }
${body}`
    )
  );
}

function failTrashOf(...paths: string[]): void {
  const failures = paths.map((path) => `[ "$1" = '${path}' ] && exit 1`);
  setEnv(
    "MY_SKILLS_TRASH_BIN",
    writeScript(
      "trash-fails-once",
      [...failures, 'exec rm -rf -- "$@"'].join("\n")
    )
  );
}

function registerInCli(...names: string[]): void {
  const skills = Object.fromEntries(
    names.map((name) => [name, { source: "new/repo" }])
  );
  writeFileSync(at("cli-lock.json"), JSON.stringify({ version: 1, skills }));
}

const cliRegistered = () =>
  JSON.parse(readFileSync(at("cli-lock.json"), "utf8")).skills;

const COPY_ALPHA_RELINK_BETA =
  "put alpha; copy alpha; put beta; relink beta; exit 7";

const RELINK_BOTH_THEN_FAIL =
  "for n in alpha beta; do put $n; relink $n; done; exit 7";

function letTrashWork(): void {
  setEnv(
    "MY_SKILLS_TRASH_BIN",
    writeScript("trash-works", 'exec rm -rf -- "$@"')
  );
}

function relinkByUser(name: string, target: string): void {
  for (const agent of AGENTS) {
    rmSync(at(agent, name), { recursive: true, force: true });
    symlinkSync(target, at(agent, name));
  }
}

function putFolderByUser(name: string): void {
  for (const agent of AGENTS) {
    rmSync(at(agent, name), { recursive: true, force: true });
    mkdirSync(at(agent, name));
    writeFileSync(at(agent, name, "SKILL.md"), "made by user");
  }
}

function expectUserFolder(name: string): void {
  for (const agent of AGENTS)
    expect(readFileSync(at(agent, name, "SKILL.md"), "utf8")).toBe(
      "made by user"
    );
}

beforeEach(() => {
  sandbox = mkdtempSync(join(tmpdir(), "my-skills-replacement-links-"));
  for (const sub of ["active", "archive", ...AGENTS, "mine/alpha", "mine/beta"])
    mkdirSync(at(sub), { recursive: true });
  setEnv("MY_SKILLS_ACTIVE_DIR", at("active"));
  setEnv("MY_SKILLS_ARCHIVE_DIR", at("archive"));
  setEnv("MY_SKILLS_CLAUDE_SKILLS_DIR", at("claude"));
  setEnv("MY_SKILLS_GEMINI_SKILLS_DIR", at("gemini"));
  setEnv("MY_SKILLS_GLOBAL_LOCK_FILE", at("cli-lock.json"));
  setEnv("MY_SKILLS_LOCK_FILE", at("skills.lock.json"));
  setEnv("MY_SKILLS_IGNORE_FILE", at("ignore.json"));
  setEnv(
    "MY_SKILLS_TRASH_BIN",
    writeScript("trash-stub", 'exec rm -rf -- "$@"')
  );
  setEnv("MY_SKILLS_ADD_BIN", writeScript("no-cli", "exit 1"));
  register({});
  writeFileSync(at("cli-lock.json"), '{"version":1,"skills":{}}');
});

afterEach(() => {
  for (const name of touched) delete process.env[name];
  touched.length = 0;
  rmSync(sandbox, { recursive: true, force: true });
});

const FAILURES = {
  "CLI が何もせずに失敗": "exit 1",
  "CLI がリンクを張り替えた後に失敗":
    "for n in alpha beta; do put $n; relink $n; done; exit 1",
  "CLI がリンクを実体の写しに置き換えた後に失敗":
    "for n in alpha beta; do put $n; copy $n; done; exit 1",
  "0 で終わったが一部が入っていない": "put alpha; relink alpha; exit 0",
};

describe("新規の取り込みの失敗", () => {
  for (const [label, script] of Object.entries(FAILURES)) {
    test(`${label}: 利用者のリンクは元のリンク先のまま`, async () => {
      linkByUser("alpha");
      linkByUser("beta", "../unmounted/beta");
      stubInstaller(script);

      await expect(importSkills(["alpha", "beta"])).rejects.toThrow();

      expect(linksOf("alpha")).toEqual([at("mine/alpha"), at("mine/alpha")]);
      expect(linksOf("beta")).toEqual([
        "../unmounted/beta",
        "../unmounted/beta",
      ]);
      expect(readdirSync(at("active"))).toEqual([]);
    });
  }

  test("前からリンクが無ければ、CLI が張ったリンクは残さない", async () => {
    symlinkSync(at("mine/alpha"), at("claude/alpha"));
    stubInstaller("put alpha; relink alpha; exit 1");

    await expect(importSkills(["alpha"])).rejects.toThrow();

    expect(linksOf("alpha")).toEqual([at("mine/alpha"), "none"]);
  });

  test("入りかけた実体をゴミ箱へ送れなくても、リンクは戻る", async () => {
    linkByUser("alpha");
    linkByUser("beta");
    stubInstaller(FAILURES["CLI がリンクを張り替えた後に失敗"]);
    setEnv("MY_SKILLS_TRASH_BIN", writeScript("trash-fails", "exit 1"));

    await expect(importSkills(["alpha", "beta"])).rejects.toThrow();

    expect(linksOf("alpha")).toEqual([at("mine/alpha"), at("mine/alpha")]);
    expect(linksOf("beta")).toEqual([at("mine/beta"), at("mine/beta")]);
  });

  test("リンクを 1 つ戻せなくても、残りを戻して登録を外し、元のエラーに警告を足す", async () => {
    linkByUser("alpha");
    linkByUser("beta");
    registerInCli("alpha", "beta");
    stubInstaller(COPY_ALPHA_RELINK_BETA);
    failTrashOf(at("claude/alpha"));

    const failure = await importSkills(["alpha", "beta"]).catch(String);

    expect(failure).toContain("returned non-zero exit status 7");
    expect(failure).toContain(at("claude/alpha"));
    expect(failure).toContain(at("mine/alpha"));
    expect(linksOf("alpha")).toEqual(["not a link", at("mine/alpha")]);
    expect(linksOf("beta")).toEqual([at("mine/beta"), at("mine/beta")]);
    expect(readdirSync(at("active"))).toEqual([]);
    expect(cliRegistered()).toEqual({});
  });
});

describe("取り込みの後始末の失敗", () => {
  const cases = {
    新規: { replace: [] as string[], source: null },
    置き換え: { replace: ["alpha", "beta"], source: "old/repo" },
    再取り込み: { replace: [] as string[], source: "new/repo" },
  };
  for (const [label, { replace, source }] of Object.entries(cases)) {
    test(`${label}: 実体とリンクの両方を戻せなくても、元のエラーと両方の理由が残る`, async () => {
      if (source) {
        register({ alpha: fromSource(source), beta: fromSource(source) });
        placeSkill("active", "alpha");
        placeSkill("active", "beta");
      }
      linkByUser("alpha");
      linkByUser("beta");
      stubInstaller(COPY_ALPHA_RELINK_BETA);
      failTrashOf(at("active/beta"), at("claude/alpha"));

      const failure = await importSkills(["alpha", "beta"], replace).catch(
        String
      );

      expect(failure).toContain("returned non-zero exit status 7");
      expect(failure).toContain(`trash failed (1): ${at("active/beta")}`);
      expect(failure).toContain(at("claude/alpha"));
      expect(failure).toContain(at("mine/alpha"));
      expect(linksOf("alpha")).toEqual(["not a link", at("mine/alpha")]);
      expect(linksOf("beta")).toEqual([at("mine/beta"), at("mine/beta")]);
    });
  }

  test("新規: 捨てられなかった skill があっても、残りの実体と登録は片付ける", async () => {
    registerInCli("alpha", "beta");
    stubInstaller(RELINK_BOTH_THEN_FAIL);
    failTrashOf(at("active/alpha"));

    await expect(importSkills(["alpha", "beta"])).rejects.toThrow();

    expect(readdirSync(at("active"))).toEqual(["alpha"]);
    expect(Object.keys(cliRegistered())).toEqual(["alpha"]);
  });
});

test("似た名前の警告は、既に足した警告と取り違えずに足す", () => {
  const error = withWarning(new Error("元のエラー"), "失敗: beta-2");

  withWarning(error, "失敗: beta\n失敗: beta-2");

  expect(String(error)).toBe("Error: 元のエラー / 失敗: beta-2 / 失敗: beta");
});

describe("置き換えの失敗", () => {
  beforeEach(() => {
    register({
      alpha: fromSource("old/repo"),
      beta: fromSource("old/repo"),
    });
    placeSkill("active", "alpha");
    placeSkill("archive", "beta");
    linkByUser("alpha");
    linkByUser("beta");
  });

  function expectUntouched(): void {
    expect(linksOf("alpha")).toEqual([at("mine/alpha"), at("mine/alpha")]);
    expect(linksOf("beta")).toEqual([at("mine/beta"), at("mine/beta")]);
    expect(readFileSync(at("active/alpha/SKILL.md"), "utf8")).toBe("old alpha");
    expect(readFileSync(at("archive/beta/SKILL.md"), "utf8")).toBe("old beta");
    expect(readdirSync(at("archive/.replace"))).toEqual([]);
  }

  for (const [label, script] of Object.entries(FAILURES)) {
    test(`${label}: Active と Archive のリンクは元のリンク先のまま`, async () => {
      stubInstaller(script);

      await expect(
        importSkills(["alpha", "beta"], ["alpha", "beta"])
      ).rejects.toThrow();

      expectUntouched();
    });
  }

  test("退避の途中で失敗しても、リンクは元のリンク先のまま", () => {
    chmodSync(sandbox, 0o555);
    try {
      expect(() => setAsideForReplacement(["alpha", "beta"])).toThrow();
    } finally {
      chmodSync(sandbox, 0o755);
    }
    recoverPendingReplacements();

    expectUntouched();
  });

  test("導入の途中で落ちても、起動時の復旧でリンクが元のリンク先に戻る", () => {
    setAsideForReplacement(["alpha", "beta"]);
    placeSkill("active", "beta");
    for (const agent of AGENTS) {
      symlinkSync("../active/alpha", at(agent, "alpha"));
      rmSync(at(agent, "beta"));
      symlinkSync("../active/beta", at(agent, "beta"));
    }

    expect(recoverPendingReplacements()).toBe("");

    expectUntouched();
  });

  test("入りかけた実体をゴミ箱へ送れなくても、リンクは戻る", async () => {
    stubInstaller(FAILURES["CLI がリンクを張り替えた後に失敗"]);
    setEnv("MY_SKILLS_TRASH_BIN", writeScript("trash-fails", "exit 1"));

    await expect(
      importSkills(["alpha", "beta"], ["alpha", "beta"])
    ).rejects.toThrow();

    expect(linksOf("alpha")).toEqual([at("mine/alpha"), at("mine/alpha")]);
    expect(linksOf("beta")).toEqual([at("mine/beta"), at("mine/beta")]);
  });

  test("リンクを 1 つ戻せなくても、残りと lock を戻し、元のエラーに警告を足す", async () => {
    registerInCli("alpha", "beta");
    const lockBefore = loadLock();
    const cliBefore = cliRegistered();
    stubInstaller(
      `echo '{"version":1,"skills":{}}' > '${at("cli-lock.json")}'; ${COPY_ALPHA_RELINK_BETA}`
    );
    failTrashOf(at("claude/alpha"));

    const failure = await importSkills(
      ["alpha", "beta"],
      ["alpha", "beta"]
    ).catch(String);

    expect(failure).toContain("returned non-zero exit status 7");
    expect(failure).toContain(at("claude/alpha"));
    expect(linksOf("alpha")).toEqual(["not a link", at("mine/alpha")]);
    expect(linksOf("beta")).toEqual([at("mine/beta"), at("mine/beta")]);
    expect(readFileSync(at("active/alpha/SKILL.md"), "utf8")).toBe("old alpha");
    expect(readFileSync(at("archive/beta/SKILL.md"), "utf8")).toBe("old beta");
    expect(loadLock()).toEqual(lockBefore);
    expect(cliRegistered()).toEqual(cliBefore);
  });

  test("起動時の復旧でリンクを 1 つ戻せなくても、残りと lock を戻して警告を返す", () => {
    const lockBefore = loadLock();
    setAsideForReplacement(["alpha", "beta"]);
    mkdirSync(at("claude/alpha"));
    failTrashOf(at("claude/alpha"));

    expect(recoverPendingReplacements()).toContain(at("claude/alpha"));

    expect(linksOf("alpha")).toEqual(["not a link", at("mine/alpha")]);
    expect(linksOf("beta")).toEqual([at("mine/beta"), at("mine/beta")]);
    expect(readFileSync(at("active/alpha/SKILL.md"), "utf8")).toBe("old alpha");
    expect(loadLock()).toEqual(lockBefore);
  });

  for (const [stuck, restored] of [
    ["beta", "alpha"],
    ["alpha", "beta"],
  ] as const) {
    test(`${stuck} の片付けが止まった後に利用者が変えたリンクとフォルダを、起動時の復旧は変えない`, async () => {
      stubInstaller(RELINK_BOTH_THEN_FAIL);
      failTrashOf(at("active", stuck));
      await expect(
        importSkills(["alpha", "beta"], ["alpha", "beta"])
      ).rejects.toThrow();
      relinkByUser(stuck, join("../active", stuck));
      putFolderByUser(restored);
      letTrashWork();

      expect(recoverPendingReplacements()).toBe("");

      const standard = join("../active", stuck);
      expect(linksOf(stuck)).toEqual([standard, standard]);
      expectUserFolder(restored);
      expect(readFileSync(at("active/alpha/SKILL.md"), "utf8")).toBe(
        "old alpha"
      );
      expect(readFileSync(at("archive/beta/SKILL.md"), "utf8")).toBe(
        "old beta"
      );
      expect(readdirSync(at("archive/.replace"))).toEqual([]);
    });
  }

  test("片付けが止まった後に利用者が有効化した skill を、起動時の復旧は捨てない", async () => {
    renameSync(at("active/alpha"), at("archive/alpha"));
    renameSync(at("archive/beta"), at("active/beta"));
    stubInstaller(RELINK_BOTH_THEN_FAIL);
    failTrashOf(at("active/beta"));
    await expect(
      importSkills(["alpha", "beta"], ["alpha", "beta"])
    ).rejects.toThrow();
    renameSync(at("archive/alpha"), at("active/alpha"));
    letTrashWork();

    recoverPendingReplacements();

    expect(readFileSync(at("active/alpha/SKILL.md"), "utf8")).toBe("old alpha");
  });

  test("導入の途中で落ちた後に利用者が変えたリンクとフォルダを、起動時の復旧は変えない", () => {
    setAsideForReplacement(["alpha", "beta"]);
    putFolderByUser("alpha");
    relinkByUser("beta", at("mine/alpha"));

    const warning = recoverPendingReplacements();

    expect(warning).toContain(at("claude/alpha"));
    expect(warning).toContain(at("mine/alpha"));
    expectUserFolder("alpha");
    expect(linksOf("beta")).toEqual([at("mine/alpha"), at("mine/alpha")]);
    expect(readFileSync(at("active/alpha/SKILL.md"), "utf8")).toBe("old alpha");
  });

  test("古い journal で実体を戻せなかった skill は、次の復旧で実体とリンクの両方が戻る", () => {
    const { dir } = setAsideForReplacement(["alpha"]);
    const path = join(dir, "journal.json");
    const journal = JSON.parse(readFileSync(path, "utf8"));
    for (const row of journal.rows) delete row.agentLinks;
    delete journal.startedAt;
    rmSync(join(dir, "steps"), { recursive: true });
    writeFileSync(path, JSON.stringify(journal));
    renameSync(at("active"), at("active-away"));
    expect(recoverPendingReplacements()).toContain("次回起動時に再開");
    renameSync(at("active-away"), at("active"));

    expect(recoverPendingReplacements()).toBe("");

    expect(readFileSync(at("active/alpha/SKILL.md"), "utf8")).toBe("old alpha");
    expect(linksOf("alpha")).toEqual(["../active/alpha", "../active/alpha"]);
  });

  test("実体を戻した直後に落ちた古い版の journal でも、記録したリンクを戻す", () => {
    const { dir } = setAsideForReplacement(["alpha"]);
    const path = join(dir, "journal.json");
    const { startedAt: _, ...old } = JSON.parse(readFileSync(path, "utf8"));
    writeFileSync(path, JSON.stringify(old));
    rmSync(join(dir, "steps"), { recursive: true });
    renameSync(join(dir, "alpha"), at("active/alpha"));

    expect(recoverPendingReplacements()).toBe("");

    expect(linksOf("alpha")).toEqual([at("mine/alpha"), at("mine/alpha")]);
  });

  test("リンクの記録が無い古い journal は、Active に標準のリンクを張る", () => {
    const { dir } = setAsideForReplacement(["alpha"]);
    const path = join(dir, "journal.json");
    const journal = JSON.parse(readFileSync(path, "utf8"));
    for (const row of journal.rows) delete row.agentLinks;
    delete journal.startedAt;
    rmSync(join(dir, "steps"), { recursive: true });
    writeFileSync(path, JSON.stringify(journal));

    expect(recoverPendingReplacements()).toBe("");

    expect(linksOf("alpha")).toEqual(["../active/alpha", "../active/alpha"]);
  });

  test("リンクの記録が壊れた journal は復旧せず警告だけ返す", () => {
    const { dir } = setAsideForReplacement(["alpha"]);
    const path = join(dir, "journal.json");
    const journal = JSON.parse(readFileSync(path, "utf8"));
    journal.rows[0].agentLinks = { claude: 1, gemini: null };
    writeFileSync(path, JSON.stringify(journal));

    expect(recoverPendingReplacements()).toContain(dir);

    expect(existsSync(join(dir, "alpha", "SKILL.md"))).toBe(true);
  });
});

describe("同じ取得元の導入済みの再取り込みの失敗", () => {
  beforeEach(() => {
    register({ alpha: fromSource("new/repo"), beta: fromSource("new/repo") });
    placeSkill("active", "alpha");
    placeSkill("archive", "beta");
    linkByUser("alpha");
    linkByUser("beta");
  });

  function expectUntouched(): void {
    expect(linksOf("alpha")).toEqual([at("mine/alpha"), at("mine/alpha")]);
    expect(linksOf("beta")).toEqual([at("mine/beta"), at("mine/beta")]);
    expect(readFileSync(at("active/alpha/SKILL.md"), "utf8")).toBe("old alpha");
    expect(readFileSync(at("archive/beta/SKILL.md"), "utf8")).toBe("old beta");
    expect(existsSync(at("active/beta"))).toBe(false);
  }

  for (const [label, script] of Object.entries(FAILURES)) {
    test(`${label}: Active と Archive のリンクは元のリンク先のまま`, async () => {
      stubInstaller(script.replace("exit 0", "exit 3"));

      await expect(importSkills(["alpha", "beta"])).rejects.toThrow();

      expectUntouched();
    });
  }

  test("前からリンクが無ければ、新しく張らない", async () => {
    for (const agent of AGENTS) rmSync(at(agent, "alpha"));
    stubInstaller("put alpha; relink alpha; exit 1");

    await expect(importSkills(["alpha"])).rejects.toThrow();

    expect(linksOf("alpha")).toEqual(["none", "none"]);
  });

  test("導入の途中で落ちても、起動時の復旧でリンクが元のリンク先に戻る", () => {
    setAsideForReplacement([], ["alpha", "beta"]);
    placeSkill("active", "beta");
    for (const name of ["alpha", "beta"])
      for (const agent of AGENTS) {
        rmSync(at(agent, name));
        symlinkSync(join("../active", name), at(agent, name));
      }

    expect(recoverPendingReplacements()).toBe("");

    expectUntouched();
  });

  test("リンクを 1 つ戻せなくても、残りを戻し、元のエラーに警告を足す", async () => {
    stubInstaller(COPY_ALPHA_RELINK_BETA);
    failTrashOf(at("claude/alpha"));

    const failure = await importSkills(["alpha", "beta"]).catch(String);

    expect(failure).toContain("returned non-zero exit status 7");
    expect(failure).toContain(at("claude/alpha"));
    expect(linksOf("alpha")).toEqual(["not a link", at("mine/alpha")]);
    expect(linksOf("beta")).toEqual([at("mine/beta"), at("mine/beta")]);
  });

  test("途中で止まったとき、本体を戻し終えた行のリンクは既に戻っていて、起動時の復旧は張り直しを変えない", async () => {
    stubInstaller(FAILURES["CLI がリンクを張り替えた後に失敗"]);
    setEnv(
      "MY_SKILLS_TRASH_BIN",
      writeScript(
        "trash-stops-at-beta",
        `if [ "$1" = '${at("active/beta")}' ]; then
  cp '${at("archive")}'/.replace/*/journal.json '${at("seen.json")}'
  readlink '${at("claude/alpha")}' > '${at("seen-link")}'
  exit 1
fi
exec rm -rf -- "$@"`
      )
    );

    await expect(importSkills(["alpha", "beta"])).rejects.toThrow();

    expect(readFileSync(at("seen-link"), "utf8").trim()).toBe(at("mine/alpha"));
    expect(linksOf("beta")).toEqual([at("mine/beta"), at("mine/beta")]);

    const [stash] = readdirSync(at("archive/.replace"));
    renameSync(
      at("seen.json"),
      at(join("archive/.replace", stash!, "journal.json"))
    );
    rmSync(at("claude/alpha"));
    symlinkSync(at("mine/beta"), at("claude/alpha"));
    setEnv(
      "MY_SKILLS_TRASH_BIN",
      writeScript("trash-works", 'exec rm -rf -- "$@"')
    );
    expect(recoverPendingReplacements()).toBe("");

    expect(linksOf("alpha")).toEqual([at("mine/beta"), at("mine/alpha")]);
    expect(linksOf("beta")).toEqual([at("mine/beta"), at("mine/beta")]);
    expect(existsSync(at("active/beta"))).toBe(false);
  });

  test("本体を戻せなかった行でも、利用者が張り直したリンクを起動時の復旧は変えない", async () => {
    stubInstaller(RELINK_BOTH_THEN_FAIL);
    failTrashOf(at("active/beta"));
    await expect(importSkills(["alpha", "beta"])).rejects.toThrow();
    relinkByUser("beta", "../active/beta");
    letTrashWork();

    expect(recoverPendingReplacements()).toBe("");

    expect(linksOf("beta")).toEqual(["../active/beta", "../active/beta"]);
    expect(readFileSync(at("archive/beta/SKILL.md"), "utf8")).toBe("old beta");
  });

  function editKept(edit: (row: { agentLinks?: unknown }) => void): string {
    const { dir } = setAsideForReplacement([], ["alpha", "beta"]);
    const path = join(dir, "journal.json");
    const journal = JSON.parse(readFileSync(path, "utf8"));
    journal.kept.forEach(edit);
    delete journal.startedAt;
    rmSync(join(dir, "steps"), { recursive: true });
    writeFileSync(path, JSON.stringify(journal));
    return dir;
  }

  test("リンクの記録が無い古い journal は、Active に標準のリンクを張り、Archive のリンクを外す", () => {
    editKept((row) => delete row.agentLinks);
    for (const agent of AGENTS) rmSync(at(agent, "alpha"));

    expect(recoverPendingReplacements()).toBe("");

    expect(linksOf("alpha")).toEqual(["../active/alpha", "../active/alpha"]);
    expect(linksOf("beta")).toEqual(["none", "none"]);
  });

  test("古い journal で戻し終えた導入済みは、CLI の登録だけを戻し、張り直したリンクを変えない", () => {
    writeFileSync(
      at("cli-lock.json"),
      '{"version":1,"skills":{"alpha":{"source":"new/repo"}}}'
    );
    const dir = editKept((row) => Object.assign(row, { filesRestored: true }));
    rmSync(join(dir, ".kept"), { recursive: true });
    writeFileSync(
      at("cli-lock.json"),
      '{"version":1,"skills":{"alpha":{"source":"new/repo","skillFolderHash":"new"}}}'
    );
    relinkByUser("alpha", "../active/alpha");

    expect(recoverPendingReplacements()).toBe("");

    expect(linksOf("alpha")).toEqual(["../active/alpha", "../active/alpha"]);
    expect(
      JSON.parse(readFileSync(at("cli-lock.json"), "utf8")).skills.alpha
    ).toEqual({ source: "new/repo" });
  });

  test("リンクの記録が壊れた journal は復旧せず警告だけ返す", () => {
    const dir = editKept((row) => {
      row.agentLinks = { claude: 1, gemini: null };
    });

    expect(recoverPendingReplacements()).toContain(dir);

    expect(existsSync(dir)).toBe(true);
  });
});

describe("展開名で登録した skill の取り込み", () => {
  beforeEach(() => {
    register({ "my-guide": fromSource("new/repo", "guide") });
    linkByUser("guide", at("mine/alpha"));
    linkByUser("my-guide", at("mine/beta"));
  });

  for (const installed of [false, true]) {
    test(`上流名の skill が${installed ? "ある" : "ない"}とき、失敗しても両方の名前のリンクが元のまま`, async () => {
      if (installed) placeSkill("active", "guide");
      writeFileSync(
        at("cli-lock.json"),
        '{"version":1,"skills":{"guide":{"source":"new/repo"}}}'
      );
      setEnv(
        "MY_SKILLS_ADD_BIN",
        writeScript(
          "cli-stub",
          `for agent in claude gemini; do rm -f '${sandbox}'/$agent/guide; ln -s ../active/guide '${sandbox}'/$agent/guide; done; exit 1`
        )
      );

      await expect(importSkills(["guide"])).rejects.toThrow();

      expect(linksOf("guide")).toEqual([at("mine/alpha"), at("mine/alpha")]);
      expect(linksOf("my-guide")).toEqual([at("mine/beta"), at("mine/beta")]);
      expect(existsSync(at("active/guide/SKILL.md"))).toBe(installed);
    });
  }

  test("CLI が上流名の実体を置いてから失敗しても、実体を残さず、やり直せば取り込める", async () => {
    const cli = (exitCode: number) =>
      writeScript(
        "cli-stub",
        `mkdir -p '${at("active/guide")}'
printf -- '---\\nname: guide\\n---\\nnew\\n' > '${at("active/guide/SKILL.md")}'
exit ${exitCode}`
      );
    setEnv("MY_SKILLS_ADD_BIN", cli(7));
    await expect(importSkills(["guide"])).rejects.toThrow(
      ProjectionInstallError
    );
    expect(existsSync(at("active/guide"))).toBe(false);

    cli(0);
    expect(await importSkills(["guide"])).toEqual([0, ""]);

    expect(readFileSync(at("active/my-guide/SKILL.md"), "utf8")).toContain(
      "new"
    );
    expect(existsSync(at("active/guide"))).toBe(false);
  });

  const IMPORT_GUIDE = `import { installExternalSelection } from ${JSON.stringify(join(import.meta.dir, "replacement.ts"))};
await installExternalSelection("new/repo", [{
  candidate: { name: "guide", path: "skills/guide/SKILL.md" },
  upstreamName: "guide",
  deployName: "my-guide",
}]);`;

  async function killDuringImport(): Promise<void> {
    setEnv(
      "MY_SKILLS_ADD_BIN",
      writeScript(
        "cli-kills-app",
        `for agent in claude gemini; do rm -f '${sandbox}'/$agent/guide; ln -s ../active/guide '${sandbox}'/$agent/guide; done
kill -9 $PPID`
      )
    );
    writeFileSync(at("import.ts"), IMPORT_GUIDE);
    const app = Bun.spawn([process.execPath, at("import.ts")], {
      env: process.env,
      stdout: "ignore",
      stderr: "ignore",
    });
    await app.exited;
    expect(app.signalCode).toBe("SIGKILL");
  }

  test("導入の途中で強制終了しても、起動時の復旧で両方の名前のリンクが戻る", async () => {
    await killDuringImport();
    expect(linksOf("guide")).toEqual(["../active/guide", "../active/guide"]);

    expect(recoverPendingReplacements()).toBe("");

    expect(linksOf("guide")).toEqual([at("mine/alpha"), at("mine/alpha")]);
    expect(linksOf("my-guide")).toEqual([at("mine/beta"), at("mine/beta")]);
  });

  test("強制終了の後に利用者が張り直した上流名のリンクを、起動時の復旧は変えない", async () => {
    await killDuringImport();
    relinkByUser("guide", at("mine/beta"));

    expect(recoverPendingReplacements()).toBe("");

    expect(linksOf("guide")).toEqual([at("mine/beta"), at("mine/beta")]);
  });

  test("上流名の skill とリンクの両方を戻せなくても、元のエラーと両方の理由が残る", async () => {
    placeSkill("active", "guide");
    writeFileSync(
      at("cli-lock.json"),
      '{"version":1,"skills":{"guide":{"source":"new/repo"}}}'
    );
    setEnv(
      "MY_SKILLS_ADD_BIN",
      writeScript(
        "cli-stub",
        `mkdir -p '${at("active/guide")}'
for agent in claude gemini; do rm -f '${sandbox}'/$agent/guide; mkdir '${sandbox}'/$agent/guide; done
exit 7`
      )
    );
    failTrashOf(at("active/guide"), at("claude/guide"));

    const error = await importSkills(["guide"]).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ProjectionInstallError);
    expect(String(error)).toContain("skills CLI failed (7)");
    expect(String(error)).toContain(`trash failed (1): ${at("active/guide")}`);
    expect(
      String(error).split("エージェントのリンクを元に戻せませんでした")
    ).toHaveLength(2);
    expect(linksOf("guide")).toEqual(["not a link", at("mine/alpha")]);
  });

  for (const [result, exitCode] of [
    ["成功は成功のまま警告を返す", 0],
    ["失敗は元のエラーに警告を足す", 7],
  ] as const) {
    test(`上流名のリンクを戻せなくても、${result}`, async () => {
      setEnv(
        "MY_SKILLS_ADD_BIN",
        writeScript(
          "cli-stub",
          `mkdir -p '${at("active/guide")}'
printf -- '---\\nname: guide\\n---\\nnew\\n' > '${at("active/guide/SKILL.md")}'
for agent in claude gemini; do rm -f '${sandbox}'/$agent/guide; mkdir '${sandbox}'/$agent/guide; done
exit ${exitCode}`
        )
      );
      failTrashOf(at("claude/guide"));

      const outcome = await importSkills(["guide"]).then(
        ([, warning]) => warning,
        (error: unknown) => error
      );

      if (exitCode === 0) {
        expect(outcome).toContain(at("claude/guide"));
        expect(readFileSync(at("active/my-guide/SKILL.md"), "utf8")).toContain(
          "new"
        );
      } else {
        expect(outcome).toBeInstanceOf(ProjectionInstallError);
        expect(String(outcome)).toContain(at("cli-stub"));
        expect(String(outcome)).toContain(at("claude/guide"));
      }
      expect(linksOf("guide")).toEqual(["not a link", at("mine/alpha")]);
      expect(linksOf("my-guide")).toEqual([at("mine/beta"), at("mine/beta")]);
    });
  }
});
