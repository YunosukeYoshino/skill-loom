import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HOME_OVERRIDES } from "../../tests/lib/isolated-home-env";

const REPO_ROOT = join(import.meta.dir, "../..");
const SELF = "app/backend/real-home-writes.test.ts";
const CLI_WRAPPER = ".agents/skills/skills-add/scripts/run-skills-cli.sh";
const SCRIPT = /(\.(ts|tsx|js|sh)|\/[^/.]+)$/;

type Rule = {
  name: string;
  finds: (source: string, path: string) => boolean;
  allowedIn: string[];
  instead: string;
};

const TRASH_COMMAND = /\/usr\/bin\/trash|\[\s*["'`]trash["'`]/;
const SHELL_HOME = /(^|[\s;(])HOME=/m;
const INHERITED_ENV_WITH_HOME = /\.\.\.\(?process\.env\b[^}]*\bHOME:/;

// Sets the state home that a --dry-run script reads, and writes nothing:
// https://github.com/YunosukeYoshino/skill-loom/pull/92
const DRY_RUN_COMMAND = {
  path: "tests/management-skills.test.ts",
  source:
    'path.join( REPO_ROOT, ".agents/skills/check-vendor-updates/scripts", script ), "--dry-run", ], { cwd: root, env: { ...process.env, HOME: home, MY_SKILLS_CATALOG_DIR: root, MY_SKILLS_GLOBAL_LOCK_FILE: "", XDG_STATE_HOME: stateHome, }, }',
};

const RULES: Rule[] = [
  {
    name: "the real trash is reached only where the product trashes a user's skill",
    finds: (source) => TRASH_COMMAND.test(source),
    allowedIn: [
      "app/backend/domain/config.ts",
      ".agents/skills/vendor-fork/scripts/skills-sync-upstream",
    ],
    instead:
      "Delete your own temporary files with rmSync(path, { recursive: true, force: true }) or rm -rf. The trash belongs to the user, and no variable redirects it.",
  },
  {
    name: "a shell script does not replace HOME by hand",
    finds: (source) => SHELL_HOME.test(source),
    allowedIn: [CLI_WRAPPER, "e2e/serve.sh", "tests/lib/isolated-home.sh"],
    instead: `Call skills_cli_in_home from ${CLI_WRAPPER}. XDG_STATE_HOME, CODEX_HOME and others win over HOME, so the CLI would still write to the user's own files.`,
  },
  {
    name: "a test does not replace HOME alone in an inherited environment",
    finds: (source, path) => {
      const code = source.replace(/\s+/g, " ");
      return INHERITED_ENV_WITH_HOME.test(
        path === DRY_RUN_COMMAND.path
          ? code.replaceAll(DRY_RUN_COMMAND.source, "")
          : code
      );
    },
    allowedIn: [],
    instead:
      "Build the environment with isolatedHomeEnv(home, extra) from tests/lib/isolated-home-env.ts. It drops the variables that win over HOME.",
  },
];

function trackedScripts(): string[] {
  const listed = Bun.spawnSync(
    ["git", "ls-files", "-z", "app", "scripts", "tests", "e2e", ".agents"],
    { cwd: REPO_ROOT }
  );
  return listed.stdout
    .toString()
    .split("\0")
    .filter((path) => SCRIPT.test(path) && path !== SELF);
}

describe("code that means to stay out of the user's real home", () => {
  test.each(RULES)("$name", ({ finds, allowedIn, instead }) => {
    const offenders = trackedScripts().filter(
      (path) =>
        !allowedIn.includes(path) &&
        finds(readFileSync(join(REPO_ROOT, path), "utf8"), path)
    );
    expect(offenders, instead).toEqual([]);
  });

  test("the rules recognise each way this has gone wrong", () => {
    const [trash, shellHome, testHome] = RULES.map(
      ({ finds }) =>
        (source: string) =>
          finds(source, "any.test.ts")
    );
    expect(trash!('Bun.spawnSync(["/usr/bin/trash", root])')).toBe(true);
    expect(trash!('Bun.spawnSync(["trash", root])')).toBe(true);
    expect(shellHome!('if ! HOME="$tmp" skills_cli add; then')).toBe(true);
    expect(shellHome!("XDG_STATE_HOME=/x")).toBe(false);
    expect(testHome!("env: { ...process.env, A: b, HOME: home }")).toBe(true);
    expect(
      testHome!("env: { ...process.env, HOME: home, XDG_STATE_HOME: s }")
    ).toBe(true);
  });

  test("only the known --dry-run command is exempt, and only in its own file", () => {
    const replacesHome = RULES[2]!.finds;
    const { path, source } = DRY_RUN_COMMAND;
    const env = source.slice(source.indexOf("env: {"));
    expect(replacesHome(source, path)).toBe(false);
    expect(replacesHome(source, "other.test.ts")).toBe(true);
    expect(replacesHome(env, path)).toBe(true);
    expect(replacesHome(`${source} ${env}`, path)).toBe(true);
    expect(replacesHome(source.replace('"--dry-run", ', ""), path)).toBe(true);
    expect(
      replacesHome(source.replace("check-vendor-updates", "vendor-fork"), path)
    ).toBe(true);
    expect(
      replacesHome(source.replace("stateHome,", "stateHome, A: b,"), path)
    ).toBe(true);
  });

  test("the e2e server starts with every home variable unset or in its sandbox", () => {
    const names = ["HOME", ...HOME_OVERRIDES];
    const bin = mkdtempSync(join(tmpdir(), "e2e-serve-env-"));
    try {
      writeFileSync(join(bin, "bash"), "#!/bin/sh\n", { mode: 0o755 });
      writeFileSync(join(bin, "bun"), "#!/bin/sh\nenv\n", { mode: 0o755 });
      const served = Bun.spawnSync(["/bin/bash", "e2e/serve.sh", "0"], {
        cwd: REPO_ROOT,
        env: {
          ...Object.fromEntries(names.map((name) => [name, "/user"])),
          PATH: `${bin}:${process.env.PATH}`,
        },
      });
      expect(served.exitCode).toBe(0);
      const homes = served.stdout
        .toString()
        .split("\n")
        .filter((line) => names.includes(line.split("=")[0]!));
      expect(homes.length).toBeGreaterThan(0);
      expect(
        homes.filter((line) => !line.includes("/e2e/.e2e/sandbox/"))
      ).toEqual([]);
    } finally {
      rmSync(bin, { recursive: true, force: true });
    }
  });
});
