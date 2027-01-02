/**
 * Skill Replacement の退避・後始末・巻き戻しのテスト（ADR 0003）。
 *
 * 新しい skill の install 自体はここでは走らせない。install が active に置く状態を
 * fixture で作り、その前後で退避側が正しく片付く（または元に戻る）かだけを見る。
 */

import { afterEach, beforeEach, describe, expect, test, spyOn } from "bun:test";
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
import { resolveSelectedExternalSkills } from "./external";
import { loadLock } from "./inventory";
import {
  commitReplacement,
  installExternalSelection,
  finishReplacement,
  recoverPendingReplacements,
  replaceWhileInstalling,
  rollbackReplacement,
  setAsideForReplacement,
} from "./replacement";

let sandbox: string;
const touched: string[] = [];

const dir = (...parts: string[]) => join(sandbox, ...parts);

function setEnv(name: string, value: string): void {
  touched.push(name);
  process.env[name] = value;
}

function place(where: "active" | "archive", name: string, body: string): void {
  mkdirSync(dir(where, name), { recursive: true });
  writeFileSync(dir(where, name, "SKILL.md"), body);
  if (where !== "active") return;
  for (const agent of ["claude-skills", "gemini-skills"])
    symlinkSync(join("..", "active", name), dir(agent, name));
}

function linked(name: string): boolean {
  return ["claude-skills", "gemini-skills"].every((agent) => {
    try {
      return lstatSync(dir(agent, name)).isSymbolicLink();
    } catch {
      return false;
    }
  });
}

function body(where: "active" | "archive", name: string): string | null {
  const path = dir(where, name, "SKILL.md");
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

function readJsonFile(path: string) {
  return JSON.parse(readFileSync(path, "utf8"));
}

const LOCK = `${JSON.stringify(
  {
    version: 1,
    custom: { repo: "me/catalog", skills: {} },
    vendor: {},
    external: {
      alpha: { source: "old/repo", sourceUrl: "x", skillPath: "a" },
      beta: { source: "old/repo", sourceUrl: "x", skillPath: "b" },
    },
  },
  null,
  2
)}\n`;
const CLI_LOCK = `${JSON.stringify({ version: 1, skills: { alpha: { source: "old/repo" } } })}\n`;

beforeEach(() => {
  sandbox = mkdtempSync(join(tmpdir(), "my-skills-replacement-"));
  for (const sub of ["active", "archive", "claude-skills", "gemini-skills"])
    mkdirSync(dir(sub), { recursive: true });
  setEnv("MY_SKILLS_ACTIVE_DIR", dir("active"));
  setEnv("MY_SKILLS_ARCHIVE_DIR", dir("archive"));
  setEnv("MY_SKILLS_CLAUDE_SKILLS_DIR", dir("claude-skills"));
  setEnv("MY_SKILLS_GEMINI_SKILLS_DIR", dir("gemini-skills"));
  setEnv("MY_SKILLS_GLOBAL_LOCK_FILE", dir("cli-lock.json"));
  setEnv("MY_SKILLS_LOCK_FILE", dir("skills.lock.json"));
  writeFileSync(dir("skills.lock.json"), LOCK);
  writeFileSync(dir("cli-lock.json"), CLI_LOCK);
  writeFileSync(
    dir("trash-stub"),
    '#!/usr/bin/env bash\nset -euo pipefail\nfor path in "$@"; do rm -rf -- "$path"; done\n'
  );
  chmodSync(dir("trash-stub"), 0o755);
  setEnv("MY_SKILLS_TRASH_BIN", dir("trash-stub"));
});

afterEach(() => {
  for (const name of touched) delete process.env[name];
  touched.length = 0;
  rmSync(sandbox, { recursive: true, force: true });
});

describe("setAsideForReplacement", () => {
  test("既存を archive 配下の退避所へ移し、journal を先に書いて lock のエントリを外す", () => {
    place("active", "alpha", "old alpha");
    place("archive", "beta", "old beta");

    const handle = setAsideForReplacement(["alpha", "beta"]);

    expect(handle.dir.startsWith(dir("archive", ".replace"))).toBe(true);
    const journal = readJsonFile(join(handle.dir, "journal.json"));
    expect(journal.phase).toBe("prepared");
    expect(journal.rows).toEqual([
      {
        name: "alpha",
        state: "active",
        lockEntry: { source: "old/repo", sourceUrl: "x", skillPath: "a" },
        cliLockEntry: { source: "old/repo" },
        agentLinks: expect.any(Object),
      },
      {
        name: "beta",
        state: "archive",
        lockEntry: { source: "old/repo", sourceUrl: "x", skillPath: "b" },
        cliLockEntry: null,
        agentLinks: { claude: null, gemini: null },
      },
    ]);
    expect(body("active", "alpha")).toBeNull();
    expect(body("archive", "beta")).toBeNull();
    expect(readFileSync(join(handle.dir, "alpha", "SKILL.md"), "utf8")).toBe(
      "old alpha"
    );
    expect(linked("alpha")).toBe(false);
    const lock = readJsonFile(dir("skills.lock.json"));
    expect(Object.keys(lock.external)).toEqual([]);
    rollbackReplacement(handle);
  });

  test("規約外の名前はファイルに触れる前に拒否する", () => {
    expect(() => setAsideForReplacement([".."])).toThrow(
      "Invalid external skill name: .."
    );
    expect(existsSync(dir("archive", ".replace"))).toBe(false);
  });

  test("Active と Archive の両方に同名があれば拒否する", () => {
    place("active", "alpha", "old alpha");
    place("archive", "alpha", "older alpha");

    expect(() => setAsideForReplacement(["alpha"])).toThrow(
      "alpha is in both Active and Archive"
    );
    expect(body("active", "alpha")).toBe("old alpha");
    expect(body("archive", "alpha")).toBe("older alpha");
  });
});

describe("Archive 中の Custom の置き換え", () => {
  function useArchivedCustom(): void {
    setEnv("MY_SKILLS_CATALOG_DIR", dir("catalog"));
    mkdirSync(dir("catalog", "skills", "gamma"), { recursive: true });
    writeFileSync(
      dir("catalog", "skills", "gamma", "SKILL.md"),
      "source gamma"
    );
    const lock = readJsonFile(dir("skills.lock.json"));
    lock.custom.skills.gamma = { category: "x", repoPath: "skills/gamma" };
    writeFileSync(dir("skills.lock.json"), JSON.stringify(lock));
    place("archive", "gamma", "old gamma");
  }

  test("原本ごと退避して custom から外し、後始末で新しい skill を Archive に置く", () => {
    useArchivedCustom();
    const handle = setAsideForReplacement(["gamma"]);

    expect(existsSync(dir("catalog", "skills", "gamma"))).toBe(false);
    expect(readJsonFile(dir("skills.lock.json")).custom.skills).toEqual({});
    place("active", "gamma", "new gamma");
    commitReplacement(handle);
    finishReplacement(handle);

    expect(body("archive", "gamma")).toBe("new gamma");
    expect(body("active", "gamma")).toBeNull();
    expect(existsSync(dir("catalog", "skills", "gamma"))).toBe(false);
    expect(existsSync(handle.dir)).toBe(false);
  });

  test("巻き戻すと原本と custom のエントリを戻す", () => {
    useArchivedCustom();
    const handle = setAsideForReplacement(["gamma"]);
    place("active", "gamma", "new gamma");

    expect(rollbackReplacement(handle)).toBe("");

    expect(
      readFileSync(dir("catalog", "skills", "gamma", "SKILL.md"), "utf8")
    ).toBe("source gamma");
    expect(readJsonFile(dir("skills.lock.json")).custom.skills).toEqual({
      gamma: { category: "x", repoPath: "skills/gamma" },
    });
    expect(body("archive", "gamma")).toBe("old gamma");
    expect(body("active", "gamma")).toBeNull();
    expect(existsSync(handle.dir)).toBe(false);
  });

  test("取り込みが済めば custom の代わりに External として登録する", async () => {
    useArchivedCustom();
    writeFileSync(
      dir("add-stub"),
      `#!/bin/sh\nmkdir -p '${dir("active", "gamma")}' && echo new > '${dir("active", "gamma", "SKILL.md")}'\n`
    );
    chmodSync(dir("add-stub"), 0o755);
    setEnv("MY_SKILLS_ADD_SCRIPT", dir("add-stub"));
    setEnv("MY_SKILLS_IGNORE_FILE", dir("ignore.json"));

    await installExternalSelection("new/repo", [
      {
        candidate: { name: "gamma", path: "skills/gamma/SKILL.md" },
        upstreamName: "gamma",
        deployName: "gamma",
        conflict: "Skill name already used by Custom skill: gamma",
        replaces: { source: null, custom: true },
      },
    ]);

    const lock = readJsonFile(dir("skills.lock.json"));
    expect(lock.custom.skills).toEqual({});
    expect(lock.external.gamma.source).toBe("new/repo");
    expect(body("archive", "gamma")).toBe("new\n");
    expect(existsSync(dir("catalog", "skills", "gamma"))).toBe(false);
  });

  test("原本だけ戻せなかったとき、起動時の復旧は後から有効化した skill を捨てない", () => {
    useArchivedCustom();
    const handle = setAsideForReplacement(["gamma"]);
    mkdirSync(dir("catalog", "skills", "gamma"));

    expect(rollbackReplacement(handle)).toContain("原本を戻せませんでした");
    expect(body("archive", "gamma")).toBe("old gamma");
    renameSync(dir("archive", "gamma"), dir("active", "gamma"));
    rmSync(dir("catalog", "skills", "gamma"), { recursive: true });

    expect(recoverPendingReplacements()).toBe("");

    expect(body("active", "gamma")).toBe("old gamma");
    expect(
      readFileSync(dir("catalog", "skills", "gamma", "SKILL.md"), "utf8")
    ).toBe("source gamma");
    expect(existsSync(handle.dir)).toBe(false);
  });

  test("Active の Custom は原本に触れずに拒否する", () => {
    useArchivedCustom();
    renameSync(dir("archive", "gamma"), dir("active", "gamma"));

    expect(() => setAsideForReplacement(["gamma"])).toThrow(
      "Custom skill gamma is not archived"
    );
    expect(existsSync(dir("catalog", "skills", "gamma", "SKILL.md"))).toBe(
      true
    );
    expect(existsSync(dir("archive", ".replace"))).toBe(false);
  });
});

describe("rollbackReplacement", () => {
  test("上流名の key で登録されていた CLI lock のエントリも元に戻す", () => {
    place("active", "alpha", "old alpha");
    writeFileSync(
      dir("cli-lock.json"),
      JSON.stringify({ version: 1, skills: { Alpha: { source: "old/repo" } } })
    );
    const handle = setAsideForReplacement(["alpha"]);
    writeFileSync(
      dir("cli-lock.json"),
      JSON.stringify({ version: 1, skills: { alpha: { source: "new/repo" } } })
    );

    expect(rollbackReplacement(handle)).toBe("");

    expect(readJsonFile(dir("cli-lock.json")).skills).toEqual({
      Alpha: { source: "old/repo" },
    });
  });

  test("途中まで入った新しい skill を捨てて、既存と lock のエントリを元に戻す", () => {
    place("active", "alpha", "old alpha");
    place("archive", "beta", "old beta");
    const handle = setAsideForReplacement(["alpha", "beta"]);
    place("active", "alpha", "new alpha");
    writeFileSync(
      dir("cli-lock.json"),
      JSON.stringify({
        version: 1,
        skills: { alpha: { source: "new/repo" }, beta: { source: "new/repo" } },
      })
    );

    expect(rollbackReplacement(handle)).toBe("");

    expect(body("active", "alpha")).toBe("old alpha");
    expect(body("archive", "beta")).toBe("old beta");
    expect(linked("alpha")).toBe(true);
    expect(readJsonFile(dir("skills.lock.json")).external).toEqual(
      JSON.parse(LOCK).external
    );
    expect(readJsonFile(dir("cli-lock.json")).skills).toEqual({
      alpha: { source: "old/repo" },
    });
    expect(existsSync(handle.dir)).toBe(false);
  });

  test("置き換え対象以外の lock の変更は消さない", () => {
    place("active", "alpha", "old alpha");
    const handle = setAsideForReplacement(["alpha"]);
    const lock = readJsonFile(dir("skills.lock.json"));
    lock.external.gamma = {
      source: "else/repo",
      sourceUrl: "x",
      skillPath: "g",
    };
    writeFileSync(dir("skills.lock.json"), JSON.stringify(lock));
    const cli = readJsonFile(dir("cli-lock.json"));
    cli.skills.gamma = { source: "else/repo" };
    writeFileSync(dir("cli-lock.json"), JSON.stringify(cli));

    rollbackReplacement(handle);

    expect(
      Object.keys(readJsonFile(dir("skills.lock.json")).external).sort()
    ).toEqual(["alpha", "beta", "gamma"]);
    expect(Object.keys(readJsonFile(dir("cli-lock.json")).skills)).toEqual([
      "alpha",
      "gamma",
    ]);
  });
});

describe("finishReplacement", () => {
  test("Active/Archive の状態を新しい skill へ引き継ぎ、退避分を捨てる", () => {
    place("active", "alpha", "old alpha");
    place("archive", "beta", "old beta");
    const handle = setAsideForReplacement(["alpha", "beta"]);
    place("active", "alpha", "new alpha");
    place("active", "beta", "new beta");
    writeFileSync(
      dir("cli-lock.json"),
      JSON.stringify({
        version: 1,
        skills: { alpha: { source: "new/repo" }, beta: { source: "new/repo" } },
      })
    );
    commitReplacement(handle);

    finishReplacement(handle);

    expect(body("active", "alpha")).toBe("new alpha");
    expect(linked("alpha")).toBe(true);
    expect(body("active", "beta")).toBeNull();
    expect(body("archive", "beta")).toBe("new beta");
    expect(linked("beta")).toBe(false);
    const cli = readJsonFile(dir("cli-lock.json"));
    expect(Object.keys(cli.skills)).toEqual(["alpha"]);
    const stash = readJsonFile(dir("archive", ".cli-lock-stash.json"));
    expect(stash.beta).toEqual({ source: "new/repo" });
    expect(existsSync(handle.dir)).toBe(false);
  });
});

describe("recoverPendingReplacements", () => {
  test("commit 前に止まった置き換えは巻き戻す", () => {
    place("active", "alpha", "old alpha");
    const handle = setAsideForReplacement(["alpha"]);
    place("active", "alpha", "half-installed alpha");

    expect(recoverPendingReplacements()).toBe("");

    expect(body("active", "alpha")).toBe("old alpha");
    expect(linked("alpha")).toBe(true);
    expect(readJsonFile(dir("skills.lock.json")).external.alpha).toEqual({
      source: "old/repo",
      sourceUrl: "x",
      skillPath: "a",
    });
    expect(existsSync(handle.dir)).toBe(false);
  });

  test("退避の途中で止まっていても、まだ動かしていない既存は捨てない", () => {
    place("active", "alpha", "old alpha");
    place("archive", "beta", "old beta");
    const handle = setAsideForReplacement(["alpha", "beta"]);
    // beta を退避する前に落ちた状態を作る。
    renameSync(join(handle.dir, "beta"), dir("archive", "beta"));

    recoverPendingReplacements();

    expect(body("active", "alpha")).toBe("old alpha");
    expect(body("archive", "beta")).toBe("old beta");
  });

  test("commit 後に止まった置き換えは後始末を続ける", () => {
    place("archive", "beta", "old beta");
    const handle = setAsideForReplacement(["beta"]);
    place("active", "beta", "new beta");
    commitReplacement(handle);

    recoverPendingReplacements();

    expect(body("active", "beta")).toBeNull();
    expect(body("archive", "beta")).toBe("new beta");
    expect(existsSync(handle.dir)).toBe(false);
  });

  test("戻し先が埋まっていれば上書きせず、退避分を残して警告する", () => {
    place("archive", "beta", "old beta");
    const handle = setAsideForReplacement(["beta"]);
    place("archive", "beta", "someone else");

    expect(recoverPendingReplacements()).toContain("beta");

    expect(body("archive", "beta")).toBe("someone else");
    expect(readFileSync(join(handle.dir, "beta", "SKILL.md"), "utf8")).toBe(
      "old beta"
    );
  });

  test("不正な name や state を含む journal は復旧せず警告だけ返す", () => {
    place("active", "keep", "untouched");
    const tamperedDir = dir("archive", ".replace", "r-tampered");
    mkdirSync(tamperedDir, { recursive: true });
    writeFileSync(
      join(tamperedDir, "journal.json"),
      JSON.stringify({
        version: 1,
        phase: "prepared",
        rows: [
          {
            name: "../active/keep",
            state: "active",
            lockEntry: null,
            cliLockEntry: null,
          },
        ],
      })
    );

    expect(recoverPendingReplacements()).toContain("r-tampered");
    expect(body("active", "keep")).toBe("untouched");
  });
});

describe("replaceWhileInstalling", () => {
  test("install が済めば commit して後始末まで進める", async () => {
    place("archive", "beta", "old beta");

    const [result, warning] = await replaceWhileInstalling(
      ["beta"],
      async () => {
        place("active", "beta", "new beta");
        return 1;
      }
    );

    expect([result, warning]).toEqual([1, ""]);
    expect(body("archive", "beta")).toBe("new beta");
    expect(existsSync(dir("archive", ".replace"))).toBe(true);
    expect(readdirSync(dir("archive", ".replace"))).toEqual([]);
  });

  test("install が投げたら巻き戻してから同じエラーを投げ直す", async () => {
    place("active", "alpha", "old alpha");

    await expect(
      replaceWhileInstalling(["alpha"], async () => {
        place("active", "alpha", "half alpha");
        throw new Error("install failed");
      })
    ).rejects.toThrow("install failed");

    expect(body("active", "alpha")).toBe("old alpha");
    expect(linked("alpha")).toBe(true);
    expect(readdirSync(dir("archive", ".replace"))).toEqual([]);
  });
});

describe("installExternalSelection", () => {
  test("Off の既存は install せず、lock の取得元だけ付け替える", async () => {
    const marker = dir("install-ran");
    writeFileSync(dir("add-stub"), `#!/bin/sh\ntouch '${marker}'\n`);
    chmodSync(dir("add-stub"), 0o755);
    setEnv("MY_SKILLS_ADD_SCRIPT", dir("add-stub"));
    setEnv("MY_SKILLS_IGNORE_FILE", dir("ignore.json"));
    const candidate = { name: "beta", path: "skills/beta/SKILL.md" };

    const [unignored, warning] = await installExternalSelection("new/repo", [
      {
        candidate,
        upstreamName: "beta",
        deployName: "beta",
        conflict: "Skill name already used by old/repo: beta",
        replaces: { source: "old/repo" },
      },
    ]);

    expect([unignored, warning]).toEqual([0, ""]);
    expect(existsSync(marker)).toBe(false);
    const lock = readJsonFile(dir("skills.lock.json"));
    expect(lock.external.beta).toEqual({
      source: "new/repo",
      sourceUrl: "https://github.com/new/repo.git",
      skillPath: "skills/beta/SKILL.md",
    });
    expect(lock.external.alpha.source).toBe("old/repo");
    expect(body("active", "beta")).toBeNull();
  });

  test("取り込んだ skill を ignore から外し、その件数を返す", async () => {
    writeFileSync(dir("add-stub"), "#!/bin/sh\n");
    chmodSync(dir("add-stub"), 0o755);
    setEnv("MY_SKILLS_ADD_SCRIPT", dir("add-stub"));
    setEnv("MY_SKILLS_IGNORE_FILE", dir("ignore.json"));
    writeFileSync(
      dir("ignore.json"),
      JSON.stringify({ ignore: ["alpha", "beta", "other"] })
    );
    place("active", "alpha", "old alpha");
    const selection = resolveSelectedExternalSkills(
      loadLock(),
      "old/repo",
      new Set(["alpha", "beta"]),
      ["alpha", "beta"].map((name) => ({ name, path: `${name}/SKILL.md` }))
    );

    place("active", "beta", "old beta");
    expect(await installExternalSelection("old/repo", selection)).toEqual([
      2,
      "",
    ]);

    expect(readJsonFile(dir("ignore.json")).ignore).toEqual(["other"]);
  });

  test("新しい skill だけを取り込んでも ignore から外し、その件数を返す", async () => {
    writeFileSync(
      dir("add-stub"),
      `#!/bin/sh\nmkdir '${dir("active", "gamma")}'\n`
    );
    chmodSync(dir("add-stub"), 0o755);
    setEnv("MY_SKILLS_ADD_SCRIPT", dir("add-stub"));
    setEnv("MY_SKILLS_IGNORE_FILE", dir("ignore.json"));
    writeFileSync(
      dir("ignore.json"),
      JSON.stringify({ ignore: ["gamma", "other"] })
    );
    const candidate = { name: "gamma", path: "gamma/SKILL.md" };

    expect(
      await installExternalSelection("new/repo", [
        { candidate, upstreamName: "gamma", deployName: "gamma" },
      ])
    ).toEqual([1, ""]);

    expect(readJsonFile(dir("ignore.json")).ignore).toEqual(["other"]);
  });
});

describe("installExternalSelection の失敗", () => {
  const candidates = ["alpha", "beta", "delta", "gamma", "X MCP guide"].map(
    (name) => ({
      name,
      path: `skills/${name}/SKILL.md`,
    })
  );

  function stubInstaller(script: string): void {
    writeFileSync(
      dir("add-stub"),
      `#!/bin/bash
ACTIVE='${dir("active")}'
CLAUDE='${dir("claude-skills")}'
CLI_LOCK='${dir("cli-lock.json")}'
put() { mkdir -p "$ACTIVE/$1" && printf '%s' "$2" > "$ACTIVE/$1/SKILL.md"; }
${script}
`
    );
    chmodSync(dir("add-stub"), 0o755);
    setEnv("MY_SKILLS_ADD_SCRIPT", dir("add-stub"));
    setEnv("MY_SKILLS_IGNORE_FILE", dir("ignore.json"));
  }

  function importFrom(source: string, names: string[], replace: string[] = []) {
    return installExternalSelection(
      source,
      resolveSelectedExternalSkills(
        loadLock(),
        source,
        new Set(names),
        candidates,
        new Set(replace)
      )
    );
  }

  function installedState() {
    const files = ["active", "archive", "claude-skills", "gemini-skills"]
      .flatMap((base) =>
        readdirSync(dir(base), { recursive: true, withFileTypes: true }).map(
          (entry) => join(entry.parentPath, entry.name)
        )
      )
      .filter((path) => path !== dir("archive", ".replace"))
      .sort()
      .map((path) => {
        const stat = lstatSync(path);
        if (stat.isSymbolicLink()) return [path, readlinkSync(path)];
        return [path, stat.isFile() ? readFileSync(path, "utf8") : null];
      });
    return {
      files: Object.fromEntries(files),
      lock: readJsonFile(dir("skills.lock.json")),
      cliLock: readJsonFile(dir("cli-lock.json")),
    };
  }

  const writeNothing = "exit 1";
  const overwriteInstalled = `put alpha 'half alpha'
rm "$ACTIVE/alpha/notes.md"
touch "$ACTIVE/alpha/extra.md"
printf '{"version":1,"skills":{"alpha":{"source":"old/repo","skillFolderHash":"new"}}}' > "$CLI_LOCK"
exit 1`;
  const writePartOfNew = `put gamma 'half gamma'
ln -s "$ACTIVE/gamma" "$CLAUDE/gamma"
printf '{"version":1,"skills":{"alpha":{"source":"old/repo"},"gamma":{"source":"old/repo"}}}' > "$CLI_LOCK"
exit 1`;
  const skipNewButSucceed = "exit 0";

  for (const [label, script] of Object.entries({
    何も書かずに失敗: writeNothing,
    導入済みを上書きした後に失敗: overwriteInstalled,
    未導入を一部だけ書いた後に失敗: writePartOfNew,
    "0 で終わったが未導入が入っていない": skipNewButSucceed,
  })) {
    test(`${label}: Active の導入済みは前と同じまま、未導入は残らない`, async () => {
      place("active", "alpha", "old alpha");
      writeFileSync(dir("active", "alpha", "notes.md"), "notes");
      stubInstaller(script);
      const before = installedState();

      await expect(
        importFrom("old/repo", ["alpha", "gamma"])
      ).rejects.toThrow();

      expect(installedState()).toEqual(before);
      expect(readdirSync(dir("archive", ".replace"))).toEqual([]);
    });

    test(`${label}: Archive と Off の導入済みも前と同じまま`, async () => {
      place("archive", "alpha", "old alpha");
      writeFileSync(dir("archive", "alpha", "notes.md"), "notes");
      stubInstaller(`mkdir -p "$ACTIVE/alpha" && touch "$ACTIVE/alpha/notes.md"
put beta 'half beta'
${script}`);
      const before = installedState();

      await expect(
        importFrom("old/repo", ["alpha", "beta", "gamma"])
      ).rejects.toThrow();

      expect(installedState()).toEqual(before);
    });
  }

  test("管理に登録していない手元の skill も、同じ取り込み元なら残る", async () => {
    place("active", "delta", "old delta");
    writeFileSync(
      dir("cli-lock.json"),
      JSON.stringify({ version: 1, skills: { delta: { source: "old/repo" } } })
    );
    stubInstaller(writeNothing);
    const before = installedState();

    await expect(importFrom("old/repo", ["delta", "gamma"])).rejects.toThrow();

    expect(installedState()).toEqual(before);
  });

  test("Off の導入済みに、取り込みが別の key で足した CLI の登録も残らない", async () => {
    const lock = JSON.parse(LOCK);
    lock.external["x-mcp-guide"] = {
      source: "old/repo",
      sourceUrl: "x",
      skillPath: "skills/guide/SKILL.md",
      installSkill: "X MCP guide",
    };
    writeFileSync(dir("skills.lock.json"), JSON.stringify(lock));
    stubInstaller(`put x-mcp-guide 'half guide'
printf '{"version":1,"skills":{"alpha":{"source":"old/repo"},"X MCP guide":{"source":"old/repo"}}}' > "$CLI_LOCK"
exit 1`);
    const before = installedState();

    await expect(
      importFrom("old/repo", ["x-mcp-guide", "gamma"])
    ).rejects.toThrow();

    expect(installedState()).toEqual(before);
  });

  test("Active と Archive の両方にある導入済みは、両方とも残る", async () => {
    place("active", "alpha", "active alpha");
    place("archive", "alpha", "archived alpha");
    stubInstaller(overwriteInstalled);
    const before = installedState();

    await expect(importFrom("old/repo", ["alpha", "gamma"])).rejects.toThrow();

    expect(installedState()).toEqual(before);
  });

  test("Custom と別の取り込み元の置き換えに混ぜても、すべて前と同じまま", async () => {
    setEnv("MY_SKILLS_CATALOG_DIR", dir("catalog"));
    mkdirSync(dir("catalog", "skills", "gamma"), { recursive: true });
    writeFileSync(dir("catalog", "skills", "gamma", "SKILL.md"), "source");
    const lock = JSON.parse(LOCK);
    lock.custom.skills.gamma = {
      repoPath: "skills/gamma",
      category: "engineering",
    };
    lock.external.beta.source = "else/repo";
    writeFileSync(dir("skills.lock.json"), JSON.stringify(lock));
    place("active", "alpha", "old alpha");
    place("active", "beta", "old beta");
    place("archive", "gamma", "old gamma");
    stubInstaller(`put alpha 'half alpha'
put beta 'half beta'
put gamma 'half gamma'
put delta 'half delta'
exit 1`);
    const before = installedState();

    await expect(
      importFrom(
        "old/repo",
        ["alpha", "beta", "gamma", "delta"],
        ["beta", "gamma"]
      )
    ).rejects.toThrow();

    expect(installedState()).toEqual(before);
    expect(
      readFileSync(dir("catalog", "skills", "gamma", "SKILL.md"), "utf8")
    ).toBe("source");
  });

  test("途中でサーバーが落ちても、起動時に導入済みを前の状態へ戻す", () => {
    place("active", "alpha", "old alpha");
    const before = installedState();
    setAsideForReplacement([], ["alpha", "beta"]);
    writeFileSync(dir("active", "alpha", "SKILL.md"), "half alpha");
    place("active", "beta", "half beta");

    expect(recoverPendingReplacements()).toBe("");

    expect(installedState()).toEqual(before);
    expect(recoverPendingReplacements()).toBe("");
    expect(installedState()).toEqual(before);
  });

  test("写しを取っている途中で落ちていれば、起動時に元の実体へ触らない", () => {
    place("active", "alpha", "old alpha");
    const before = installedState();
    const handle = setAsideForReplacement([], ["alpha"]);
    renameSync(
      join(handle.dir, ".kept", "active", "alpha"),
      join(handle.dir, ".kept", "active", "alpha.tmp")
    );
    writeFileSync(
      join(handle.dir, ".kept", "active", "alpha.tmp", "SKILL.md"),
      "cut off"
    );

    expect(recoverPendingReplacements()).toBe("");

    expect(installedState()).toEqual(before);
  });

  test("置き換えの戻し先が埋まっていても導入済みは戻り、起動時に戻し直さない", () => {
    place("active", "alpha", "old alpha");
    place("archive", "beta", "old beta");
    setAsideForReplacement(["beta"], ["alpha"]);
    writeFileSync(dir("active", "alpha", "SKILL.md"), "half alpha");
    place("archive", "beta", "someone else");

    expect(recoverPendingReplacements()).toContain("beta");
    expect(body("active", "alpha")).toBe("old alpha");

    writeFileSync(dir("active", "alpha", "SKILL.md"), "edited later");
    recoverPendingReplacements();
    expect(body("active", "alpha")).toBe("edited later");
  });

  test.each([
    ["退避所の後始末", "*/.replace/*"],
    ["ほかの導入済みの戻し", "*/active/beta"],
  ])(
    "%sに失敗しても、戻し終えた導入済みのその後の配置を起動時に変えない",
    (_label, untrashable) => {
      place("archive", "alpha", "old alpha");
      place("active", "beta", "old beta");
      const handle = setAsideForReplacement([], ["alpha", "beta"]);
      const trashStub = readFileSync(dir("trash-stub"), "utf8");
      writeFileSync(
        dir("trash-stub"),
        `#!/bin/bash\ncase "$1" in ${untrashable}) exit 1;; esac\nrm -rf -- "$@"\n`
      );
      expect(rollbackReplacement(handle)).toContain("trash failed");
      writeFileSync(dir("trash-stub"), trashStub);
      renameSync(dir("archive", "alpha"), dir("active", "alpha"));

      expect(recoverPendingReplacements()).toBe("");

      expect(body("active", "alpha")).toBe("old alpha");
      expect(body("active", "beta")).toBe("old beta");
      expect(readdirSync(dir("archive", ".replace"))).toEqual([]);
    }
  );

  const failTrashOf = (pattern: string) =>
    writeFileSync(
      dir("trash-stub"),
      `#!/bin/bash\ncase "$1" in ${pattern}) exit 1;; esac\nrm -rf -- "$@"\n`
    );

  test("journal も退避所も片付けられなかった後の復旧は、導入済みのその後の配置を変えない", () => {
    place("active", "alpha", "old alpha");
    place("archive", "beta", "old beta");
    const handle = setAsideForReplacement([], ["alpha", "beta", "delta"]);
    const blocker = join(handle.dir, "journal.json.tmp");
    mkdirSync(blocker);
    failTrashOf("*/.replace/*");
    expect(rollbackReplacement(handle)).toContain("trash failed");
    failTrashOf("nothing");
    rmSync(blocker, { recursive: true });
    renameSync(dir("archive", "beta"), dir("active", "beta"));
    place("active", "delta", "installed later");

    expect(recoverPendingReplacements()).toBe("");

    expect(body("active", "alpha")).toBe("old alpha");
    expect(body("active", "beta")).toBe("old beta");
    expect(body("active", "delta")).toBe("installed later");
    expect(readdirSync(dir("archive", ".replace"))).toEqual([]);
  });

  test("Off の導入済みが入りかけていれば、起動時の復旧で捨てる", () => {
    const before = installedState();
    setAsideForReplacement([], ["beta"]);
    place("active", "beta", "half beta");

    expect(recoverPendingReplacements()).toBe("");

    expect(installedState()).toEqual(before);
  });

  test("写しの印が無い古い journal でも、Off の導入済みの入りかけを捨てる", () => {
    const before = installedState();
    const handle = setAsideForReplacement([], ["beta"]);
    const path = join(handle.dir, "journal.json");
    const { startedAt: _, ...old } = readJsonFile(path);
    writeFileSync(path, JSON.stringify(old));
    rmSync(join(handle.dir, "steps"), { recursive: true });
    rmSync(join(handle.dir, ".kept"), { recursive: true, force: true });
    place("active", "beta", "half beta");

    expect(recoverPendingReplacements()).toBe("");

    expect(installedState()).toEqual(before);
  });

  test("Off の印を消せなくても、後から有効化した skill を起動時に捨てない", () => {
    const handle = setAsideForReplacement([], ["beta"]);
    const marks = join(handle.dir, "steps", "beta");
    chmodSync(marks, 0o555);
    failTrashOf("*/.replace/*");
    const warning = rollbackReplacement(handle);
    chmodSync(marks, 0o755);
    failTrashOf("nothing");
    place("active", "beta", "installed later");

    expect(warning).toContain("trash failed");
    expect(recoverPendingReplacements()).toBe("");

    expect(body("active", "beta")).toBe("installed later");
  });

  test.each([
    ["保存できる", false],
    ["保存できない", true],
  ])(
    "両方の lock を保存できなければ、CLI の登録も起動時に戻す（journal は%s）",
    (_label, journalBlocked) => {
      place("active", "alpha", "old alpha");
      const handle = setAsideForReplacement(["alpha"]);
      const cliLock = '{"version":1,"skills":{"alpha":{"source":"new/repo"}}}';
      writeFileSync(dir("cli-lock.json"), cliLock);
      const blocker = join(handle.dir, "journal.json.tmp");
      if (journalBlocked) mkdirSync(blocker);
      chmodSync(sandbox, 0o555);
      chmodSync(dir("cli-lock.json"), 0o444);
      rollbackReplacement(handle);
      chmodSync(sandbox, 0o755);
      chmodSync(dir("cli-lock.json"), 0o644);
      rmSync(blocker, { recursive: true, force: true });
      expect(readFileSync(dir("cli-lock.json"), "utf8")).toBe(cliLock);

      expect(recoverPendingReplacements()).toBe("");

      expect(readJsonFile(dir("cli-lock.json"))).toEqual(JSON.parse(CLI_LOCK));
      expect(readJsonFile(dir("skills.lock.json"))).toEqual(JSON.parse(LOCK));
    }
  );

  test("導入済みの CLI の登録も、両方の lock を保存できなければ起動時に戻す", () => {
    place("active", "alpha", "old alpha");
    const handle = setAsideForReplacement([], ["alpha"]);
    writeFileSync(
      dir("cli-lock.json"),
      '{"version":1,"skills":{"alpha":{"source":"old/repo","skillFolderHash":"new"}}}'
    );
    chmodSync(sandbox, 0o555);
    chmodSync(dir("cli-lock.json"), 0o444);
    rollbackReplacement(handle);
    chmodSync(sandbox, 0o755);
    chmodSync(dir("cli-lock.json"), 0o644);

    expect(recoverPendingReplacements()).toBe("");

    expect(readJsonFile(dir("cli-lock.json"))).toEqual(JSON.parse(CLI_LOCK));
  });

  test("確定を保存できなければ、失敗として返して Archive の置き換えをその場で元へ戻す", async () => {
    place("archive", "beta", "old beta");
    const before = installedState();
    stubInstaller(`put beta 'new beta'
for stash in '${dir("archive", ".replace")}'/r-*; do rm "$stash/commit.json"; done`);

    await expect(importFrom("new/repo", ["beta"], ["beta"])).rejects.toThrow(
      "ENOENT"
    );

    expect(installedState()).toEqual(before);
    expect(recoverPendingReplacements()).toBe("");
    expect(installedState()).toEqual(before);
  });

  describe("別の取り込み元からの置き換えに失敗し、journal も保存できないとき", () => {
    function unblockJournals(): void {
      for (const stash of readdirSync(dir("archive", ".replace")))
        rmSync(dir("archive", ".replace", stash, "journal.json.tmp"), {
          recursive: true,
          force: true,
        });
    }

    async function failToReplace(): Promise<void> {
      stubInstaller(`put alpha 'half alpha'
put beta 'half beta'
for stash in '${dir("archive", ".replace")}'/r-*; do mkdir "$stash/journal.json.tmp"; done
exit 1`);
      await expect(
        importFrom("new/repo", ["alpha", "beta"], ["alpha", "beta"])
      ).rejects.toThrow();
    }

    beforeEach(() => {
      place("active", "alpha", "old alpha");
      place("active", "beta", "old beta");
    });

    test("どの skill の中身も、その場で元の版に戻る", async () => {
      const before = installedState().files;

      await failToReplace();

      expect(body("active", "alpha")).toBe("old alpha");
      expect(body("active", "beta")).toBe("old beta");
      expect(installedState().files).toMatchObject(before);
    });

    test("置き換えた skill の登録が、その場で Inventory Lock に戻る", async () => {
      await failToReplace();

      expect(readJsonFile(dir("skills.lock.json"))).toEqual(JSON.parse(LOCK));
    });

    test("やり直しが成功すれば、起動時の復旧の後も新しい版と登録のまま", async () => {
      await failToReplace();
      stubInstaller("put alpha 'new alpha'\nput beta 'new beta'");
      await importFrom("new/repo", ["alpha", "beta"], ["alpha", "beta"]);
      unblockJournals();

      recoverPendingReplacements();

      expect(body("active", "alpha")).toBe("new alpha");
      expect(body("active", "beta")).toBe("new beta");
      const { external } = readJsonFile(dir("skills.lock.json"));
      expect([external.alpha.source, external.beta.source]).toEqual([
        "new/repo",
        "new/repo",
      ]);
    });

    test("退避所も捨てられなくても、やり直した新しい版と登録を起動時に変えない", async () => {
      failTrashOf("*/.replace/*");
      await failToReplace();
      failTrashOf("nothing");
      stubInstaller("put alpha 'new alpha'\nput beta 'new beta'");
      await importFrom("new/repo", ["alpha", "beta"], ["alpha", "beta"]);
      unblockJournals();
      const lock = readJsonFile(dir("skills.lock.json"));

      expect(recoverPendingReplacements()).toBe("");

      expect(body("active", "alpha")).toBe("new alpha");
      expect(body("active", "beta")).toBe("new beta");
      expect(readJsonFile(dir("skills.lock.json"))).toEqual(lock);
      expect(readdirSync(dir("archive", ".replace"))).toEqual([]);
    });

    test("Inventory Lock も保存できなければ中身だけ戻し、登録は起動時に戻す", async () => {
      const handle = setAsideForReplacement(["alpha", "beta"]);
      place("active", "beta", "half beta");
      mkdirSync(join(handle.dir, "journal.json.tmp"));
      chmodSync(sandbox, 0o555);
      const warning = rollbackReplacement(handle);
      chmodSync(sandbox, 0o755);

      expect(warning).toContain("EACCES");
      expect(body("active", "alpha")).toBe("old alpha");
      expect(body("active", "beta")).toBe("old beta");

      unblockJournals();
      writeFileSync(dir("active", "beta", "SKILL.md"), "edited later");
      expect(recoverPendingReplacements()).toBe("");
      expect(readJsonFile(dir("skills.lock.json"))).toEqual(JSON.parse(LOCK));
      expect(body("active", "beta")).toBe("edited later");
    });

    test("取り込みが成功していれば、起動時に古い版へ戻さない", async () => {
      stubInstaller(`put alpha 'new alpha'
for stash in '${dir("archive", ".replace")}'/r-*; do mkdir "$stash/journal.json.tmp"; done`);

      expect(await importFrom("new/repo", ["alpha"], ["alpha"])).toEqual([
        0,
        "",
      ]);
      unblockJournals();
      expect(recoverPendingReplacements()).toBe("");

      expect(body("active", "alpha")).toBe("new alpha");
      const { external } = readJsonFile(dir("skills.lock.json"));
      expect(external.alpha.source).toBe("new/repo");
    });
  });

  test("失敗の後に同じ選択でやり直すと、導入済みを残したまま未導入が入る", async () => {
    place("active", "alpha", "old alpha");
    stubInstaller(overwriteInstalled);
    await expect(importFrom("old/repo", ["alpha", "gamma"])).rejects.toThrow();

    stubInstaller("put gamma 'new gamma'");
    expect(await importFrom("old/repo", ["alpha", "gamma"])).toEqual([0, ""]);

    expect(body("active", "alpha")).toBe("old alpha");
    expect(body("active", "gamma")).toBe("new gamma");
    expect([linked("alpha"), linked("gamma")]).toEqual([true, true]);
    const { external } = readJsonFile(dir("skills.lock.json"));
    expect(external.alpha).toEqual(JSON.parse(LOCK).external.alpha);
    expect(external.gamma.source).toBe("old/repo");
    expect(readdirSync(dir("archive", ".replace"))).toEqual([]);
  });
});

describe("片付けが残った後の復旧", () => {
  const external = () => readJsonFile(dir("skills.lock.json")).external;
  const cliRegistered = () => readJsonFile(dir("cli-lock.json")).skills;

  function editLock(edit: (lock: ReturnType<typeof loadLock>) => void): void {
    const lock = loadLock();
    edit(lock);
    writeFileSync(dir("skills.lock.json"), JSON.stringify(lock));
  }

  /** CLI の lock だけを、保存できない場所に置き換えられるようにする。 */
  function useSeparateCliLock(): void {
    mkdirSync(dir("cli"));
    writeFileSync(dir("cli", "lock.json"), CLI_LOCK);
    setEnv("MY_SKILLS_GLOBAL_LOCK_FILE", dir("cli", "lock.json"));
  }

  function whileReadOnly<T>(path: string, run: () => T): T {
    chmodSync(path, 0o555);
    try {
      return run();
    } finally {
      if (existsSync(path)) chmodSync(path, 0o755);
    }
  }

  test("失敗の後に同じ名前を Custom として登録していれば、古い登録を戻さない", () => {
    place("active", "alpha", "old alpha");
    const handle = setAsideForReplacement(["alpha"]);
    writeFileSync(dir("cli-lock.json"), '{"version":1,"skills":{}}');
    whileReadOnly(sandbox, () => rollbackReplacement(handle));
    editLock((lock) => {
      lock.custom = {
        repo: "me/catalog",
        skills: { alpha: { category: "x", repoPath: "skills/alpha" } },
      };
    });

    expect(recoverPendingReplacements()).toBe("");

    expect(external().alpha).toBeUndefined();
    expect(cliRegistered()).toEqual({});
  });

  test("CLI の登録だけが残った後に登録を外していれば、CLI の登録も戻さない", () => {
    useSeparateCliLock();
    place("active", "alpha", "old alpha");
    const handle = setAsideForReplacement(["alpha"]);
    writeFileSync(dir("cli", "lock.json"), '{"version":1,"skills":{}}');
    whileReadOnly(dir("cli"), () => rollbackReplacement(handle));
    expect(external().alpha.source).toBe("old/repo");
    editLock((lock) => delete lock.external?.alpha);

    expect(recoverPendingReplacements()).toBe("");

    expect(readJsonFile(dir("cli", "lock.json")).skills).toEqual({});
  });

  test("Archive へ移した後に利用者が有効化していれば、CLI の登録を外さない", () => {
    useSeparateCliLock();
    place("archive", "alpha", "old alpha");
    const handle = setAsideForReplacement(["alpha"]);
    place("active", "alpha", "new alpha");
    commitReplacement(handle);
    expect(whileReadOnly(dir("cli"), () => finishReplacement(handle))).not.toBe(
      ""
    );
    renameSync(dir("archive", "alpha"), dir("active", "alpha"));

    expect(recoverPendingReplacements()).toBe("");

    expect(body("active", "alpha")).toBe("new alpha");
    expect(readJsonFile(dir("cli", "lock.json")).skills.alpha).toBeDefined();
  });

  test("続けて 2 回落ちても、最初の取り込みの前の版に戻る", () => {
    place("active", "alpha", "old alpha");
    setAsideForReplacement(["alpha"]);
    place("active", "alpha", "first half");
    setAsideForReplacement(["alpha"]);
    place("active", "alpha", "second half");

    expect(recoverPendingReplacements()).toBe("");

    expect(body("active", "alpha")).toBe("old alpha");
    expect(external()).toEqual(JSON.parse(LOCK).external);
  });

  test("落ちた取り込みの後に成功した取り込みがあれば、その版のまま", () => {
    place("active", "alpha", "old alpha");
    setAsideForReplacement(["alpha"]);
    place("active", "alpha", "half alpha");
    const succeeded = setAsideForReplacement(["alpha"]);
    place("active", "alpha", "new alpha");
    editLock((lock) => {
      (lock.external ??= {}).alpha = {
        source: "new/repo",
        sourceUrl: "https://github.com/new/repo.git",
        skillPath: "skills/alpha/SKILL.md",
      };
    });
    commitReplacement(succeeded);

    expect(recoverPendingReplacements()).toBe("");

    expect(body("active", "alpha")).toBe("new alpha");
    expect(external().alpha.source).toBe("new/repo");
    expect(readdirSync(dir("archive", ".replace"))).toEqual([]);
  });

  test("時計が戻っても、後から始めた取り込みを新しいものとして扱う", () => {
    place("active", "alpha", "old alpha");
    const first = setAsideForReplacement(["alpha"]);
    const clock = spyOn(Date, "now").mockReturnValue(first.startedAt - 1000);
    try {
      expect(setAsideForReplacement([]).startedAt).toBeGreaterThan(
        first.startedAt
      );
    } finally {
      clock.mockRestore();
    }
  });

  test("成功した取り込みの後始末は、その後に失敗した取り込みの戻し残りを消さない", () => {
    place("active", "alpha", "old alpha");
    commitReplacement(setAsideForReplacement(["alpha"]));
    place("active", "alpha", "new alpha");
    const failed = setAsideForReplacement(["alpha"]);
    mkdirSync(dir("active", "alpha"));
    whileReadOnly(dir("active"), () => recoverPendingReplacements());
    expect(existsSync(failed.dir)).toBe(true);

    expect(recoverPendingReplacements()).toBe("");

    expect(body("active", "alpha")).toBe("new alpha");
  });

  test("戻し残りがある名前を新しく入れ直せば、起動時に古い版へ戻さない", async () => {
    place("active", "alpha", "old alpha");
    setAsideForReplacement(["alpha"]);
    writeFileSync(
      dir("add-stub"),
      `#!/bin/sh\nmkdir '${dir("active", "alpha")}'\necho reinstalled > '${dir("active", "alpha", "SKILL.md")}'\n`
    );
    chmodSync(dir("add-stub"), 0o755);
    setEnv("MY_SKILLS_ADD_SCRIPT", dir("add-stub"));
    setEnv("MY_SKILLS_IGNORE_FILE", dir("ignore.json"));
    const candidate = { name: "alpha", path: "skills/alpha/SKILL.md" };
    await installExternalSelection("new/repo", [
      { candidate, upstreamName: "alpha", deployName: "alpha" },
    ]);

    expect(recoverPendingReplacements()).toBe("");

    expect(body("active", "alpha")).toBe("reinstalled\n");
    expect(external().alpha.source).toBe("new/repo");
  });

  test("成功した取り込みの退避所が消えた後も、ほかの skill が残る古い退避所から古い版へ戻さない", () => {
    place("active", "alpha", "old alpha");
    place("active", "beta", "old beta");
    setAsideForReplacement(["alpha", "beta"]);
    place("active", "alpha", "half alpha");
    const succeeded = setAsideForReplacement(["alpha"]);
    place("active", "alpha", "new alpha");
    commitReplacement(succeeded);
    expect(finishReplacement(succeeded)).toBe("");
    expect(existsSync(succeeded.dir)).toBe(false);

    expect(recoverPendingReplacements()).toBe("");

    expect(body("active", "alpha")).toBe("new alpha");
    expect(body("active", "beta")).toBe("old beta");
    expect(readdirSync(dir("archive", ".replace"))).toEqual([]);
  });

  test("古い退避所を取り消せなくても、成功した取り込みの版と登録を変えない", () => {
    place("active", "alpha", "old alpha");
    const failed = setAsideForReplacement(["alpha"]);
    place("active", "alpha", "half alpha");
    const succeeded = setAsideForReplacement(["alpha"]);
    place("active", "alpha", "new alpha");
    editLock((lock) => {
      (lock.external ??= {}).alpha = {
        source: "new/repo",
        sourceUrl: "https://github.com/new/repo.git",
        skillPath: "skills/alpha/SKILL.md",
      };
    });
    commitReplacement(succeeded);

    whileReadOnly(join(failed.dir, ".superseded"), () =>
      recoverPendingReplacements()
    );

    expect(body("active", "alpha")).toBe("new alpha");
    expect(external().alpha.source).toBe("new/repo");
    expect(recoverPendingReplacements()).toBe("");
    expect(body("active", "alpha")).toBe("new alpha");
    expect(readdirSync(dir("archive", ".replace"))).toEqual([]);
  });

  test("写しを戻した直後に落ちた導入済みを利用者が有効化していれば、捨てない", () => {
    place("archive", "alpha", "old alpha");
    const handle = setAsideForReplacement([], ["alpha"]);
    rmSync(join(handle.dir, ".kept", "archive", "alpha"), { recursive: true });
    renameSync(dir("archive", "alpha"), dir("active", "alpha"));

    expect(recoverPendingReplacements()).toBe("");

    expect(body("active", "alpha")).toBe("old alpha");
  });

  test("Archive へ移し終えていれば、その後に利用者が張ったリンクを外さない", () => {
    place("archive", "alpha", "old alpha");
    const handle = setAsideForReplacement(["alpha"]);
    place("archive", "alpha", "new alpha");
    commitReplacement(handle);
    symlinkSync(dir("archive", "alpha"), dir("claude-skills", "alpha"));

    expect(recoverPendingReplacements()).toBe("");

    expect(readlinkSync(dir("claude-skills", "alpha"))).toBe(
      dir("archive", "alpha")
    );
  });

  test("準備の途中で落ちた退避所は、起動時に捨てる", () => {
    mkdirSync(dir("archive", ".replace", ".preparing-x"), { recursive: true });

    expect(recoverPendingReplacements()).toBe("");

    expect(readdirSync(dir("archive", ".replace"))).toEqual([]);
  });

  describe("アプリが置いたのではないファイルがあるとき", () => {
    const strays: Array<[string, string]> = [
      ["退避所の一覧", ""],
      ["退避所の直下", "stash"],
      ["steps の直下", "stash/steps"],
      ["steps の skill のフォルダ", "stash/steps/alpha"],
      [".kept の skill の一覧", "stash/.kept/active"],
      [".superseded の直下", "stash/.superseded"],
    ];

    function leaveStray(stash: string, where: string): string {
      const path = join(
        where.startsWith("stash")
          ? join(stash, where.slice("stash".length))
          : dir("archive", ".replace"),
        ".DS_Store"
      );
      writeFileSync(path, "finder");
      return path;
    }

    function leftInReplaceRoot(): string[] {
      return readdirSync(dir("archive", ".replace")).filter(
        (name) => name !== ".DS_Store"
      );
    }

    for (const [label, where] of strays) {
      test(`${label}: 止まった取り込みを警告なしで元へ戻す`, () => {
        place("active", "alpha", "old alpha");
        place("active", "beta", "old beta");
        const { dir: stash } = setAsideForReplacement(["beta"], ["alpha"]);
        place("active", "beta", "half beta");
        writeFileSync(dir("active", "alpha", "SKILL.md"), "half alpha");
        leaveStray(stash, where);

        expect(recoverPendingReplacements()).toBe("");

        expect(body("active", "alpha")).toBe("old alpha");
        expect(body("active", "beta")).toBe("old beta");
        expect(external().beta.source).toBe("old/repo");
        expect(leftInReplaceRoot()).toEqual([]);
      });

      test(`${label}: 確定した取り込みの後始末を警告なしで終える`, () => {
        place("active", "alpha", "same alpha");
        place("archive", "beta", "old beta");
        const handle = setAsideForReplacement(["beta"], ["alpha"]);
        place("active", "beta", "new beta");
        commitReplacement(handle);
        leaveStray(handle.dir, where);

        expect(recoverPendingReplacements()).toBe("");

        expect(body("archive", "beta")).toBe("new beta");
        expect(body("active", "beta")).toBeNull();
        expect(leftInReplaceRoot()).toEqual([]);
      });

      test(`${label}: 戻し残りがあっても、同じ skill をもう一度取り込める`, () => {
        place("active", "alpha", "old alpha");
        const { dir: stash } = setAsideForReplacement([], ["alpha"]);
        leaveStray(stash, where);

        const next = setAsideForReplacement(["alpha"]);
        place("active", "alpha", "new alpha");
        commitReplacement(next);

        expect(finishReplacement(next)).toBe("");
        expect(recoverPendingReplacements()).toBe("");
        expect(body("active", "alpha")).toBe("new alpha");
        expect(leftInReplaceRoot()).toEqual([]);
      });
    }

    test("退避所の一覧に置かれたファイルは消さない", () => {
      const { dir: stash } = setAsideForReplacement([]);
      const stray = leaveStray(stash, "");

      expect(recoverPendingReplacements()).toBe("");

      expect(readFileSync(stray, "utf8")).toBe("finder");
    });
  });

  test("記録した skill の手順を読めなければ、復旧も次の取り込みも止めて退避分を残す", () => {
    place("active", "alpha", "old alpha");
    const { dir: stash } = setAsideForReplacement(["alpha"]);
    const steps = join(stash, "steps", "alpha");
    rmSync(steps, { recursive: true });
    writeFileSync(steps, "");

    expect(() => recoverPendingReplacements()).toThrow(steps);
    expect(() => setAsideForReplacement([], [], ["alpha"])).toThrow(steps);

    expect(readFileSync(join(stash, "alpha", "SKILL.md"), "utf8")).toBe(
      "old alpha"
    );
  });

  test("記録を失った退避所は、中身を残して警告する", () => {
    place("active", "alpha", "old alpha");
    const { dir: stash } = setAsideForReplacement(["alpha"]);
    rmSync(join(stash, "journal.json"));

    expect(recoverPendingReplacements()).toContain(stash);

    expect(existsSync(join(stash, "alpha", "SKILL.md"))).toBe(true);
  });

  test("古い版が戻し終えた行は、その後に変わった登録とリンクを変えない", () => {
    place("active", "alpha", "old alpha");
    const handle = setAsideForReplacement(["alpha"]);
    const path = join(handle.dir, "journal.json");
    const { startedAt: _, ...old } = readJsonFile(path);
    old.rows[0].restored = true;
    writeFileSync(path, JSON.stringify(old));
    rmSync(join(handle.dir, "steps"), { recursive: true });
    rmSync(join(handle.dir, "alpha"), { recursive: true });
    editLock((lock) => {
      (lock.external ??= {}).alpha = {
        source: "later/repo",
        sourceUrl: "https://github.com/later/repo.git",
        skillPath: "skills/alpha/SKILL.md",
      };
    });

    expect(recoverPendingReplacements()).toBe("");

    expect(external().alpha.source).toBe("later/repo");
    expect(linked("alpha")).toBe(false);
  });
});
