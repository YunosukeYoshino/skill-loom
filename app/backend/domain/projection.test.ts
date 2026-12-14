/**
 * Projection 書き込みのテスト。移行全体で最も危険な経路なので、ADR 0006 が言う
 * 「4 か所」— Active / Archive / CLI lock / エージェント symlink 2 種 — が
 * 実際に揃って書き換わることを、1 つずつ目で見て確かめる。
 *
 * サンドボックスは `MY_SKILLS_*` で丸ごと差し替える。ここが効いていないと、
 * このテスト自身が開発者の `~/.agents` と `~/.claude` を消しにいく。
 * 差し替えの検証は config.test.ts が受け持っている。
 *
 * 削除は `MY_SKILLS_TRASH_BIN` の adapter を呼ぶ。実装は production と同じ
 * trash 経路を通しつつ、テストでは一時ディレクトリだけを確実に消す。
 */

import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ValueError } from "./errors";
import {
  externalSkillUpdateCommand,
  externalSkillStillUpdatable,
  runExternalSkillUpdate,
} from "./external";
import type { Lock } from "./inventory";
import {
  applyDeck,
  applyProjectionPlan,
  applyPresetTarget,
  applyRestoreAllPlan,
  bulkOffActive,
  deregisterFromCliLock,
  ProjectionInstallError,
  installCommands,
  installCustomFromRepo,
  installProjectDeck,
  planProjection,
  planRestoreAll,
  restorePreviousPreset,
  runSkillsCli,
  syncSkillMdName,
} from "./projection";

let sandbox: string;
const touched: string[] = [];

const lock: Lock = {
  custom: {
    repo: "owner/catalog",
    skills: {
      alpha: { repoPath: "skills/a/alpha" },
      beta: { repoPath: "skills/b/beta" },
    },
  },
  external: { ext: { source: "owner/repo" } },
};

function setEnv(name: string, value: string): void {
  touched.push(name);
  process.env[name] = value;
}

const dir = (...parts: string[]) => join(sandbox, ...parts);

/** active / archive に実体を置き、エージェント側にも symlink を張った状態を作る。 */
function install(where: "active" | "archive", ...names: string[]): void {
  for (const name of names) {
    mkdirSync(dir(where, name), { recursive: true });
    writeFileSync(dir(where, name, "SKILL.md"), `---\nname: ${name}\n---\n`);
    if (where !== "active") continue;
    for (const agent of ["claude-skills", "gemini-skills"]) {
      mkdirSync(dir(agent), { recursive: true });
      symlinkSync(dir("active", name), dir(agent, name));
    }
  }
}

function linked(name: string): boolean {
  return ["claude-skills", "gemini-skills"].some((agent) => {
    try {
      return lstatSync(dir(agent, name)).isSymbolicLink();
    } catch {
      return false;
    }
  });
}

function writeCliLock(skills: Record<string, unknown>): void {
  writeFileSync(
    dir("cli-lock.json"),
    JSON.stringify({ version: 1, skills }, null, 2)
  );
}

function readCliLock(): { version?: number; skills: Record<string, unknown> } {
  return JSON.parse(readFileSync(dir("cli-lock.json"), "utf8"));
}

beforeEach(() => {
  sandbox = mkdtempSync(join(tmpdir(), "my-skills-projection-"));
  for (const sub of [
    "active",
    "archive",
    "claude-skills",
    "gemini-skills",
    "presets",
  ]) {
    mkdirSync(join(sandbox, sub), { recursive: true });
  }
  setEnv("MY_SKILLS_ACTIVE_DIR", dir("active"));
  setEnv("MY_SKILLS_ARCHIVE_DIR", dir("archive"));
  setEnv("MY_SKILLS_CLAUDE_SKILLS_DIR", dir("claude-skills"));
  setEnv("MY_SKILLS_GEMINI_SKILLS_DIR", dir("gemini-skills"));
  setEnv("MY_SKILLS_GLOBAL_LOCK_FILE", dir("cli-lock.json"));
  setEnv("MY_SKILLS_PRESETS_DIR", dir("presets"));
  setEnv("MY_SKILLS_IGNORE_FILE", dir("ignore.json"));
  writeFileSync(
    dir("trash-stub"),
    '#!/usr/bin/env bash\nset -euo pipefail\nfor path in "$@"; do mv -- "$path" "$path.trashed"; done\n'
  );
  chmodSync(dir("trash-stub"), 0o755);
  setEnv("MY_SKILLS_TRASH_BIN", dir("trash-stub"));
});

afterEach(() => {
  for (const name of touched) delete process.env[name];
  touched.length = 0;
  rmSync(sandbox, { recursive: true, force: true });
});

describe("Projection plan", () => {
  test("active target から preview 用の plan を作る", () => {
    install("active", "alpha");
    install("archive", "beta");

    const plan = planProjection(
      { target: new Set(["alpha"]), touchArchive: true },
      lock
    );

    expect([...plan.remove]).toEqual(["beta"]);
    expect([...plan.restore]).toEqual([]);
    expect([...plan.install]).toEqual([]);
    expect([...plan.unresolved]).toEqual([]);
  });

  test("unresolved を含む plan は Projection を書き換えない", () => {
    install("active", "alpha");

    const plan = planProjection({ target: new Set(["nobody"]) }, lock);
    const outcome = applyProjectionPlan(plan, lock);

    expect(outcome.applied).toBe(false);
    expect([...outcome.unresolved]).toEqual(["nobody"]);
    expect(outcome.installFailure).toBeNull();
    expect(existsSync(dir("active", "alpha"))).toBe(true);
  });

  test("preview と同じ plan を apply できる", () => {
    install("active", "alpha");

    const plan = planProjection({ target: new Set(["alpha"]) }, lock);
    const outcome = applyProjectionPlan(plan, lock);

    expect(outcome.applied).toBe(true);
    expect([...outcome.changed]).toEqual([]);
    expect(outcome.unresolved).toEqual(new Set());
    expect(outcome.warning).toBeNull();
    expect(outcome.installFailure).toBeNull();
  });

  test("install adapter の失敗を outcome に残す", () => {
    const installLock: Lock = {
      custom: {
        skills: { missing: { repoPath: "missing-projection-source" } },
      },
    };
    const plan = planProjection({ target: new Set(["missing"]) }, installLock);
    const outcome = applyProjectionPlan(plan, installLock);

    expect(outcome.applied).toBe(false);
    expect(outcome.installFailure?.kind).toBe("install");
    expect(outcome.installFailure?.detail).toContain(
      "custom skill source not found"
    );
  });
});

describe("Off にすると 4 か所すべてから消える", () => {
  test("Active・symlink 2 種・CLI lock が揃って落ちる", () => {
    install("active", "alpha");
    writeCliLock({
      alpha: { source: "owner/repo" },
      keepme: { source: "other/repo" },
    });

    const warning = applyDeck(
      new Set(),
      new Set(),
      new Set(),
      lock,
      new Set(["alpha"])
    );

    expect(warning).toBe("");
    expect(existsSync(dir("active", "alpha"))).toBe(false);
    expect(linked("alpha")).toBe(false);
    // CLI lock は read-modify-write。他のエントリを巻き添えにしない。
    expect(Object.keys(readCliLock().skills)).toEqual(["keepme"]);
  });

  test("archive 側にある skill も実体ごと落ちる", () => {
    install("archive", "alpha");

    applyDeck(new Set(), new Set(), new Set(), lock, new Set(["alpha"]));

    expect(existsSync(dir("archive", "alpha"))).toBe(false);
  });
});

describe("Archive は実体を残す", () => {
  test("Active から Archive へ移り、symlink だけ外れる", () => {
    install("active", "alpha");
    writeCliLock({ alpha: { source: "owner/repo" } });

    applyDeck(new Set(["alpha"]), new Set(), new Set(), lock, new Set());

    expect(existsSync(dir("active", "alpha"))).toBe(false);
    expect(existsSync(dir("archive", "alpha", "SKILL.md"))).toBe(true);
    expect(linked("alpha")).toBe(false);
    // Archive も projection から抜けることなので CLI lock からは外す。
    expect(Object.keys(readCliLock().skills)).toEqual([]);
  });

  test("空白入りの上流名の CLI lock エントリも預かり、Active へ戻すと書き戻す", () => {
    install("active", "x-mcp-guide");
    const entry = {
      source: "owner/repo",
      installedAt: "2026-03-01T00:00:00.000Z",
    };
    writeCliLock({ "X MCP guide": entry });

    applyDeck(new Set(["x-mcp-guide"]), new Set(), new Set(), lock, new Set());
    expect(Object.keys(readCliLock().skills)).toEqual([]);

    applyDeck(new Set(), new Set(["x-mcp-guide"]), new Set(), lock, new Set());
    expect(readCliLock().skills).toEqual({ "X MCP guide": entry });
    expect(existsSync(dir("archive", ".cli-lock-stash.json"))).toBe(false);
  });

  test("Archive に同名が既にあれば Active 側を捨てる", () => {
    install("active", "alpha");
    install("archive", "alpha");

    applyDeck(new Set(["alpha"]), new Set(), new Set(), lock, new Set());

    expect(existsSync(dir("active", "alpha"))).toBe(false);
    expect(existsSync(dir("archive", "alpha"))).toBe(true);
  });
});

describe("Restore は Archive から戻して symlink を張り直す", () => {
  test("実体が Active へ戻り、両エージェントから相対 symlink で見える", () => {
    install("archive", "alpha");

    applyDeck(new Set(), new Set(["alpha"]), new Set(), lock, new Set());

    expect(existsSync(dir("active", "alpha", "SKILL.md"))).toBe(true);
    expect(existsSync(dir("archive", "alpha"))).toBe(false);
    for (const agent of ["claude-skills", "gemini-skills"]) {
      const link = dir(agent, "alpha");
      expect(lstatSync(link).isSymbolicLink()).toBe(true);
      // 絶対パスで張ると home を移したときに全部壊れる。
      expect(readlinkSync(link).startsWith("/")).toBe(false);
      expect(resolve(dir(agent), readlinkSync(link))).toBe(
        dir("active", "alpha")
      );
    }
  });

  test("Active に同名があれば Archive 側はそのまま残す", () => {
    install("active", "alpha");
    install("archive", "alpha");

    applyDeck(new Set(), new Set(["alpha"]), new Set(), lock, new Set());

    expect(existsSync(dir("active", "alpha"))).toBe(true);
    expect(existsSync(dir("archive", "alpha"))).toBe(true);
  });
});

describe("applyDeck external install", () => {
  test("installSkill が指定された外部スキルをインストールすると、展開名にリネームされ frontmatter が同期される", () => {
    const stub = dir("skills-add-stub");
    writeFileSync(
      stub,
      [
        "#!/usr/bin/env bash",
        "set -euo pipefail",
        'target="${MY_SKILLS_ACTIVE_DIR:-}"',
        'if [ -z "$target" ]; then target="$HOME/.agents/skills"; fi',
        "for ((i=1; i <= $#; i++)); do",
        '  if [ "${!i}" = "--skill" ]; then',
        "    j=$((i+1))",
        '    name="${!j}"',
        '    mkdir -p "$target/$name"',
        '    printf -- \'---\\nname: %s\\ndescription: fixture\\n---\\n\' "$name" > "$target/$name/SKILL.md"',
        "  fi",
        "done",
      ].join("\n")
    );
    chmodSync(stub, 0o755);
    setEnv("MY_SKILLS_ADD_BIN", stub);

    const aliasedLock: Lock = {
      external: {
        "owner--alpha": {
          source: "owner/repo",
          installSkill: "alpha",
        },
      },
    };

    applyDeck(
      new Set(),
      new Set(),
      new Set(["owner--alpha"]),
      aliasedLock,
      new Set()
    );

    // 上流名 alpha から展開名 owner--alpha にリネームされていること
    expect(existsSync(dir("active", "alpha"))).toBe(false);
    const activeMd = dir("active", "owner--alpha", "SKILL.md");
    expect(existsSync(activeMd)).toBe(true);
    expect(readFileSync(activeMd, "utf-8")).toContain("name: owner--alpha");

    // エージェントシンボリックリンクが展開名に張られていること
    expect(linked("owner--alpha")).toBe(true);
  });

  test("installSkill でリネームしても既存の上流名ディレクトリは残る", () => {
    mkdirSync(dir("active", "alpha"), { recursive: true });
    writeFileSync(
      dir("active", "alpha", "SKILL.md"),
      "---\nname: alpha\ndescription: original\n---\n"
    );
    for (const agent of ["claude-skills", "gemini-skills"]) {
      mkdirSync(dir(agent), { recursive: true });
      symlinkSync(dir("active", "alpha"), dir(agent, "alpha"));
    }

    const stub = dir("skills-add-stub");
    writeFileSync(
      stub,
      [
        "#!/usr/bin/env bash",
        "set -euo pipefail",
        'target="${MY_SKILLS_ACTIVE_DIR:-}"',
        'if [ -z "$target" ]; then target="$HOME/.agents/skills"; fi',
        "for ((i=1; i <= $#; i++)); do",
        '  if [ "${!i}" = "--skill" ]; then',
        "    j=$((i+1))",
        '    name="${!j}"',
        '    mkdir -p "$target/$name"',
        '    printf -- \'---\\nname: %s\\ndescription: incoming\\n---\\n\' "$name" > "$target/$name/SKILL.md"',
        "  fi",
        "done",
      ].join("\n")
    );
    chmodSync(stub, 0o755);
    setEnv("MY_SKILLS_ADD_BIN", stub);

    applyDeck(
      new Set(),
      new Set(),
      new Set(["owner--alpha"]),
      {
        external: {
          "owner--alpha": {
            source: "owner/repo",
            installSkill: "alpha",
          },
        },
      },
      new Set()
    );

    expect(readFileSync(dir("active", "alpha", "SKILL.md"), "utf-8")).toContain(
      "description: original"
    );
    expect(
      readFileSync(dir("active", "owner--alpha", "SKILL.md"), "utf-8")
    ).toContain("name: owner--alpha");
    expect(
      readFileSync(dir("active", "owner--alpha", "SKILL.md"), "utf-8")
    ).toContain("description: incoming");
    expect(linked("alpha")).toBe(true);
    expect(linked("owner--alpha")).toBe(true);
  });
});

describe("runExternalSkillUpdate", () => {
  /** `skills add --skill <name>` の代わりに、上流名のフォルダへ新しい内容を書く。 */
  function recordingRun(calls: string[][], description: string) {
    return (cmd: string[]) => {
      calls.push(cmd);
      const index = cmd.indexOf("--skill");
      if (index < 0) return;
      const name = cmd[index + 1] as string;
      mkdirSync(dir("active", name), { recursive: true });
      writeFileSync(
        dir("active", name, "SKILL.md"),
        `---\nname: ${name}\ndescription: ${description}\n---\n`
      );
    };
  }

  test("展開名と上流名が同じ skill は skills update に任せる", () => {
    setEnv("MY_SKILLS_UPDATE_BIN", "update-stub");
    const calls: string[][] = [];
    runExternalSkillUpdate(
      "ext",
      { external: { ext: { source: "owner/repo" } } },
      (cmd) => calls.push(cmd)
    );
    expect(calls).toEqual([
      ["update-stub", "skills@1.7.6", "update", "ext", "-g", "-y"],
    ]);
  });

  test("installSkill 付きの skill は上流名で入れ直して展開名へ置き換える", () => {
    // CLI lock は上流名 alpha で持っているので、`skills update owner--alpha` は空振りする。
    install("active", "owner--alpha");
    setEnv("MY_SKILLS_ADD_BIN", "add-stub");
    const calls: string[][] = [];

    runExternalSkillUpdate(
      "owner--alpha",
      {
        external: {
          "owner--alpha": { source: "owner/repo", installSkill: "alpha" },
        },
      },
      recordingRun(calls, "updated")
    );

    expect(calls).toHaveLength(1);
    expect(calls[0]?.slice(0, 6)).toEqual([
      "add-stub",
      "skills@1.7.6",
      "add",
      "owner/repo",
      "--skill",
      "alpha",
    ]);
    expect(existsSync(dir("active", "alpha"))).toBe(false);
    const md = readFileSync(dir("active", "owner--alpha", "SKILL.md"), "utf-8");
    expect(md).toContain("name: owner--alpha");
    expect(md).toContain("description: updated");
    expect(linked("owner--alpha")).toBe(true);
  });

  test("空白入りの上流名は上流名で入れ直し、CLI が書いたフォルダをそのまま使う", () => {
    install("active", "x-mcp-guide");
    setEnv("MY_SKILLS_ADD_BIN", "add-stub");
    const calls: string[][] = [];

    runExternalSkillUpdate(
      "x-mcp-guide",
      {
        external: {
          "x-mcp-guide": { source: "owner/repo", installSkill: "X MCP guide" },
        },
      },
      (cmd) => {
        calls.push(cmd);
        writeFileSync(
          dir("active", "x-mcp-guide", "SKILL.md"),
          "---\nname: X MCP guide\ndescription: updated\n---\n"
        );
      }
    );

    expect(calls[0]?.slice(3, 6)).toEqual([
      "owner/repo",
      "--skill",
      "X MCP guide",
    ]);
    const md = readFileSync(dir("active", "x-mcp-guide", "SKILL.md"), "utf-8");
    expect(md).toContain("name: X MCP guide");
    expect(md).toContain("description: updated");
    expect(linked("x-mcp-guide")).toBe(true);
  });

  test("入れ直した後の再確認では更新なしになる", async () => {
    // 報告された「未反映(CLI最新扱い)」はこの再確認が true を返し続けていたもの。
    install("active", "owner--alpha");
    setEnv("MY_SKILLS_ADD_BIN", "add-stub");
    const aliasedLock: Lock = {
      external: {
        "owner--alpha": {
          source: "owner/repo",
          skillPath: "skills/alpha/SKILL.md",
          installSkill: "alpha",
        },
      },
    };
    const originalFetch = globalThis.fetch;
    globalThis.fetch = mock(
      async () => new Response("---\nname: alpha\ndescription: updated\n---\n")
    ) as unknown as typeof fetch;
    try {
      expect(
        await externalSkillStillUpdatable(aliasedLock, "owner--alpha")
      ).toBe(true);
      runExternalSkillUpdate(
        "owner--alpha",
        aliasedLock,
        recordingRun([], "updated")
      );
      expect(
        await externalSkillStillUpdatable(aliasedLock, "owner--alpha")
      ).toBe(false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("表示用コマンドは実際に効く経路を指す", () => {
    setEnv("MY_SKILLS_UPDATE_BIN", "update-stub");
    const mixedLock: Lock = {
      external: {
        ext: { source: "owner/repo" },
        "owner--alpha": { source: "owner/repo", installSkill: "alpha" },
      },
    };
    expect(externalSkillUpdateCommand("ext", mixedLock)).toEqual([
      "update-stub",
      "skills@1.7.6",
      "update",
      "ext",
      "-g",
      "-y",
    ]);
    // 上流名での入れ直しは skills CLI 1 本では書けないので skill-loom 経由を案内する。
    expect(externalSkillUpdateCommand("owner--alpha", mixedLock)).toEqual([
      "skill-loom",
      "external",
      "update",
      "owner--alpha",
      "--yes",
    ]);
  });

  test("source が空なら何もせず成功扱いにしない", () => {
    install("active", "owner--alpha");
    const calls: string[][] = [];
    expect(() =>
      runExternalSkillUpdate(
        "owner--alpha",
        { external: { "owner--alpha": { source: "", installSkill: "alpha" } } },
        (cmd) => calls.push(cmd)
      )
    ).toThrow(ValueError);
    expect(calls).toEqual([]);
  });

  test("add しても上流名のフォルダができなければ失敗にし、元の skill を残す", () => {
    install("active", "owner--alpha");
    setEnv("MY_SKILLS_ADD_BIN", "add-stub");
    expect(() =>
      runExternalSkillUpdate(
        "owner--alpha",
        {
          external: {
            "owner--alpha": { source: "owner/repo", installSkill: "alpha" },
          },
        },
        () => {}
      )
    ).toThrow(ProjectionInstallError);
    expect(existsSync(dir("active", "owner--alpha", "SKILL.md"))).toBe(true);
    expect(linked("owner--alpha")).toBe(true);
  });

  test("上流名で別の skill が入っていても触らない", () => {
    install("active", "alpha", "owner--alpha");
    setEnv("MY_SKILLS_ADD_BIN", "add-stub");

    runExternalSkillUpdate(
      "owner--alpha",
      {
        external: {
          "owner--alpha": { source: "owner/repo", installSkill: "alpha" },
        },
      },
      recordingRun([], "updated")
    );

    expect(
      readFileSync(dir("active", "alpha", "SKILL.md"), "utf-8")
    ).not.toContain("updated");
    expect(linked("alpha")).toBe(true);
    expect(
      readFileSync(dir("active", "owner--alpha", "SKILL.md"), "utf-8")
    ).toContain("description: updated");
  });
});

describe("deregisterFromCliLock", () => {
  test("CLI lock が無ければ警告なし", () => {
    expect(deregisterFromCliLock(new Set(["alpha"]))).toBe("");
  });

  test("読めない形式なら警告を返し、処理は続行できる", () => {
    writeFileSync(dir("cli-lock.json"), "{ not json");
    expect(deregisterFromCliLock(new Set(["alpha"]))).toContain("読めない形式");
  });

  test("想定外の構造なら警告を返す", () => {
    writeFileSync(dir("cli-lock.json"), JSON.stringify({ skills: [] }));
    expect(deregisterFromCliLock(new Set(["alpha"]))).toContain("想定外の構造");
  });

  test("載っていない名前だけなら書き換えない", () => {
    writeCliLock({ keepme: {} });
    const before = readFileSync(dir("cli-lock.json"), "utf8");

    expect(deregisterFromCliLock(new Set(["alpha"]))).toBe("");
    expect(readFileSync(dir("cli-lock.json"), "utf8")).toBe(before);
  });

  test("空白入りの上流名 key もフォルダ名で外す", () => {
    writeCliLock({ "X MCP guide": {}, keepme: {} });
    deregisterFromCliLock(new Set(["x-mcp-guide"]));
    expect(Object.keys(readCliLock().skills)).toEqual(["keepme"]);
  });

  test("skills 以外のキーを保つ", () => {
    writeCliLock({ alpha: {} });
    deregisterFromCliLock(new Set(["alpha"]));
    expect(readCliLock().version).toBe(1);
  });
});

describe("bulkOffActive", () => {
  test("管理下の active だけを落とし、直前の状態を _last に残す", () => {
    install("active", "alpha", "ghost");
    install("archive", "beta");

    const removed = bulkOffActive(lock, true);

    // ghost は lock に載っていないので触らない。archive も対象外。
    expect([...removed].sort()).toEqual(["alpha"]);
    expect(existsSync(dir("active", "ghost"))).toBe(true);
    expect(existsSync(dir("archive", "beta"))).toBe(true);
    expect(existsSync(dir("active", "alpha"))).toBe(false);

    // _last は active 全件（未追跡の ghost も含む）と archive を記録する。
    const last = JSON.parse(readFileSync(dir("presets", "_last.json"), "utf8"));
    expect(last.skills).toEqual(["alpha", "ghost"]);
    expect(last.archive).toEqual(["beta"]);
    expect(last.updatedAt).toMatch(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/
    );
  });

  test("管理下の active が無ければ ValueError（呼び出し側が 400 にする）", () => {
    install("active", "ghost");
    expect(() => bulkOffActive(lock, true)).toThrow(ValueError);
  });
});

describe("applyPresetTarget / restorePreviousPreset", () => {
  test("当てた集合以外は off になり、直前の状態が _last に残る", () => {
    install("active", "alpha", "beta");

    applyPresetTarget(new Set(["alpha"]), lock);

    expect(existsSync(dir("active", "alpha"))).toBe(true);
    expect(existsSync(dir("active", "beta"))).toBe(false);
    // off は archive 行きではない。archive に落としていたら「消したはずのものが残る」。
    expect(existsSync(dir("archive", "beta"))).toBe(false);
    expect(linked("beta")).toBe(false);

    const last = JSON.parse(readFileSync(dir("presets", "_last.json"), "utf8"));
    expect(last.skills).toEqual(["alpha", "beta"]);
    expect(last.archive).toEqual([]);
  });

  test("unresolved があれば 1 バイトも書かずに投げる", () => {
    install("active", "alpha");

    expect(() => applyPresetTarget(new Set(["nobody"]), lock)).toThrow(
      "Unresolved: nobody"
    );
    expect(existsSync(dir("active", "alpha"))).toBe(true);
    expect(existsSync(dir("presets", "_last.json"))).toBe(false);
  });

  test("Restore は archive と未追跡の active を巻き添えにしない", () => {
    install("active", "alpha", "ghost");
    install("archive", "beta");
    writeFileSync(
      dir("presets", "_last.json"),
      JSON.stringify({
        name: "_last",
        skills: ["alpha", "beta"],
        updatedAt: "2026-01-01T00:00:00+09:00",
      })
    );

    const plan = restorePreviousPreset(lock);

    expect(existsSync(dir("active", "alpha"))).toBe(true);
    // archive にあった beta は active へ戻る。
    expect(existsSync(dir("active", "beta"))).toBe(true);
    expect(linked("beta")).toBe(true);
    // lock に載っていない ghost は Restore の対象外なので残す。
    expect(existsSync(dir("active", "ghost"))).toBe(true);
    expect([...plan.unresolved]).toEqual([]);
  });

  test("Restore は戻す前の active を _last に入れ直す（もう一度押すと元に戻る）", () => {
    install("active", "alpha");
    writeFileSync(
      dir("presets", "_last.json"),
      JSON.stringify({
        name: "_last",
        skills: [],
        updatedAt: "2026-01-01T00:00:00+09:00",
      })
    );

    restorePreviousPreset(lock);

    expect(existsSync(dir("active", "alpha"))).toBe(false);
    const swapped = JSON.parse(
      readFileSync(dir("presets", "_last.json"), "utf8")
    );
    expect(swapped.skills).toEqual(["alpha"]);
    expect(swapped.archive).toEqual([]);
  });

  test("Restore は解決できない skill を飛ばして残りを戻す", () => {
    install("archive", "alpha");
    writeFileSync(
      dir("presets", "_last.json"),
      JSON.stringify({
        name: "_last",
        skills: ["alpha", "nobody"],
        updatedAt: "2026-01-01T00:00:00+09:00",
      })
    );

    const plan = restorePreviousPreset(lock);

    expect([...plan.unresolved]).toEqual(["nobody"]);
    expect(existsSync(dir("active", "alpha"))).toBe(true);
  });

  test("_last が無ければ ValueError", () => {
    expect(() => restorePreviousPreset(lock)).toThrow(
      "No previous state saved"
    );
  });
});

describe("planRestoreAll / applyRestoreAllPlan", () => {
  const customOnly: Lock = {
    custom: {
      repo: "owner/catalog",
      skills: { alpha: { repoPath: "a" }, beta: { repoPath: "b" } },
    },
  };

  test("tracked は archive から戻し、tracked でない active は archive へ送る", () => {
    install("active", "alpha", "ghost");
    install("archive", "beta");

    const plan = planRestoreAll(customOnly);

    expect([...plan.extra]).toEqual(["ghost"]);
    expect([...plan.restore]).toEqual(["beta"]);
    expect([...plan.install]).toEqual([]);
  });

  test("ignore した skill は target から外れるので install に出てこない", () => {
    writeFileSync(dir("ignore.json"), JSON.stringify({ ignore: ["beta"] }));

    const plan = planRestoreAll(lock);

    expect([...plan.install].sort()).toEqual(["alpha", "ext"]);
  });

  test("管理下の active を _last に退避してから projection を動かす", () => {
    install("active", "alpha", "ghost");
    install("archive", "beta");

    applyRestoreAllPlan(planRestoreAll(customOnly), customOnly);

    expect(existsSync(dir("active", "beta"))).toBe(true);
    expect(linked("beta")).toBe(true);
    // extra は off ではなく archive 行き。実体は残る。
    expect(existsSync(dir("active", "ghost"))).toBe(false);
    expect(existsSync(dir("archive", "ghost", "SKILL.md"))).toBe(true);

    // restore-all も bulk-off と同じく preset restore で巻き戻せる。
    // _last には未追跡の active と archive も記録する（完全復元のため）。
    const last = JSON.parse(readFileSync(dir("presets", "_last.json"), "utf8"));
    expect(last.skills).toEqual(["alpha", "ghost"]);
    expect(last.archive).toEqual(["beta"]);
  });

  test("Restore は restore-all の直前の projection へ丸ごと戻る", () => {
    install("active", "alpha", "ghost");
    install("archive", "beta");
    writeCliLock({
      alpha: {
        source: "owner/repo-a",
        installedAt: "2026-03-01T00:00:00.000Z",
      },
      beta: { source: "owner/repo-b", installedAt: "2026-04-01T00:00:00.000Z" },
    });

    applyRestoreAllPlan(planRestoreAll(customOnly), customOnly);
    restorePreviousPreset(customOnly);

    // 未追跡だった ghost は archive から active へ戻り、
    // restore-all で active 化した beta は off ではなく archive へ戻る。
    expect(existsSync(dir("active", "alpha"))).toBe(true);
    expect(existsSync(dir("active", "ghost"))).toBe(true);
    expect(linked("ghost")).toBe(true);
    expect(existsSync(dir("archive", "beta"))).toBe(true);
    expect(linked("beta")).toBe(false);

    // もう一度 Restore で元に戻る。extra で CLI lock から落ちた beta の
    // エントリは archive に預かってあるので、そのまま書き戻される。
    restorePreviousPreset(customOnly);
    expect(existsSync(dir("active", "beta"))).toBe(true);
    expect(linked("beta")).toBe(true);
    expect(existsSync(dir("archive", "ghost"))).toBe(true);
    expect(readCliLock().skills.beta).toEqual({
      source: "owner/repo-b",
      installedAt: "2026-04-01T00:00:00.000Z",
    });
  });

  test("backup=false なら _last を書かない", () => {
    install("active", "alpha");
    install("archive", "beta");

    applyRestoreAllPlan(planRestoreAll(customOnly), customOnly, false);

    expect(existsSync(dir("presets", "_last.json"))).toBe(false);
  });
});

describe("runSkillsCli の失敗メッセージ", () => {
  const originalPath = process.env.PATH;

  /** PATH の先頭に偽の実行ファイルを置く。stderr に理由を書いて指定コードで終わる。 */
  function fakeBin(name: string, exitCode: number, stderr: string): void {
    mkdirSync(dir("fake-bin"), { recursive: true });
    writeFileSync(
      dir("fake-bin", name),
      `#!/usr/bin/env bash\necho '${stderr}' >&2\nexit ${exitCode}\n`
    );
    chmodSync(dir("fake-bin", name), 0o755);
    process.env.PATH = `${dir("fake-bin")}:${originalPath}`;
  }

  afterEach(() => {
    process.env.PATH = originalPath;
  });

  function failure(cmd: string[]): string {
    try {
      runSkillsCli(cmd);
    } catch (error) {
      expect(error).toBeInstanceOf(ProjectionInstallError);
      return (error as Error).message;
    }
    throw new Error("runSkillsCli did not throw");
  }

  test("失敗した CLI の stderr 末尾とコマンドを含める", () => {
    fakeBin("cli-stub", 1, "ERR_REPO_NOT_FOUND owner/repo");

    const message = failure(["cli-stub", "skills", "add", "owner/repo"]);

    expect(message).toContain("skills CLI failed (1): cli-stub skills add");
    expect(message).toContain("ERR_REPO_NOT_FOUND owner/repo");
  });

  test("出力が長いときは末尾 500 文字だけを残す", () => {
    fakeBin("cli-stub", 1, `HEAD-MARKER ${"x".repeat(2000)} TAIL-MARKER`);

    const message = failure(["cli-stub", "skills", "add", "owner/repo"]);

    expect(message).toContain("TAIL-MARKER");
    expect(message).not.toContain("HEAD-MARKER");
    expect(message.length).toBeLessThan(800);
  });

  test("bunx と npx の両方が失敗したら両方の理由を残す", () => {
    fakeBin("bunx", 2, "BUNX_REASON bun registry down");
    fakeBin("npx", 3, "NPX_REASON npm 404");

    const message = failure(["bunx", "skills", "add", "owner/repo"]);

    expect(message).toContain("bunx skills add owner/repo");
    expect(message).toContain("(2)");
    expect(message).toContain("BUNX_REASON");
    expect(message).toContain("npx skills add owner/repo");
    expect(message).toContain("(3)");
    expect(message).toContain("NPX_REASON");
  });

  test("端末への書き戻しで EPIPE が起きてもプロセスを落とさない", () => {
    fakeBin("cli-stub", 1, "ERR_REPO_NOT_FOUND");
    failure(["cli-stub", "skills", "add", "owner/repo"]);

    const epipe = Object.assign(new Error("write EPIPE"), { code: "EPIPE" });
    // リスナーが無い 'error' は emit が投げる。実際の非同期 EPIPE は uncaught exception になる。
    expect(() => process.stdout.emit("error", epipe)).not.toThrow();
    expect(() => process.stderr.emit("error", epipe)).not.toThrow();
  });

  test("bunx が失敗しても npx が成功すれば投げない", () => {
    fakeBin("bunx", 2, "BUNX_REASON");
    fakeBin("npx", 0, "fine");

    expect(() => runSkillsCli(["bunx", "skills", "add", "o/r"])).not.toThrow();
  });
});

describe("installCommands", () => {
  test("同じ source の skill は 1 コマンドにまとまる", () => {
    const many: Lock = {
      external: {
        a: { source: "o/r" },
        b: { source: "o/r" },
        c: { source: "z/other" },
      },
    };

    expect(installCommands(new Set(["a", "b", "c"]), many)).toEqual([
      [
        "bunx",
        "skills@1.7.6",
        "add",
        "o/r",
        "--skill",
        "a",
        "--skill",
        "b",
        "-g",
        "-a",
        "claude-code",
        "-a",
        "codex",
        "-a",
        "antigravity",
        "-y",
      ],
      [
        "bunx",
        "skills@1.7.6",
        "add",
        "z/other",
        "--skill",
        "c",
        "-g",
        "-a",
        "claude-code",
        "-a",
        "codex",
        "-a",
        "antigravity",
        "-y",
      ],
    ]);
  });

  test("external に載っていない名前は無視する", () => {
    expect(installCommands(new Set(["alpha"]), lock)).toEqual([]);
  });

  test("installSkill がある場合は上流スキル名を --skill に渡す", () => {
    const aliasedLock: Lock = {
      external: {
        "owner--alpha": {
          source: "owner/repo",
          installSkill: "alpha",
        },
        "custom-beta": {
          source: "owner/repo",
          installSkill: "beta",
        },
      },
    };

    expect(
      installCommands(new Set(["owner--alpha", "custom-beta"]), aliasedLock)
    ).toEqual([
      [
        "bunx",
        "skills@1.7.6",
        "add",
        "owner/repo",
        "--skill",
        "alpha",
        "--skill",
        "beta",
        "-g",
        "-a",
        "claude-code",
        "-a",
        "codex",
        "-a",
        "antigravity",
        "-y",
      ],
    ]);
  });
});

describe("installCustomFromRepo", () => {
  test("Custom Skill source is copied from the selected Catalog Root", () => {
    const catalog = dir("catalog");
    setEnv("MY_SKILLS_CATALOG_DIR", catalog);
    mkdirSync(dir("catalog", "skills", "engineering", "gamma"), {
      recursive: true,
    });
    writeFileSync(
      dir("catalog", "skills", "engineering", "gamma", "SKILL.md"),
      "---\nname: gamma\ndescription: Catalog source\n---\n"
    );

    installCustomFromRepo(new Set(["gamma"]), {
      custom: {
        skills: {
          gamma: {
            repoPath: "skills/engineering/gamma",
            category: "engineering",
          },
        },
      },
    });

    expect(readFileSync(dir("active", "gamma", "SKILL.md"), "utf8")).toContain(
      "Catalog source"
    );
    expect(linked("gamma")).toBe(true);
  });

  test("Custom Skill source with symlinks is rejected", () => {
    const catalog = dir("catalog");
    setEnv("MY_SKILLS_CATALOG_DIR", catalog);
    mkdirSync(dir("catalog", "skills", "engineering", "gamma"), {
      recursive: true,
    });
    writeFileSync(
      dir("catalog", "skills", "engineering", "gamma", "SKILL.md"),
      "---\nname: gamma\ndescription: Catalog source\n---\n"
    );
    writeFileSync(dir("outside.txt"), "secret\n");
    symlinkSync(
      dir("outside.txt"),
      dir("catalog", "skills", "engineering", "gamma", "leaked.txt")
    );

    expect(() =>
      installCustomFromRepo(new Set(["gamma"]), {
        custom: {
          skills: {
            gamma: {
              repoPath: "skills/engineering/gamma",
              category: "engineering",
            },
          },
        },
      })
    ).toThrow(ProjectionInstallError);
    expect(existsSync(dir("active", "gamma"))).toBe(false);
  });
});

describe("installProjectDeck", () => {
  /** project deck を 1 枚置き、その置き場をサンドボックスへ向ける。 */
  function writeProjectDeck(name: string, skills: string[]): void {
    mkdirSync(dir("project-decks"), { recursive: true });
    writeFileSync(
      dir("project-decks", `${name}.json`),
      JSON.stringify({ name, skills })
    );
    setEnv("MY_SKILLS_PROJECT_DECKS_DIR", dir("project-decks"));
  }

  test("archive にある deck の skill を active へ戻す", () => {
    install("archive", "alpha");
    install("active", "beta");
    writeProjectDeck("api", ["alpha", "beta"]);

    const result = installProjectDeck("api", lock);

    expect([...result.restore]).toEqual(["alpha"]);
    expect([...result.alreadyActive]).toEqual(["beta"]);
    expect(result.install.size).toBe(0);
    expect(existsSync(dir("active", "alpha"))).toBe(true);
    expect(linked("alpha")).toBe(true);
  });

  test("deck に無い active は archive へ落とさない", () => {
    install("active", "beta");
    install("archive", "alpha");
    writeProjectDeck("api", ["alpha"]);

    installProjectDeck("api", lock);

    // CLI の install-deck は「足す」だけ。他の deck の作業中に足元を消さない。
    expect(existsSync(dir("active", "beta"))).toBe(true);
  });

  test("取得元の分からない skill があれば何も動かさない", () => {
    install("archive", "alpha");
    writeProjectDeck("api", ["alpha", "nowhere"]);

    const result = installProjectDeck("api", lock);

    expect([...result.unresolved]).toEqual(["nowhere"]);
    expect(result.restore.size).toBe(0);
    expect(existsSync(dir("archive", "alpha"))).toBe(true);
    expect(existsSync(dir("active", "alpha"))).toBe(false);
  });
});

describe("syncSkillMdName", () => {
  test("SKILL.md の frontmatter name を置換する", () => {
    const mdPath = dir("active", "test-skill.md");
    writeFileSync(
      mdPath,
      `---
name: old-name
description: A sample skill
---

# Title
Body text
`
    );

    const result = syncSkillMdName(mdPath, "new-namespaced-name");
    expect(result).toBe(true);

    const content = readFileSync(mdPath, "utf-8");
    expect(content).toContain("name: new-namespaced-name");
    expect(content).toContain("description: A sample skill");
    expect(content).toContain("# Title");
  });

  test("存在しないファイルなら false を返す", () => {
    expect(syncSkillMdName(dir("active", "non-existent.md"), "any")).toBe(
      false
    );
  });
});

test.each([0, 1])(
  "private stash preserves unrelated temp entries and restores upstream (exit %s)",
  (exitCode) => {
    install("active", "alpha");
    const temp = dir("tmp");
    mkdirSync(temp);
    const previousTmp = process.env.TMPDIR;
    process.env.TMPDIR = temp;
    const predictable = join(temp, `skill-loom-stash-${process.pid}-alpha`);
    mkdirSync(predictable);
    writeFileSync(join(predictable, "sentinel"), "unrelated");
    const stub = dir("install-stub");
    writeFileSync(
      stub,
      `#!/bin/bash
set -eu
mkdir -p "$MY_SKILLS_ACTIVE_DIR/alpha"
printf -- '---\\nname: alpha\\n---\\nincoming\\n' > "$MY_SKILLS_ACTIVE_DIR/alpha/SKILL.md"
exit ${exitCode}
`
    );
    chmodSync(stub, 0o755);
    setEnv("MY_SKILLS_ADD_BIN", stub);
    try {
      const apply = () =>
        applyDeck(
          new Set(),
          new Set(),
          new Set(["owner--alpha"]),
          {
            external: {
              "owner--alpha": { source: "owner/repo", installSkill: "alpha" },
            },
          },
          new Set()
        );
      if (exitCode) expect(apply).toThrow();
      else apply();
      expect(readFileSync(dir("active", "alpha", "SKILL.md"), "utf8")).toBe(
        "---\nname: alpha\n---\n"
      );
      expect(linked("alpha")).toBe(true);
      expect(readFileSync(join(predictable, "sentinel"), "utf8")).toBe(
        "unrelated"
      );
      expect(readdirSync(temp)).toEqual([
        `skill-loom-stash-${process.pid}-alpha`,
      ]);
    } finally {
      if (previousTmp === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = previousTmp;
    }
  }
);
