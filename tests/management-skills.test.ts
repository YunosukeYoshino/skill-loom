/**
 * 管理スキルのシェル entrypoint 統合テスト。
 *
 * 旧 Python ハーネス tests/test_skill_management_scripts.py を置き換える Bun テスト。
 * 実 bash オーケストレーションを走らせ、外部コマンドはテスト用 stub に差し替える。
 * Python/uv には依存しない。
 */

import { afterAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { HOME_OVERRIDES, isolatedHomeEnv } from "./lib/isolated-home-env";

const REPO_ROOT = path.resolve(__dirname, "..");

const MANAGEMENT_SKILLS = [
  "skills-add",
  "skills-check",
  "skills-restore",
  "check-vendor-updates",
  "vendor-fork",
  "skill-deck-manager",
  "skills-state",
];

const SKILLS_RESTORE = path.join(
  REPO_ROOT,
  ".agents/skills/skills-restore/scripts/skills-restore"
);
const SKILLS_ADD_DIR = path.join(
  REPO_ROOT,
  ".agents/skills/skills-add/scripts"
);
const VENDOR_FORK = path.join(
  REPO_ROOT,
  ".agents/skills/vendor-fork/scripts/skills-vendor-fork"
);
const VENDOR_AUDIT = path.join(
  REPO_ROOT,
  ".agents/skills/vendor-fork/scripts/skills-audit-vendor"
);
const VENDOR_SYNC = path.join(
  REPO_ROOT,
  ".agents/skills/vendor-fork/scripts/skills-sync-upstream"
);

const SKILLS_ADD_SCRIPTS = [
  ".agents/skills/skills-add/scripts/normalize-github-url.ts",
  ".agents/skills/skills-add/scripts/resolve-skill-path.ts",
  ".agents/skills/skills-add/scripts/register-skill-lock.ts",
  ".agents/skills/skills-add/scripts/update-inventory-lock.ts",
  ".agents/skills/skills-add/scripts/discard-incomplete-skills.ts",
  ".agents/skills/skills-add/scripts/lock-check.ts",
  ".agents/skills/skills-add/scripts/plan-candidates.ts",
  ".agents/skills/skills-add/scripts/run-skills-cli.sh",
  ".agents/skills/skills-add/scripts/skills-add",
] as const;

function copySkillsAddScripts(repo: string): void {
  for (const rel of SKILLS_ADD_SCRIPTS) {
    fs.copyFileSync(path.join(REPO_ROOT, rel), path.join(repo, rel));
  }
  const skillMdRel = "app/backend/domain/skillMd.ts";
  fs.mkdirSync(path.dirname(path.join(repo, skillMdRel)), { recursive: true });
  fs.copyFileSync(
    path.join(REPO_ROOT, skillMdRel),
    path.join(repo, skillMdRel)
  );
}

const EMPTY_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "mgmt-home-"));
afterAll(() => fs.rmSync(EMPTY_HOME, { recursive: true, force: true }));

function runBash(
  script: string,
  args: string[],
  opts: { cwd?: string; env?: Record<string, string> } = {}
): { exitCode: number; stdout: string; stderr: string } {
  const env: Record<string, string> = {
    MISE_YES: "1",
    ...isolatedHomeEnv(EMPTY_HOME),
    ...opts.env,
  };
  const result = Bun.spawnSync(["bash", script, ...args], {
    cwd: opts.cwd ?? REPO_ROOT,
    env,
  });
  return {
    exitCode: result.exitCode ?? -1,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}

describe("management skill docs", () => {
  test("public 管理スキルは Catalog 名のつかない一般 api を指し、private repo / git push を含まない", () => {
    const privateRepo = "Yunosuke" + "Yoshino/my-skills";
    for (const name of MANAGEMENT_SKILLS) {
      const text = fs.readFileSync(
        path.join(REPO_ROOT, ".agents/skills", name, "SKILL.md"),
        "utf-8"
      );
      expect(
        text.includes("CATALOG_ROOT") || text.includes("MY_SKILLS_CATALOG_DIR")
      ).toBe(true);
      expect(text.includes(privateRepo)).toBe(false);
      expect(text.includes("git push")).toBe(false);
    }
  });
});

describe("skills-restore", () => {
  test("dry-run で selected catalog の外部/custom/agents を plan する", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "mgmt-restore-"));
    const catalog = path.join(root, "catalog");
    fs.mkdirSync(path.join(catalog, "agents"), { recursive: true });
    fs.writeFileSync(
      path.join(catalog, "agents", "catalog-agent.md"),
      "catalog agent\n"
    );
    fs.writeFileSync(
      path.join(catalog, "skills.lock.json"),
      JSON.stringify({
        version: 1,
        custom: { repo: "owner/catalog", skills: {} },
        external: {
          external: {
            source: "owner/external",
            sourceUrl: "https://github.com/owner/external.git",
            skillPath: "skills/external/SKILL.md",
          },
        },
        vendor: {},
      })
    );

    const out = runBash(
      SKILLS_RESTORE,
      ["--catalog-dir", catalog, "--dry-run"],
      { env: { HOME: path.join(root, "home") } }
    );
    expect(out.exitCode).toBe(0);
    expect(out.stdout).toContain(
      "npx skills@1.7.6 add owner/external --skill external"
    );
    expect(out.stdout).toContain(
      "npx skills@1.7.6 add owner/catalog --skill *"
    );
    expect(out.stdout).toContain(path.join(catalog, "agents"));
  }, 20_000);
});

describe("skills-vendor-fork", () => {
  test("selected catalog が vendor と upstream の実体を保有する", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "mgmt-fork-"));
    const catalog = path.join(root, "catalog");
    fs.mkdirSync(catalog);
    const installed = path.join(
      root,
      "home",
      ".agents",
      "skills",
      "catalog-vendor-fixture"
    );
    fs.mkdirSync(installed, { recursive: true });
    fs.writeFileSync(
      path.join(installed, "SKILL.md"),
      "---\nname: catalog-vendor-fixture\n---\n"
    );

    const out = runBash(
      VENDOR_FORK,
      ["--catalog-dir", catalog, "catalog-vendor-fixture"],
      { env: { HOME: path.join(root, "home") } }
    );
    expect(out.exitCode).toBe(0);
    expect(
      fs.existsSync(
        path.join(catalog, "vendor/catalog-vendor-fixture/SKILL.md")
      )
    ).toBe(true);
    expect(
      fs.existsSync(
        path.join(catalog, "upstream/catalog-vendor-fixture/SKILL.md")
      )
    ).toBe(true);
  });

  test("audit は selected catalog の vendor/upstream から diff を読む", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "mgmt-audit-"));
    const catalog = path.join(root, "catalog");
    const upstream = path.join(catalog, "upstream/catalog-audit-fixture");
    const vendor = path.join(catalog, "vendor/catalog-audit-fixture");
    fs.mkdirSync(upstream, { recursive: true });
    fs.mkdirSync(vendor, { recursive: true });
    fs.writeFileSync(path.join(upstream, "SKILL.md"), "upstream\n");
    fs.writeFileSync(path.join(vendor, "SKILL.md"), "vendor\n");

    const out = runBash(VENDOR_AUDIT, ["--catalog-dir", catalog], {});
    expect(out.exitCode).toBe(0);
    expect(out.stdout).toContain("CHANGED: catalog-audit-fixture");
  });

  test("sync は selected catalog の upstream を更新する", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "mgmt-sync-"));
    const catalog = path.join(root, "catalog");
    const vendor = path.join(catalog, "vendor/catalog-sync-fixture");
    const upstream = path.join(catalog, "upstream/catalog-sync-fixture");
    fs.mkdirSync(vendor, { recursive: true });
    fs.mkdirSync(upstream, { recursive: true });
    fs.writeFileSync(path.join(vendor, "SKILL.md"), "vendor\n");
    fs.writeFileSync(path.join(upstream, "SKILL.md"), "old upstream\n");
    fs.writeFileSync(
      path.join(catalog, "skills.lock.json"),
      JSON.stringify({
        version: 1,
        custom: { repo: "owner/catalog", skills: {} },
        external: {
          "catalog-sync-fixture": {
            source: "owner/upstream",
            sourceUrl: "https://github.com/owner/upstream.git",
            skillPath: "skills/catalog-sync-fixture/SKILL.md",
          },
        },
        vendor: {},
      })
    );
    const stub = path.join(root, "skills-stub");
    fs.writeFileSync(
      stub,
      [
        "#!/usr/bin/env bash",
        "set -euo pipefail",
        'target="$HOME/.agents/skills/catalog-sync-fixture"',
        'mkdir -p "$target"',
        "printf 'new upstream\\n' > \"$target/SKILL.md\"",
      ].join("\n")
    );
    fs.chmodSync(stub, 0o755);
    const trashStub = path.join(root, "trash-stub");
    fs.writeFileSync(
      trashStub,
      '#!/usr/bin/env bash\nset -euo pipefail\nfor p in "$@"; do mv -- "$p" "$p.trashed"; done\n'
    );
    fs.chmodSync(trashStub, 0o755);

    const out = runBash(VENDOR_SYNC, ["--catalog-dir", catalog], {
      env: { MY_SKILLS_ADD_BIN: stub, MY_SKILLS_TRASH_BIN: trashStub },
    });
    expect(out.exitCode).toBe(0);
    expect(fs.readFileSync(path.join(upstream, "SKILL.md"), "utf-8")).toBe(
      "new upstream\n"
    );
  });

  test("sync は skills CLI に利用者の書き込み先を渡さず、一時 HOME をゴミ箱に入れない", () => {
    const root = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "mgmt-sync-env-"))
    );
    const catalog = path.join(root, "catalog");
    for (const tree of ["vendor", "upstream"])
      fs.mkdirSync(path.join(catalog, tree, "alpha"), { recursive: true });
    fs.writeFileSync(
      path.join(catalog, "skills.lock.json"),
      JSON.stringify({
        version: 1,
        custom: { repo: "owner/catalog", skills: {} },
        external: { alpha: { source: "owner/upstream" } },
        vendor: {},
      })
    );
    const cliEnv = path.join(root, "cli-env");
    const trashed = path.join(root, "trashed");
    const script = (name: string, body: string) => {
      const file = path.join(root, name);
      fs.writeFileSync(file, `#!/usr/bin/env bash\nset -euo pipefail\n${body}`);
      fs.chmodSync(file, 0o755);
      return file;
    };
    const userHome = path.join(root, "user");
    const out = runBash(VENDOR_SYNC, ["--catalog-dir", catalog], {
      env: {
        ...Object.fromEntries(
          HOME_OVERRIDES.map((name) => [name, path.join(userHome, name)])
        ),
        HOME: userHome,
        MY_SKILLS_ADD_BIN: script(
          "skills",
          `env > "${cliEnv}"\nmkdir -p "$HOME/.agents/skills/alpha"\n`
        ),
        MY_SKILLS_TRASH_BIN: script(
          "trash",
          `printf '%s\\n' "$@" >> "${trashed}"\nrm -rf -- "$@"\n`
        ),
      },
    });

    expect(out.exitCode).toBe(0);
    expect(out.stdout).toContain("Synced 1 upstream skills");
    const env = fs.readFileSync(cliEnv, "utf-8").split("\n");
    expect(env.filter((line) => line.includes(userHome))).toEqual([]);
    expect(fs.readFileSync(trashed, "utf-8")).toBe(
      `${path.join(catalog, "upstream/alpha")}\n`
    );
    const cliHome = env.find((line) => line.startsWith("HOME="))!.slice(5);
    expect(fs.existsSync(cliHome)).toBe(false);
  });
});

describe("skills-add", () => {
  test("filter / ignore / fallback / link / no-commit の bash オーケストレーション", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mgmt-add-"));
    const repo = path.join(tmp, "repo");
    const clone = Bun.spawnSync([
      "git",
      "clone",
      "--quiet",
      "--no-hardlinks",
      REPO_ROOT,
      repo,
    ]);
    expect(clone.exitCode).toBe(0);

    copySkillsAddScripts(repo);

    const catalog = path.join(tmp, "catalog");
    fs.mkdirSync(catalog);
    const lockFile = path.join(catalog, "skills.lock.json");
    fs.writeFileSync(
      lockFile,
      JSON.stringify({
        version: 3,
        custom: { skills: { local: { repoPath: "skills/local" } } },
        external: {
          existing: {
            source: "old/repo",
            sourceUrl: "https://github.com/old/repo.git",
            skillPath: "skills/existing/SKILL.md",
          },
        },
        vendor: { managed: { source: "upstream/repo" } },
      })
    );
    fs.writeFileSync(
      path.join(catalog, ".skills-ignore.json"),
      JSON.stringify({ ignore: ["ignored"] })
    );

    const home = path.join(tmp, "home");
    const active = path.join(home, ".agents", "skills");
    fs.mkdirSync(active, { recursive: true });
    fs.mkdirSync(path.join(active, "existing"));
    fs.writeFileSync(
      path.join(active, "existing", "SKILL.md"),
      "---\nname: existing\n---\n"
    );
    const claude = path.join(tmp, "claude-skills");
    const gemini = path.join(tmp, "gemini-skills");

    const binDir = path.join(tmp, "bin");
    fs.mkdirSync(binDir);
    const skillsStub = path.join(binDir, "skills-stub");
    fs.writeFileSync(
      skillsStub,
      [
        "#!/usr/bin/env bash",
        "set -euo pipefail",
        'target="$HOME/.agents/skills"',
        "for ((i=1; i <= $#; i++)); do",
        '  if [ "${!i}" = "--skill" ]; then',
        "    j=$((i+1))",
        '    name="${!j}"',
        '    mkdir -p "$target/$name"',
        'printf -- \'---\\nname: %s\\ndescription: fixture\\n---\\n\' "$name" > "$target/$name/SKILL.md"',
        "  fi",
        "done",
      ].join("\n")
    );
    fs.chmodSync(skillsStub, 0o755);

    const ghStub = path.join(binDir, "gh");
    const encoded = Buffer.from(
      "---\nname: alpha\ndescription: fixture\n---\n",
      "utf-8"
    ).toString("base64");
    fs.writeFileSync(
      ghStub,
      [
        "#!/usr/bin/env bash",
        'endpoint="${@: -1}"',
        'if [[ "$endpoint" == *"/git/trees/"* ]]; then',
        '  echo \'{"tree": [{"path": "packs/alpha/SKILL.md", "type": "blob"}]}\'',
        `elif [[ "$endpoint" == *"/contents/packs/alpha/SKILL.md" ]]; then`,
        `  echo '{"content": "${encoded}"}'`,
        "else",
        "  exit 1",
        "fi",
      ].join("\n")
    );
    fs.chmodSync(ghStub, 0o755);

    function revParse(): string {
      const r = Bun.spawnSync(["git", "-C", repo, "rev-parse", "HEAD"]);
      return r.stdout.toString().trim();
    }
    const beforeHead = revParse();
    const env: Record<string, string> = isolatedHomeEnv(home, {
      PATH: `${binDir}:${process.env.PATH ?? ""}`,
      MY_SKILLS_ADD_BIN: skillsStub,
      MY_SKILLS_CATALOG_DIR: catalog,
      MY_SKILLS_ACTIVE_DIR: active,
      MY_SKILLS_CLAUDE_SKILLS_DIR: claude,
      MY_SKILLS_GEMINI_SKILLS_DIR: gemini,
      MY_SKILLS_SKILLSPECTOR_BIN: path.join(binDir, "missing-skillspector"),
    });
    const result = runBash(
      path.join(repo, ".agents/skills/skills-add/scripts/skills-add"),
      [
        "git@github.com:owner/repo.git",
        "--skill",
        "alpha",
        "--skill",
        "ignored",
        "--skill",
        "existing",
        "--skill",
        "fallback",
        "--no-commit",
      ],
      { cwd: repo, env }
    );
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toContain("Warning: not inspected: alpha, fallback:");

    const lock = JSON.parse(fs.readFileSync(lockFile, "utf-8")) as Record<
      string,
      unknown
    >;
    expect(lock["version"]).toBe(3);
    const custom = lock["custom"] as Record<string, unknown>;
    expect(
      Object.keys((custom["skills"] as Record<string, unknown>) ?? {})
    ).toContain("local");
    const vendor = lock["vendor"] as Record<string, unknown>;
    expect(Object.keys(vendor)).toContain("managed");
    const extLock = lock["external"] as Record<string, Record<string, unknown>>;
    expect(extLock["existing"]?.["source"]).toBe("old/repo");
    expect(extLock["alpha"]?.["skillPath"]).toBe("packs/alpha/SKILL.md");
    expect(extLock["fallback"]?.["skillPath"]).toBe("skills/fallback/SKILL.md");
    expect(extLock["ignored"]).toBeUndefined();
    expect(extLock["beta"]).toBeUndefined();

    for (const agentDir of [claude, gemini]) {
      expect(fs.lstatSync(path.join(agentDir, "alpha")).isSymbolicLink()).toBe(
        true
      );
      expect(
        fs.lstatSync(path.join(agentDir, "fallback")).isSymbolicLink()
      ).toBe(true);
      expect(fs.realpathSync(path.join(agentDir, "alpha"))).toBe(
        fs.realpathSync(path.join(active, "alpha"))
      );
      expect(fs.realpathSync(path.join(agentDir, "fallback"))).toBe(
        fs.realpathSync(path.join(active, "fallback"))
      );
    }

    const afterHead = revParse();
    expect(afterHead).toBe(beforeHead);
  }, 20_000);

  test("別 source の既存スキルと衝突した場合は名前空間化せず skip する", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mgmt-add-collision-"));
    const repo = path.join(tmp, "repo");
    const clone = Bun.spawnSync([
      "git",
      "clone",
      "--quiet",
      "--no-hardlinks",
      REPO_ROOT,
      repo,
    ]);
    expect(clone.exitCode).toBe(0);

    copySkillsAddScripts(repo);

    const catalog = path.join(tmp, "catalog");
    fs.mkdirSync(catalog);
    const lockFile = path.join(catalog, "skills.lock.json");
    fs.writeFileSync(
      lockFile,
      JSON.stringify({
        version: 1,
        custom: { skills: {} },
        external: {
          search: {
            source: "first-owner/search-repo",
            sourceUrl: "https://github.com/first-owner/search-repo.git",
            skillPath: "skills/search/SKILL.md",
          },
        },
        vendor: {},
      })
    );

    const home = path.join(tmp, "home");
    const active = path.join(home, ".agents", "skills");
    fs.mkdirSync(path.join(active, "search"), { recursive: true });
    fs.writeFileSync(
      path.join(active, "search", "SKILL.md"),
      "---\nname: search\n---\n"
    );
    const claude = path.join(tmp, "claude-skills");
    const gemini = path.join(tmp, "gemini-skills");

    const binDir = path.join(tmp, "bin");
    fs.mkdirSync(binDir);
    const skillsStub = path.join(binDir, "skills-stub");
    fs.writeFileSync(
      skillsStub,
      [
        "#!/usr/bin/env bash",
        "set -euo pipefail",
        'target="$HOME/.agents/skills"',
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
    fs.chmodSync(skillsStub, 0o755);

    const env: Record<string, string> = isolatedHomeEnv(home, {
      PATH: `${binDir}:${process.env.PATH ?? ""}`,
      MY_SKILLS_ADD_BIN: skillsStub,
      MY_SKILLS_CATALOG_DIR: catalog,
      MY_SKILLS_ACTIVE_DIR: active,
      MY_SKILLS_CLAUDE_SKILLS_DIR: claude,
      MY_SKILLS_GEMINI_SKILLS_DIR: gemini,
    });

    const result = runBash(
      path.join(repo, ".agents/skills/skills-add/scripts/skills-add"),
      ["second-owner/search-repo", "--skill", "search", "--no-commit"],
      { cwd: repo, env }
    );
    expect(result.exitCode).toBe(0);

    expect(result.stdout).toContain("Skipping");

    const lock = JSON.parse(fs.readFileSync(lockFile, "utf-8")) as {
      external: Record<string, { source?: string }>;
    };
    expect(Object.keys(lock.external)).toEqual(["search"]);
    expect(lock.external["search"]?.source).toBe("first-owner/search-repo");
    expect(fs.existsSync(path.join(active, "second-owner--search"))).toBe(
      false
    );
    expect(
      fs.readFileSync(path.join(active, "search", "SKILL.md"), "utf-8")
    ).toContain("name: search");
  }, 20_000);

  test("同一 source の再 add は skip する", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mgmt-add-same-"));
    const repo = path.join(tmp, "repo");
    const clone = Bun.spawnSync([
      "git",
      "clone",
      "--quiet",
      "--no-hardlinks",
      REPO_ROOT,
      repo,
    ]);
    expect(clone.exitCode).toBe(0);

    copySkillsAddScripts(repo);

    const catalog = path.join(tmp, "catalog");
    fs.mkdirSync(catalog);
    const lockFile = path.join(catalog, "skills.lock.json");
    fs.writeFileSync(
      lockFile,
      JSON.stringify({
        version: 1,
        custom: { skills: {} },
        external: {
          search: {
            source: "owner/repo",
            sourceUrl: "https://github.com/owner/repo.git",
            skillPath: "skills/search/SKILL.md",
          },
        },
        vendor: {},
      })
    );

    const home = path.join(tmp, "home");
    const active = path.join(home, ".agents", "skills");
    fs.mkdirSync(path.join(active, "search"), { recursive: true });
    fs.writeFileSync(
      path.join(active, "search", "SKILL.md"),
      "---\nname: search\n---\n"
    );

    const binDir = path.join(tmp, "bin");
    fs.mkdirSync(binDir);
    const skillsStub = path.join(binDir, "skills-stub");
    fs.writeFileSync(skillsStub, "#!/usr/bin/env bash\nexit 0\n");
    fs.chmodSync(skillsStub, 0o755);

    const result = runBash(
      path.join(repo, ".agents/skills/skills-add/scripts/skills-add"),
      ["owner/repo", "--skill", "search", "--no-commit"],
      {
        cwd: repo,
        env: isolatedHomeEnv(home, {
          PATH: `${binDir}:${process.env.PATH ?? ""}`,
          MY_SKILLS_ADD_BIN: skillsStub,
          MY_SKILLS_CATALOG_DIR: catalog,
          MY_SKILLS_ACTIVE_DIR: active,
        }),
      }
    );
    expect(result.exitCode).toBe(0);
    const lock = JSON.parse(fs.readFileSync(lockFile, "utf-8")) as {
      external: Record<string, unknown>;
    };
    expect(lock.external["owner--search"]).toBeUndefined();
    expect(lock.external["search"]).toEqual({
      source: "owner/repo",
      sourceUrl: "https://github.com/owner/repo.git",
      skillPath: "skills/search/SKILL.md",
    });
  }, 20_000);
});

describe("PR 6 skills-add regressions", () => {
  function fixture() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "add-regression-"));
    const home = path.join(root, "home");
    const active = path.join(home, ".agents/skills");
    const catalog = path.join(root, "catalog");
    const bin = path.join(root, "bin");
    for (const dir of [active, catalog, bin])
      fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(catalog, "skills.lock.json"),
      JSON.stringify({
        version: 1,
        custom: { repo: "owner/catalog", skills: {} },
        vendor: {},
        external: {},
      })
    );
    fs.writeFileSync(path.join(bin, "gh"), "#!/bin/sh\nexit 1\n");
    fs.chmodSync(path.join(bin, "gh"), 0o755);
    const stub = path.join(bin, "install");
    fs.writeFileSync(
      stub,
      `#!/bin/bash
set -eu
mkdir -p "$MY_SKILLS_ACTIVE_DIR/alpha"
printf -- '---\\nname: alpha\\n---\\nincoming\\n' > "$MY_SKILLS_ACTIVE_DIR/alpha/SKILL.md"
`
    );
    fs.chmodSync(stub, 0o755);
    const trash = path.join(root, "trash");
    fs.mkdirSync(trash);
    const trashStub = path.join(bin, "trash");
    fs.writeFileSync(
      trashStub,
      `#!/bin/sh\nmv "$1" "$(mktemp -d '${trash}/XXXXXX')"\n`,
      { mode: 0o755 }
    );
    const env = isolatedHomeEnv(home, {
      MY_SKILLS_TRASH_BIN: trashStub,
      MY_SKILLS_ACTIVE_DIR: active,
      MY_SKILLS_CATALOG_DIR: catalog,
      MY_SKILLS_CLAUDE_SKILLS_DIR: path.join(home, ".claude/skills"),
      MY_SKILLS_GEMINI_SKILLS_DIR: path.join(home, ".gemini/config/skills"),
      MY_SKILLS_ADD_BIN: stub,
      MY_SKILLS_EXTERNAL_CANDIDATES_FILE: path.join(root, "candidates.json"),
      MY_SKILLS_GLOBAL_LOCK_FILE: path.join(home, ".agents/.skill-lock.json"),
      PATH: `${bin}:${process.env.PATH}`,
    });
    fs.writeFileSync(
      path.join(root, "candidates.json"),
      JSON.stringify([{ name: "alpha" }, { name: "beta" }])
    );
    const run = (args: string[]) =>
      runBash(
        path.join(SKILLS_ADD_DIR, "skills-add"),
        ["Owner/repo", "--skill", "alpha", ...args, "--no-commit"],
        { env }
      );
    const runUnfiltered = () =>
      runBash(
        path.join(SKILLS_ADD_DIR, "skills-add"),
        ["Owner/repo", "--no-commit"],
        { env }
      );
    return { root, home, active, catalog, stub, env, run, runUnfiltered };
  }

  type Fixture = ReturnType<typeof fixture>;

  const PLACE = `place() {
  mkdir -p "$MY_SKILLS_ACTIVE_DIR/$1"
  printf -- '---\\nname: %s\\n---\\nincoming\\n' "$1" > "$MY_SKILLS_ACTIVE_DIR/$1/SKILL.md"
  for agent in "$MY_SKILLS_CLAUDE_SKILLS_DIR" "$MY_SKILLS_GEMINI_SKILLS_DIR"; do
    ln -s "$MY_SKILLS_ACTIVE_DIR/$1" "$agent/$1"
  done
  bun -e '
    const fs = require("node:fs");
    const [file, name] = process.argv.slice(1);
    const lock = JSON.parse(fs.readFileSync(file, "utf8"));
    lock.skills[name] = { source: "owner/repo" };
    fs.writeFileSync(file, JSON.stringify(lock));
  ' "$MY_SKILLS_GLOBAL_LOCK_FILE" "$1"
}
start() {
  mkdir -p "$MY_SKILLS_ACTIVE_DIR/$1/references"
  printf 'partial' > "$MY_SKILLS_ACTIVE_DIR/$1/references/notes.md"
  ln -s "$MY_SKILLS_ACTIVE_DIR/$1" "$MY_SKILLS_CLAUDE_SKILLS_DIR/$1"
}`;

  function installer(f: Fixture, body: string): void {
    fs.writeFileSync(f.stub, `#!/bin/bash\nset -eu\n${PLACE}\n${body}\n`);
  }

  function withInstalledSkills(): Fixture {
    const f = fixture();
    const agentDirs = [
      f.env.MY_SKILLS_CLAUDE_SKILLS_DIR ?? "",
      f.env.MY_SKILLS_GEMINI_SKILLS_DIR ?? "",
    ];
    for (const dir of agentDirs) fs.mkdirSync(dir, { recursive: true });
    for (const name of ["registered", "unregistered"]) {
      const dir = path.join(f.active, name);
      fs.mkdirSync(dir);
      fs.writeFileSync(path.join(dir, "SKILL.md"), `${name} original\n`);
      for (const agentDir of agentDirs)
        fs.symlinkSync(path.relative(agentDir, dir), path.join(agentDir, name));
    }
    fs.writeFileSync(
      f.env.MY_SKILLS_GLOBAL_LOCK_FILE ?? "",
      JSON.stringify({
        skills: {
          registered: { source: "owner/repo" },
          unregistered: { source: "owner/repo" },
        },
      })
    );
    fs.writeFileSync(
      path.join(f.catalog, "skills.lock.json"),
      JSON.stringify({
        version: 1,
        custom: { repo: "owner/catalog", skills: {} },
        vendor: {},
        external: { registered: { source: "owner/repo" } },
      })
    );
    return f;
  }

  function placement(f: Fixture): Record<string, unknown> {
    const files: Record<string, unknown> = {};
    const visit = (dir: string): void => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const file = path.join(dir, entry.name);
        const key = path.relative(f.root, file);
        if (entry.isSymbolicLink()) files[key] = fs.readlinkSync(file);
        else if (entry.isDirectory()) {
          files[key] = "directory";
          visit(file);
        } else {
          const text = fs.readFileSync(file, "utf8");
          files[key] = file.endsWith(".json") ? JSON.parse(text) : text;
        }
      }
    };
    for (const dir of [".agents", ".claude", ".gemini"])
      visit(path.join(f.home, dir));
    visit(f.catalog);
    return files;
  }

  const ALL_SKILLS = ["registered", "unregistered", "alpha", "beta"].flatMap(
    (name) => ["--skill", name]
  );

  function addAll(f: Fixture) {
    const result = Bun.spawnSync(
      [
        "bash",
        path.join(SKILLS_ADD_DIR, "skills-add"),
        "Owner/repo",
        ...ALL_SKILLS,
        "--no-commit",
      ],
      { cwd: REPO_ROOT, env: { ...f.env, MISE_YES: "1" } }
    );
    return {
      exitCode: result.exitCode,
      stdout: result.stdout.toString(),
      stderr: result.stderr.toString(),
    };
  }

  function expectRetryInstallsEverything(f: Fixture): void {
    installer(f, "place alpha\nplace beta");
    const retried = addAll(f);
    expect(retried.exitCode).toBe(0);
    expect(retried.stdout).toContain(
      "=== Done: registered unregistered, alpha, beta (--no-commit, commit skipped) ==="
    );
  }

  test.each([
    ["before writing anything", "exit 7", 7],
    ["partway through the second skill", "place alpha\nstart beta\nexit 7", 7],
    ["with only a folder that has no SKILL.md", "start alpha\nexit 7", 7],
    ["after placing every skill", "place alpha\nplace beta\nexit 7", 7],
  ])(
    "an install that fails %s leaves only what was there before",
    (_, body, exitCode) => {
      const f = withInstalledSkills();
      const before = placement(f);
      installer(f, body);
      expect(addAll(f).exitCode).toBe(exitCode);
      expect(placement(f)).toEqual(before);
      expectRetryInstallsEverything(f);
    },
    60_000
  );

  function startAddAll(f: Fixture) {
    return Bun.spawn(
      [
        "bash",
        path.join(SKILLS_ADD_DIR, "skills-add"),
        "Owner/repo",
        ...ALL_SKILLS,
        "--no-commit",
      ],
      {
        cwd: REPO_ROOT,
        env: { ...f.env, MISE_YES: "1" },
        stdout: "ignore",
        stderr: "ignore",
        detached: true,
      }
    );
  }

  function processGroupOf(leader: number): number[] {
    return Bun.spawnSync(["ps", "-axo", "pid=,pgid="])
      .stdout.toString()
      .trim()
      .split("\n")
      .map((line) => line.trim().split(/\s+/).map(Number))
      .flatMap(([pid, pgid]) => (pid && pgid === leader ? [pid] : []));
  }

  async function untilWritten(file: string): Promise<void> {
    while (!fs.existsSync(file)) await Bun.sleep(20);
  }

  test.each(["SIGINT", "SIGTERM", "SIGHUP"] as const)(
    "%s from the terminal during the cleanup does not stop it",
    async (signal) => {
      const f = withInstalledSkills();
      const before = placement(f);
      installer(f, "place alpha\nstart beta\nexit 7");
      const cleaning = path.join(f.root, "cleaning");
      const trashStub = f.env.MY_SKILLS_TRASH_BIN ?? "";
      const moveToTrash = fs.readFileSync(trashStub, "utf8").split("\n")[1];
      fs.writeFileSync(
        trashStub,
        `#!/bin/sh\ntouch '${cleaning}'\nsleep 1\n${moveToTrash}\n`
      );
      const added = startAddAll(f);
      await untilWritten(cleaning);
      for (const pid of processGroupOf(added.pid)) process.kill(pid, signal);
      expect(await added.exited).toBe(7);
      expect(placement(f)).toEqual(before);
    },
    60_000
  );

  test("Ctrl-C during the install leaves only what was there before", async () => {
    const f = withInstalledSkills();
    const before = placement(f);
    const started = path.join(f.root, "started");
    installer(f, `place alpha\nstart beta\n: > '${started}'\nexec sleep 20`);
    const added = startAddAll(f);
    await untilWritten(started);
    for (const pid of processGroupOf(added.pid)) process.kill(pid, "SIGINT");
    expect(await added.exited).toBe(130);
    expect(placement(f)).toEqual(before);
    expectRetryInstallsEverything(f);
  }, 60_000);

  test.each([
    ["SIGTERM", 143],
    ["SIGHUP", 129],
  ] as const)(
    "%s to skills-add alone leaves nothing the CLI writes afterwards",
    async (signal, exitCode) => {
      const f = withInstalledSkills();
      const before = placement(f);
      const started = path.join(f.root, "started");
      const finished = path.join(f.root, "finished");
      installer(
        f,
        `place alpha
touch '${started}'
sleep 1
place beta
touch '${finished}'`
      );
      const added = startAddAll(f);
      await untilWritten(started);
      added.kill(signal);
      expect(await added.exited).toBe(exitCode);
      await untilWritten(finished);
      expect(placement(f)).toEqual(before);
      expectRetryInstallsEverything(f);
    },
    60_000
  );

  test("a registration that fails on the second skill leaves only what was there before", () => {
    const f = withInstalledSkills();
    const before = placement(f);
    const bun = path.join(f.root, "bin/bun");
    fs.writeFileSync(
      bun,
      `#!/bin/bash
case "$*" in *register-skill-lock.ts*" beta "*) exit 9 ;; esac
exec '${process.execPath}' "$@"
`,
      { mode: 0o755 }
    );
    installer(f, "place alpha\nplace beta");
    const added = addAll(f);
    fs.unlinkSync(bun);
    expect(added.exitCode).toBe(9);
    expect(placement(f)).toEqual(before);
    expectRetryInstallsEverything(f);
  }, 60_000);

  test("a skill the CLI left without SKILL.md is not kept when the rest succeed", () => {
    const f = withInstalledSkills();
    installer(f, "place alpha\nstart beta");
    const added = addAll(f);
    expect(added.exitCode).toBe(0);
    expect(added.stdout).toContain(
      "Warning: beta was not installed; not registering"
    );
    expect(Object.keys(placement(f)).filter((key) => /beta/.test(key))).toEqual(
      []
    );
    expect(fs.existsSync(path.join(f.active, "alpha/SKILL.md"))).toBe(true);
  }, 60_000);

  test.each([
    ["an archived skill", "archive", "SKILL.md"],
    ["an Active folder without SKILL.md", "active", "notes.md"],
  ] as const)(
    "%s from the same source survives a failed install",
    (_, place, file) => {
      const f = withInstalledSkills();
      const base = {
        archive: path.join(f.home, ".agents/skills-archive"),
        active: f.active,
      }[place];
      fs.mkdirSync(path.join(base, "beta"), { recursive: true });
      fs.writeFileSync(path.join(base, "beta", file), "original");
      const cliLock = f.env.MY_SKILLS_GLOBAL_LOCK_FILE ?? "";
      const lock = JSON.parse(fs.readFileSync(cliLock, "utf8"));
      lock.skills.beta = { source: "owner/repo" };
      fs.writeFileSync(cliLock, JSON.stringify(lock));
      const before = placement(f);
      const argsFile = path.join(f.root, "args.txt");
      installer(f, `echo "$@" > '${argsFile}'\nplace alpha\nexit 7`);
      expect(addAll(f).exitCode).toBe(7);
      expect(fs.readFileSync(argsFile, "utf8")).toContain("--skill beta");
      expect(placement(f)).toEqual(before);
    },
    60_000
  );

  const RELINK = `relink() {
  rm "$MY_SKILLS_CLAUDE_SKILLS_DIR/$1"
  ln -s "$MY_SKILLS_ACTIVE_DIR/$1" "$MY_SKILLS_CLAUDE_SKILLS_DIR/$1"
}
copy_over_link() {
  rm "$MY_SKILLS_CLAUDE_SKILLS_DIR/$1"
  mkdir "$MY_SKILLS_CLAUDE_SKILLS_DIR/$1"
  printf 'copied' > "$MY_SKILLS_CLAUDE_SKILLS_DIR/$1/SKILL.md"
}`;

  test.each([
    ["fails before writing", "exit 7", 7],
    ["fails after replacing the link", "relink beta\nexit 7", 7],
    [
      "fails after replacing the link with a copy",
      "copy_over_link beta\nexit 7",
      7,
    ],
    ["succeeds without installing it", "place alpha", 0],
    [
      "succeeds without installing it after replacing the link",
      "place alpha\nrelink beta",
      0,
    ],
  ])(
    "links the user made themselves survive when the CLI %s",
    (_, body, exitCode) => {
      const f = withInstalledSkills();
      const own = path.join(f.root, "dev/beta");
      fs.mkdirSync(own, { recursive: true });
      const links = [
        path.join(f.env.MY_SKILLS_CLAUDE_SKILLS_DIR ?? "", "beta"),
        path.join(f.env.MY_SKILLS_GEMINI_SKILLS_DIR ?? "", "beta"),
      ];
      const targets = [own, path.join(f.root, "no longer there")];
      links.forEach((link, i) => fs.symlinkSync(targets[i] ?? "", link));
      installer(f, `${RELINK}\n${body}`);
      expect(addAll(f).exitCode).toBe(exitCode);
      expect(links.map((link) => fs.readlinkSync(link))).toEqual(targets);
      expect(fs.existsSync(path.join(f.active, "beta"))).toBe(false);
    },
    60_000
  );

  function failTrashFor(f: Fixture, pattern: string): void {
    const trashStub = f.env.MY_SKILLS_TRASH_BIN ?? "";
    const [shebang, moveToTrash] = fs
      .readFileSync(trashStub, "utf8")
      .split("\n");
    fs.writeFileSync(
      trashStub,
      `${shebang}\ncase "$1" in ${pattern}) exit 1 ;; esac\n${moveToTrash}\n`
    );
  }

  function cliRegistrations(f: Fixture): string[] {
    const file = f.env.MY_SKILLS_GLOBAL_LOCK_FILE ?? "";
    return Object.keys(JSON.parse(fs.readFileSync(file, "utf8")).skills);
  }

  test("a retry registers the skills that could not be moved to the trash", () => {
    const f = withInstalledSkills();
    installer(f, "place alpha\nplace beta\nexit 7");
    failTrashFor(f, "*");
    expect(addAll(f).exitCode).toBe(7);
    expect(cliRegistrations(f)).toEqual([
      "registered",
      "unregistered",
      "alpha",
      "beta",
    ]);
    installer(f, "exit 9");
    const retried = addAll(f);
    expect(retried.exitCode).toBe(0);
    expect(retried.stdout).toContain(
      "=== Done: registered unregistered, alpha, beta "
    );
  }, 60_000);

  test("one skill that cannot be moved to the trash does not stop the rest of the cleanup", () => {
    const f = withInstalledSkills();
    const own = path.join(f.root, "dev/beta");
    fs.mkdirSync(own, { recursive: true });
    const link = path.join(f.env.MY_SKILLS_CLAUDE_SKILLS_DIR ?? "", "beta");
    fs.symlinkSync(own, link);
    installer(f, `place alpha\nrm '${link}'\nplace beta\nexit 7`);
    failTrashFor(f, "*/alpha");
    const failed = addAll(f);
    expect(failed.exitCode).toBe(7);
    expect(failed.stderr).toContain(
      "the incomplete install was not fully removed"
    );
    expect(cliRegistrations(f)).toEqual([
      "registered",
      "unregistered",
      "alpha",
    ]);
    expect(fs.readdirSync(f.active).sort()).toEqual([
      "alpha",
      "registered",
      "unregistered",
    ]);
    expect(fs.readlinkSync(link)).toBe(own);
  }, 60_000);

  test("an unfiltered new install keeps the upstream name", () => {
    const f = fixture();
    expect(f.runUnfiltered().exitCode).toBe(0);
    expect(fs.existsSync(path.join(f.active, "alpha/SKILL.md"))).toBe(true);
  }, 60_000);

  test("an unfiltered install never passes a colliding name to the skills CLI", () => {
    const f = fixture();
    fs.mkdirSync(path.join(f.active, "alpha"));
    fs.writeFileSync(path.join(f.active, "alpha/SKILL.md"), "original");
    const argsFile = path.join(f.root, "args.txt");
    fs.writeFileSync(
      f.stub,
      `#!/bin/bash\necho "$@" > '${argsFile}'\nmkdir -p "$MY_SKILLS_ACTIVE_DIR/beta"\nprintf 'new' > "$MY_SKILLS_ACTIVE_DIR/beta/SKILL.md"\n`
    );
    expect(f.runUnfiltered().exitCode).toBe(0);
    const args = fs.readFileSync(argsFile, "utf8");
    expect(args).toContain("--skill beta");
    expect(args).not.toContain("--skill alpha");
    expect(fs.readFileSync(path.join(f.active, "alpha/SKILL.md"), "utf8")).toBe(
      "original"
    );
    expect(
      Object.keys(
        JSON.parse(
          fs.readFileSync(path.join(f.catalog, "skills.lock.json"), "utf8")
        ).external
      )
    ).toEqual(["beta"]);
  }, 60_000);

  test("an unregistered directory installed from the same source is registered", () => {
    const f = fixture();
    fs.mkdirSync(path.join(f.active, "alpha"));
    fs.writeFileSync(path.join(f.active, "alpha/SKILL.md"), "original");
    const argsFile = path.join(f.root, "args.txt");
    fs.writeFileSync(
      f.stub,
      `#!/bin/bash\necho "$@" > '${argsFile}'\nprintf 'overwritten' > "$MY_SKILLS_ACTIVE_DIR/alpha/SKILL.md"\n`
    );
    fs.writeFileSync(
      path.join(f.root, "home/.agents/.skill-lock.json"),
      JSON.stringify({ skills: { alpha: { source: "owner/Repo" } } })
    );
    expect(f.run([]).exitCode).toBe(0);
    expect(fs.existsSync(argsFile)).toBe(false);
    expect(fs.readFileSync(path.join(f.active, "alpha/SKILL.md"), "utf8")).toBe(
      "original"
    );
    expect(
      Object.keys(
        JSON.parse(
          fs.readFileSync(path.join(f.catalog, "skills.lock.json"), "utf8")
        ).external
      )
    ).toEqual(["alpha"]);
  }, 60_000);

  test("an unmanaged upstream directory is skipped, not namespaced", () => {
    const f = fixture();
    fs.mkdirSync(path.join(f.active, "alpha"));
    fs.writeFileSync(path.join(f.active, "alpha/SKILL.md"), "original");
    expect(f.run([]).exitCode).toBe(0);
    expect(fs.readFileSync(path.join(f.active, "alpha/SKILL.md"), "utf8")).toBe(
      "original"
    );
    expect(fs.existsSync(path.join(f.active, "owner--alpha"))).toBe(false);
  }, 20_000);
});

describe("skills CLI pin", () => {
  test("shell entrypoints run the same pinned version as the backend", async () => {
    const { SKILLS_CLI_PACKAGE } = await import("../app/backend/domain/config");
    expect(SKILLS_CLI_PACKAGE).toMatch(/^skills@\d+\.\d+\.\d+$/);
    for (const script of [
      ".agents/skills/skills-add/scripts/run-skills-cli.sh",
      ".agents/skills/skills-restore/scripts/skills-restore",
    ]) {
      const text = fs.readFileSync(path.join(REPO_ROOT, script), "utf8");
      expect(text).toContain(`SKILLS_CLI_PACKAGE="${SKILLS_CLI_PACKAGE}"`);
    }
  });
});

describe("skills CLI telemetry opt-out", () => {
  /** 呼ばれるたびに DO_NOT_TRACK と argv を 1 行ずつ記録する stub。 */
  function recorder(bin: string, name: string, log: string, exit = 0): void {
    fs.mkdirSync(bin, { recursive: true });
    const file = path.join(bin, name);
    fs.writeFileSync(
      file,
      `#!/usr/bin/env bash\necho "${name} DO_NOT_TRACK=\${DO_NOT_TRACK:-} $*" >> "${log}"\nexit ${exit}\n`
    );
    fs.chmodSync(file, 0o755);
  }

  function cleanEnv(extra: Record<string, string>): Record<string, string> {
    // runBash は process.env を重ねるので、削除ではなく空にして持ち込みを防ぐ。
    return isolatedHomeEnv(EMPTY_HOME, { ...extra, DO_NOT_TRACK: "" });
  }

  function calls(log: string): string[] {
    return fs.readFileSync(log, "utf8").trim().split("\n");
  }

  test("run-skills-cli.sh sets DO_NOT_TRACK on bunx and the npx fallback", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "mgmt-telemetry-"));
    const bin = path.join(root, "bin");
    const log = path.join(root, "calls.log");
    recorder(bin, "bunx", log, 1);
    recorder(bin, "npx", log);
    const result = Bun.spawnSync(
      [
        "bash",
        "-c",
        `source "${SKILLS_ADD_DIR}/run-skills-cli.sh"; skills_cli add owner/repo -y`,
      ],
      { env: cleanEnv({ PATH: `${bin}:${process.env.PATH ?? ""}` }) }
    );
    expect(result.exitCode).toBe(0);
    const lines = calls(log);
    expect(lines).toHaveLength(2);
    for (const line of lines) expect(line).toContain("DO_NOT_TRACK=1 skills@");
  });

  test("restore-lock --install and skills-restore set DO_NOT_TRACK", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "mgmt-telemetry-"));
    const catalog = path.join(root, "catalog");
    fs.mkdirSync(catalog, { recursive: true });
    const lock = path.join(catalog, "skills.lock.json");
    fs.writeFileSync(
      lock,
      JSON.stringify({
        version: 1,
        custom: { repo: "owner/catalog", skills: {} },
        external: { external: { source: "owner/external" } },
        vendor: {},
      })
    );
    const bin = path.join(root, "bin");
    const log = path.join(root, "calls.log");
    recorder(bin, "npx", log);
    const env = cleanEnv({
      HOME: path.join(root, "home"),
      PATH: `${bin}:${process.env.PATH ?? ""}`,
    });

    const direct = Bun.spawnSync(
      [
        process.execPath,
        path.join(
          REPO_ROOT,
          ".agents/skills/skills-restore/scripts/restore-lock.ts"
        ),
        "--install",
        lock,
      ],
      { env }
    );
    expect(direct.exitCode).toBe(0);
    expect(calls(log)).toEqual([
      expect.stringContaining("npx DO_NOT_TRACK=1 skills@"),
    ]);

    // skills-restore の呼び出しは別のログへ記録し、上の結果と混ぜない。
    const restoreBin = path.join(root, "restore-bin");
    const restoreLog = path.join(root, "restore-calls.log");
    recorder(restoreBin, "npx", restoreLog);
    const restore = runBash(SKILLS_RESTORE, ["--catalog-dir", catalog], {
      env: { ...env, PATH: `${restoreBin}:${process.env.PATH ?? ""}` },
    });
    expect(restore.exitCode).toBe(0);
    const lines = calls(restoreLog);
    expect(lines.length).toBeGreaterThanOrEqual(3);
    for (const line of lines) expect(line).toContain("DO_NOT_TRACK=1 skills@");
  }, 20_000);
});

describe("SkillSpector inspection", () => {
  const SKILLS_ADD = path.join(
    REPO_ROOT,
    ".agents/skills/skills-add/scripts/skills-add"
  );
  const PLACE_SKILLS = [
    "#!/bin/bash",
    'while [ "$#" -gt 0 ]; do',
    '  if [ "$1" = "--skill" ]; then',
    '    mkdir -p "$MY_SKILLS_ACTIVE_DIR/$2"',
    '    printf -- \'---\\nname: %s\\ndescription: fixture\\n---\\n\' "$2" > "$MY_SKILLS_ACTIVE_DIR/$2/SKILL.md"',
    "    shift",
    "  fi",
    "  shift",
    "done",
    'exit "${INSTALL_EXIT:-0}"',
  ].join("\n");

  function sandbox(external: Record<string, unknown>) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "mgmt-inspection-"));
    const catalog = path.join(root, "catalog");
    const bin = path.join(root, "bin");
    fs.mkdirSync(catalog);
    fs.mkdirSync(bin);
    fs.writeFileSync(
      path.join(catalog, "skills.lock.json"),
      JSON.stringify({
        version: 1,
        custom: { repo: "owner/catalog", skills: {} },
        external,
        vendor: {},
      })
    );
    const candidates = path.join(root, "candidates.json");
    fs.writeFileSync(
      candidates,
      JSON.stringify([
        { name: "paper-crane", path: "skills/paper-crane/SKILL.md" },
      ])
    );
    const script = (name: string, body: string): string => {
      const file = path.join(bin, name);
      fs.writeFileSync(file, body, { mode: 0o755 });
      return file;
    };
    script("npx", PLACE_SKILLS);
    script("gh", "#!/bin/bash\nexit 1\n");
    const env = isolatedHomeEnv(path.join(root, "home"), {
      PATH: `${bin}:${process.env.PATH ?? ""}`,
      MY_SKILLS_CATALOG_DIR: catalog,
      MY_SKILLS_ACTIVE_DIR: path.join(root, "active"),
      MY_SKILLS_CLAUDE_SKILLS_DIR: path.join(root, "claude"),
      MY_SKILLS_GEMINI_SKILLS_DIR: path.join(root, "gemini"),
      MY_SKILLS_ADD_BIN: script("add", PLACE_SKILLS),
      MY_SKILLS_EXTERNAL_CANDIDATES_FILE: candidates,
      MY_SKILLS_INSPECTIONS_DIR: path.join(root, "reports"),
      MY_SKILLS_SKILLSPECTOR_BIN: path.join(bin, "skillspector"),
    });
    return { catalog, env };
  }

  const ADD_ARGS = ["owner/fixtures", "--skill", "paper-crane", "--no-commit"];

  test("skills-add は終了コードを変えず、検査していない skill を知らせる", () => {
    const { env } = sandbox({});
    const added = runBash(SKILLS_ADD, ADD_ARGS, { env });
    expect(added.stderr).toContain(
      "Warning: not inspected: paper-crane: SkillSpector 2.14.0 is not installed"
    );
    expect(added.exitCode).toBe(0);
  }, 20_000);

  test("skills-add は呼び出し側が検査するときは検査しない", () => {
    const { env } = sandbox({});
    const added = runBash(SKILLS_ADD, ADD_ARGS, {
      env: { ...env, MY_SKILLS_INSPECTION: "caller" },
    });
    expect(added.exitCode).toBe(0);
    expect(added.stderr).not.toContain("not inspected");
  }, 20_000);

  function restore(
    external: Record<string, unknown>,
    prepare: (env: Record<string, string>) => Record<string, string>
  ): { exitCode: number; stderr: string } {
    const { catalog, env } = sandbox(external);
    const restored = Bun.spawnSync(
      [
        process.execPath,
        path.join(
          REPO_ROOT,
          ".agents/skills/skills-restore/scripts/restore-lock.ts"
        ),
        "--install",
        path.join(catalog, "skills.lock.json"),
      ],
      { env: { ...env, ...prepare(env) } }
    );
    return {
      exitCode: restored.exitCode,
      stderr: restored.stderr.toString(),
    };
  }

  const ALIASED = {
    "owner--kettle": { source: "owner/fixtures", installSkill: "tin-kettle" },
  };

  test("restore は途中で失敗しても、置いた skill を検査に回す", () => {
    const restored = restore(
      { "tin-kettle": { source: "owner/fixtures" } },
      () => ({ INSTALL_EXIT: "7" })
    );
    expect(restored.exitCode).toBe(7);
    expect(restored.stderr).toContain("Warning: not inspected: tin-kettle:");
  }, 20_000);

  test("restore は別名に移す前に失敗して残った skill も検査に回す", () => {
    const restored = restore(ALIASED, (env) => {
      fs.mkdirSync(env.MY_SKILLS_ACTIVE_DIR ?? "", { recursive: true });
      return { INSTALL_EXIT: "7" };
    });
    expect(restored.exitCode).toBe(7);
    expect(restored.stderr).toContain("Warning: not inspected: tin-kettle:");
  }, 20_000);

  test("restore は退避して元に戻した skill を検査に回さない", () => {
    const restored = restore(ALIASED, (env) => {
      const kept = path.join(env.MY_SKILLS_ACTIVE_DIR ?? "", "tin-kettle");
      fs.mkdirSync(kept, { recursive: true });
      fs.writeFileSync(path.join(kept, "SKILL.md"), "kept\n");
      return { INSTALL_EXIT: "7" };
    });
    expect(restored.exitCode).toBe(7);
    expect(restored.stderr).not.toContain("not inspected");
  }, 20_000);

  test("restore は配置の後で例外が出ても、置いた skill を検査に回す", () => {
    const restored = restore(ALIASED, (env) => {
      fs.mkdirSync(env.MY_SKILLS_ACTIVE_DIR ?? "", { recursive: true });
      fs.writeFileSync(env.MY_SKILLS_CLAUDE_SKILLS_DIR ?? "", "");
      return {};
    });
    expect(restored.exitCode).not.toBe(0);
    expect(restored.stderr).toContain("Warning: not inspected: owner--kettle:");
    expect(restored.stderr).toContain("EEXIST");
  }, 20_000);
});

describe("check-vendor-updates", () => {
  test("reads the skills check output from --check-output, not a fixed /tmp path", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "mgmt-vendor-check-"));
    fs.writeFileSync(
      path.join(root, "skills.lock.json"),
      JSON.stringify({
        version: 1,
        custom: { repo: "owner/catalog", skills: {} },
        external: { "zz-unit-alpha": { source: "owner/alpha" } },
        vendor: {},
      })
    );
    const checkOutput = path.join(root, "skills-check.txt");
    fs.writeFileSync(checkOutput, "\x1b[32m✓\x1b[0m Updated zz-unit-alpha\n");
    const result = Bun.spawnSync(
      [
        process.execPath,
        path.join(
          REPO_ROOT,
          ".agents/skills/check-vendor-updates/scripts/check-vendor-updates.ts"
        ),
        "--catalog-dir",
        root,
        "--check-output",
        checkOutput,
      ],
      { env: isolatedHomeEnv(path.join(root, "home")) }
    );
    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString()).toContain(
      "✅ zz-unit-alpha  (owner/alpha)"
    );
  });

  test.each([
    ["check-vendor-updates.ts", "❓ zz-unit-beta  (owner/beta)"],
    ["register_unmanaged.ts", "owner/beta"],
  ])(
    "%s takes unmanaged skill sources from the CLI lock under XDG_STATE_HOME",
    (script, expected) => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), "mgmt-vendor-xdg-"));
      const home = path.join(root, "home");
      const stateHome = path.join(root, "state");
      fs.mkdirSync(path.join(home, ".agents/skills/zz-unit-beta"), {
        recursive: true,
      });
      fs.mkdirSync(path.join(stateHome, "skills"), { recursive: true });
      fs.writeFileSync(
        path.join(stateHome, "skills", ".skill-lock.json"),
        JSON.stringify({
          version: 3,
          skills: {
            "zz-unit-beta": {
              source: "owner/beta",
              skillPath: "skills/zz-unit-beta/SKILL.md",
            },
          },
        })
      );
      fs.writeFileSync(
        path.join(root, "skills.lock.json"),
        JSON.stringify({
          version: 1,
          custom: { repo: "owner/catalog", skills: {} },
          external: {},
          vendor: {},
        })
      );
      const result = Bun.spawnSync(
        [
          process.execPath,
          path.join(
            REPO_ROOT,
            ".agents/skills/check-vendor-updates/scripts",
            script
          ),
          "--dry-run",
        ],
        {
          cwd: root,
          env: {
            ...process.env,
            HOME: home,
            MY_SKILLS_CATALOG_DIR: root,
            MY_SKILLS_GLOBAL_LOCK_FILE: "",
            XDG_STATE_HOME: stateHome,
          },
        }
      );
      expect(result.exitCode).toBe(0);
      expect(result.stdout.toString()).toContain(expected);
    }
  );
});
