import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HOME_OVERRIDES } from "../../tests/lib/isolated-home-env";

const REPO_ROOT = join(import.meta.dir, "../..");
const SELF = "app/backend/real-home-writes.test.ts";
const CLI_WRAPPER = ".agents/skills/skills-add/scripts/run-skills-cli.sh";
const SCRIPT = /(\.(ts|tsx|js|sh)|\/[^/.]+)$/;

type Rule = {
  name: string;
  finds: (source: string) => boolean;
  allowedIn: string[];
  instead: string;
};

const TRASH_COMMAND = /\/usr\/bin\/trash|\[\s*["'`]trash["'`]/;
const SHELL_HOME = /(^|[\s;(])HOME=/m;
const INHERITED_ENV_WITH_HOME = /\.\.\.\(?process\.env\b[^}]*\bHOME:[^}]*/g;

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
    allowedIn: [CLI_WRAPPER, "e2e/serve.sh"],
    instead: `Call skills_cli_in_home from ${CLI_WRAPPER}. XDG_STATE_HOME, CODEX_HOME and others win over HOME, so the CLI would still write to the user's own files.`,
  },
  {
    name: "a test does not replace HOME alone in an inherited environment",
    finds: (source) =>
      (source.match(INHERITED_ENV_WITH_HOME) ?? []).some(
        (env) => !env.includes("XDG_STATE_HOME:")
      ),
    allowedIn: [],
    instead:
      "Build the environment with isolatedHomeEnv(home, extra) from tests/lib/isolated-home-env.ts. It drops the variables that win over HOME.",
  },
];

function trackedScripts(): string[] {
  const listed = Bun.spawnSync(
    ["git", "ls-files", "app", "scripts", "tests", "e2e", ".agents"],
    { cwd: REPO_ROOT }
  );
  return listed.stdout
    .toString()
    .split("\n")
    .filter((path) => SCRIPT.test(path) && path !== SELF);
}

describe("code that means to stay out of the user's real home", () => {
  test.each(RULES)("$name", ({ finds, allowedIn, instead }) => {
    const offenders = trackedScripts().filter(
      (path) =>
        !allowedIn.includes(path) &&
        finds(readFileSync(join(REPO_ROOT, path), "utf8"))
    );
    expect(offenders, instead).toEqual([]);
  });

  test("the rules recognise each way this has gone wrong", () => {
    const [trash, shellHome, testHome] = RULES.map((rule) => rule.finds);
    expect(trash!('Bun.spawnSync(["/usr/bin/trash", root])')).toBe(true);
    expect(trash!('Bun.spawnSync(["trash", root])')).toBe(true);
    expect(shellHome!('if ! HOME="$tmp" skills_cli add; then')).toBe(true);
    expect(shellHome!("XDG_STATE_HOME=/x")).toBe(false);
    expect(testHome!("env: { ...process.env, A: b, HOME: home }")).toBe(true);
    expect(
      testHome!("env: { ...process.env, HOME: home, XDG_STATE_HOME: s }")
    ).toBe(false);
  });

  test("the e2e server drops every variable that wins over HOME", () => {
    const serve = readFileSync(join(REPO_ROOT, "e2e/serve.sh"), "utf8");
    expect(HOME_OVERRIDES.filter((name) => !serve.includes(name))).toEqual([]);
  });
});
