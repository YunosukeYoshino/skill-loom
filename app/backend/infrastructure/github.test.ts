/**
 * source の正規化と SKILL.md の発見規則のテスト。
 *
 * 発見規則が `bunx skills` とズレると、更新確認だけが別の SKILL.md を見て
 * 「更新あり」を出し続ける。優先度と 2 階層下の扱いを 1 ケースずつ固定する。
 * ネットワークへ出る関数はここでは触らない。
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ValueError } from "../domain/errors";
import {
  discoverExternalSkillCandidates,
  externalSkillCandidates,
  fetchGithubRepoTree,
  findCliSkillMdPaths,
  githubRawSkillUrl,
  normalizeGithubSource,
  skillMdFolderPath,
  skillMdPathPriority,
  uniqueExternalSkillCandidates,
} from "./github";

let sandbox: string;

beforeEach(() => {
  sandbox = mkdtempSync(join(tmpdir(), "my-skills-github-"));
});

afterEach(() => {
  rmSync(sandbox, { recursive: true, force: true });
});

/** SKILL.md を 1 枚置く。frontmatter が無いものは候補にならない。 */
function placeSkill(relativeDir: string, name: string, description = ""): void {
  const dir = join(sandbox, relativeDir);
  mkdirSync(dir, { recursive: true });
  const frontmatter = name
    ? `---\nname: ${name}\ndescription: ${description}\n---\n`
    : "no frontmatter\n";
  writeFileSync(join(dir, "SKILL.md"), frontmatter);
}

describe("normalizeGithubSource", () => {
  test("URL でも owner/repo でも同じ形になる", () => {
    for (const source of [
      "owner/repo",
      "  owner/repo  ",
      "https://github.com/owner/repo",
      "https://github.com/owner/repo.git",
      "https://github.com/owner/repo/",
      "http://github.com/owner/repo",
    ]) {
      expect(normalizeGithubSource(source)).toBe("owner/repo");
    }
  });

  test("owner/repo に落とせない入力は ValueError（呼び出し側は 400）", () => {
    for (const source of [
      "notarepo",
      "",
      "owner/repo/extra",
      "https://gitlab.com/owner/repo",
    ]) {
      expect(() => normalizeGithubSource(source)).toThrow(ValueError);
    }
  });
});

describe("skillMdFolderPath", () => {
  test("SKILL.md を落としてフォルダのパスにする（tree SHA の比較キー）", () => {
    expect(skillMdFolderPath("skills/alpha/SKILL.md")).toBe("skills/alpha");
    expect(skillMdFolderPath("skills/alpha/skill.md")).toBe("skills/alpha");
    expect(skillMdFolderPath("SKILL.md")).toBe("");
    expect(skillMdFolderPath("skills\\alpha\\SKILL.md")).toBe("skills/alpha");
  });
});

describe("githubRawSkillUrl", () => {
  test("HEAD 固定の raw URL を組み立てる", () => {
    // HTTP seam はネットワークをスタブ化するので、URL の形までは検査できない。
    // 綴りが変わると GitHub が 404 を返すので、公開インターフェースとして固定する。
    expect(
      githubRawSkillUrl("owner-one/repo-one", "skills/alpha/SKILL.md")
    ).toBe(
      "https://raw.githubusercontent.com/owner-one/repo-one/HEAD/skills/alpha/SKILL.md"
    );
  });

  test("前後の余分なスラッシュは詰める", () => {
    expect(githubRawSkillUrl("owner/repo", "/skills///x/SKILL.md")).toBe(
      "https://raw.githubusercontent.com/owner/repo/HEAD/skills/x/SKILL.md"
    );
  });

  test("path traversal や制御文字を含む skillPath を拒否する", () => {
    for (const bad of [
      "../../other/repo/SKILL.md",
      "skills/../secret/SKILL.md",
      "skills/a\\b/SKILL.md",
      "skills/a\x00/SKILL.md",
    ]) {
      expect(() => githubRawSkillUrl("owner/repo", bad)).toThrow(ValueError);
    }
  });
});

describe("fetchGithubRepoTree", () => {
  test("path traversal やクエリ注入を含む ref を拒否する", async () => {
    for (const bad of ["../../user", "HEAD?recursive=0", "HEAD#frag", "a\nb"]) {
      await expect(fetchGithubRepoTree("owner/repo", bad)).rejects.toThrow(
        ValueError
      );
    }
  });
});

describe("skillMdPathPriority", () => {
  test("prefix 無しは repo 直下と 1 階層下だけが最優先になる", () => {
    expect(skillMdPathPriority("SKILL.md")[0]).toBe(0);
    expect(skillMdPathPriority("alpha/SKILL.md")[0]).toBe(0);
    // 深いパスは prefix 無しの枠には入らない。
    expect(skillMdPathPriority("docs/alpha/SKILL.md")[0]).toBeGreaterThan(0);
  });

  test("`skills/` は `.claude/skills/` より優先される", () => {
    expect(skillMdPathPriority("skills/alpha/SKILL.md")[0]).toBeLessThan(
      skillMdPathPriority(".claude/skills/alpha/SKILL.md")[0]
    );
  });
});

describe("uniqueExternalSkillCandidates", () => {
  test("同名は優先度の高いパスだけ残る。並びは最初に見つかった順", () => {
    const unique = uniqueExternalSkillCandidates([
      { name: "beta", path: ".claude/skills/beta/SKILL.md" },
      { name: "alpha", path: ".claude/skills/alpha/SKILL.md" },
      { name: "alpha", path: "skills/alpha/SKILL.md" },
      { name: "", path: "skills/nameless/SKILL.md" },
    ]);
    expect(unique).toEqual([
      { name: "beta", path: ".claude/skills/beta/SKILL.md" },
      { name: "alpha", path: "skills/alpha/SKILL.md" },
    ]);
  });
});

describe("findCliSkillMdPaths", () => {
  const blob = (path: string) => ({ type: "blob", path });

  test("prefix 配下の直下と 1 階層下を拾う", () => {
    const tree = [
      blob("skills/alpha/SKILL.md"),
      blob("skills/beta/SKILL.md"),
      blob("README.md"),
    ];
    expect(findCliSkillMdPaths(tree)).toEqual([
      "skills/alpha/SKILL.md",
      "skills/beta/SKILL.md",
    ]);
  });

  test("2 階層下は親に SKILL.md が無いときだけ拾う", () => {
    const withParent = [
      blob("skills/alpha/SKILL.md"),
      blob("skills/alpha/nested/SKILL.md"),
    ];
    expect(findCliSkillMdPaths(withParent)).toEqual(["skills/alpha/SKILL.md"]);

    const withoutParent = [blob("skills/alpha/nested/SKILL.md")];
    expect(findCliSkillMdPaths(withoutParent)).toEqual([
      "skills/alpha/nested/SKILL.md",
    ]);
  });

  test("node_modules などは 2 階層下の対象から外す", () => {
    // `skills/alpha/SKILL.md` が優先度パスに乗るので、fallback は走らない。
    // node_modules 側が落ちていることをここで確かめる。
    const tree = [
      blob("skills/alpha/SKILL.md"),
      blob("skills/node_modules/pkg/SKILL.md"),
    ];
    expect(findCliSkillMdPaths(tree)).toEqual(["skills/alpha/SKILL.md"]);
  });

  test("優先 prefix にどれも当たらなければ、浅いパスだけを返す", () => {
    const tree = [blob("docs/a/b/SKILL.md"), blob("docs/a/b/c/d/e/SKILL.md")];
    expect(findCliSkillMdPaths(tree)).toEqual(["docs/a/b/SKILL.md"]);
  });
});

function withEnv(
  overrides: Record<string, string | undefined>,
  fn: () => void
) {
  const previous = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(overrides)) {
    previous.set(key, process.env[key]);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    fn();
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

function quoteSh(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

describe("externalSkillCandidates", () => {
  test("HTTPS clone はユーザー Git config の URL rewrite を打ち消す", () => {
    const bin = join(sandbox, "bin");
    mkdirSync(bin);
    const capture = join(sandbox, "git-args.txt");
    const quotedCapture = quoteSh(capture);
    const git = join(bin, "git");
    const script =
      "#!/bin/sh\n" +
      `: > ${quotedCapture}\n` +
      'repo=""\n' +
      'for arg in "$@"; do\n' +
      `printf '%s\\n' "$arg" >> ${quotedCapture}\n` +
      'repo="$arg"\n' +
      "done\n" +
      'mkdir -p "$repo/skills/alpha"\n' +
      "cat > \"$repo/skills/alpha/SKILL.md\" <<'SKILL'\n" +
      "---\n" +
      "name: alpha\n" +
      "description: Alpha\n" +
      "---\n" +
      "SKILL\n";
    writeFileSync(git, script);
    chmodSync(git, 0o755);

    withEnv(
      {
        PATH: `${bin}:${process.env.PATH ?? ""}`,
        MY_SKILLS_EXTERNAL_CANDIDATES_FILE: undefined,
      },
      () => {
        const candidates = externalSkillCandidates("owner/repo");
        expect(candidates.map((candidate) => candidate.name)).toEqual([
          "alpha",
        ]);
      }
    );

    const cloneUrl = "https://github.com/owner/repo.git";
    const noRewriteUrl = "skill-loom-https://github.com/owner/repo.git";
    const args = readFileSync(capture, "utf8").trimEnd().split("\n");
    const cloneIndex = args.indexOf("clone");
    const rewriteIndex = args.indexOf(
      `url.${cloneUrl}.insteadOf=${noRewriteUrl}`
    );
    expect(cloneIndex).toBeGreaterThan(-1);
    expect(rewriteIndex).toBeGreaterThan(-1);
    expect(rewriteIndex).toBeLessThan(cloneIndex);
    expect(args[rewriteIndex - 1]).toBe("-c");
    expect(args.filter((arg) => arg === noRewriteUrl)).toHaveLength(1);
    expect(args.filter((arg) => arg === cloneUrl)).toHaveLength(0);
  });

  test("完全一致の url.insteadOf があっても SSH へ書き換えられず HTTPS として扱う", () => {
    const home = join(sandbox, "home");
    mkdirSync(home);
    const gitconfig = join(home, ".gitconfig");
    writeFileSync(
      gitconfig,
      [
        '[url "git@github.com:"]',
        "  insteadOf = https://github.com/",
        '[url "git@github.com:owner/repo.git"]',
        "  insteadOf = https://github.com/owner/repo.git",
        "",
      ].join("\n")
    );

    let message = "";
    withEnv(
      {
        HOME: home,
        GIT_CONFIG_GLOBAL: gitconfig,
        GIT_CONFIG_SYSTEM: "/dev/null",
        GIT_CONFIG_NOSYSTEM: "1",
        HTTPS_PROXY: "http://127.0.0.1:1",
        https_proxy: "http://127.0.0.1:1",
        NO_PROXY: undefined,
        no_proxy: undefined,
        MY_SKILLS_EXTERNAL_CANDIDATES_FILE: undefined,
      },
      () => {
        try {
          externalSkillCandidates("owner/repo");
        } catch (error) {
          message = error instanceof Error ? error.message : String(error);
        }
      }
    );

    expect(message).not.toBe("");
    expect(message).not.toContain("transport 'ssh' not allowed");
    expect(message).not.toContain("skill-loom-https://");
    expect(message).toContain("127.0.0.1");
  });
});

describe("discoverExternalSkillCandidates", () => {
  test("frontmatter の name が無いもの、テスト用ディレクトリのものは候補にしない", () => {
    placeSkill("skills/alpha", "alpha", "Alpha skill");
    placeSkill("skills/nameless", "");
    placeSkill("tests/fixture-skill", "should-not-appear");

    const candidates = discoverExternalSkillCandidates(sandbox);
    expect(candidates.map((candidate) => candidate.name)).toEqual(["alpha"]);
    expect(candidates[0]?.description).toBe("Alpha skill");
    expect(candidates[0]?.path).toBe(join("skills", "alpha", "SKILL.md"));
    // 更新判定に使うので、内容ハッシュは必ず埋まっていること。
    expect(candidates[0]?.contentHash).toMatch(/^[0-9a-f]{64}$/);
  });

  test("同名が 2 か所にあれば優先度の高い方だけ残る", () => {
    placeSkill("skills/alpha", "alpha", "from skills/");
    placeSkill(".claude/skills/alpha", "alpha", "from .claude/");

    const candidates = discoverExternalSkillCandidates(sandbox);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]?.description).toBe("from skills/");
  });

  test("symlink の SKILL.md や .git 配下は外部ファイル漏洩を防ぐため無視する", () => {
    const outside = mkdtempSync(join(tmpdir(), "my-skills-outside-"));
    try {
      const secretFile = join(outside, "secret.md");
      writeFileSync(
        secretFile,
        "---\nname: leaked\ndescription: secret-value\n---\n"
      );
      mkdirSync(join(sandbox, "skills/evil"), { recursive: true });
      symlinkSync(secretFile, join(sandbox, "skills/evil/SKILL.md"));
      placeSkill(".git/hidden", "git-hidden", "should not scan");
      placeSkill("skills/real", "real", "Real skill");

      const candidates = discoverExternalSkillCandidates(sandbox);
      expect(candidates.map((candidate) => candidate.name)).toEqual(["real"]);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});
