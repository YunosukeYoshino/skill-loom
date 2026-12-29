import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CLI = join(import.meta.dir, "cli.ts");
const CLI_BANNER = "Installed 1 skill";

const FAKE_SKILLS_CLI = `#!/bin/sh
echo "${CLI_BANNER}"
mkdir -p "$HOME/.agents/skills/paper-crane"
echo "# paper-crane" > "$HOME/.agents/skills/paper-crane/SKILL.md"
`;

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "cli-json-stdout-"));
  for (const dir of ["home", "catalog/shared-decks", "catalog/project-decks"])
    mkdirSync(join(root, dir), { recursive: true });
  writeFileSync(
    join(root, "catalog", "skills.lock.json"),
    JSON.stringify({
      version: 1,
      custom: { repo: "example/catalog", skills: {} },
      external: {
        "paper-crane": {
          source: "example/skills",
          sourceUrl: "https://github.com/example/skills.git",
          skillPath: "skills/paper-crane/SKILL.md",
        },
      },
      vendor: {},
    })
  );
  writeFileSync(
    join(root, "catalog", "project-decks", "folding.json"),
    JSON.stringify({ name: "folding", extends: [], skills: ["paper-crane"] })
  );
  writeFileSync(join(root, "skills-cli"), FAKE_SKILLS_CLI);
  chmodSync(join(root, "skills-cli"), 0o755);
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

function run(args: string[]) {
  const result = Bun.spawnSync([process.execPath, CLI, ...args], {
    env: {
      PATH: process.env.PATH ?? "",
      HOME: join(root, "home"),
      TMPDIR: root,
      MY_SKILLS_CATALOG_DIR: join(root, "catalog"),
      MY_SKILLS_ADD_BIN: join(root, "skills-cli"),
      MY_SKILLS_SKILLSPECTOR_BIN: join(root, "no-skillspector"),
      MY_SKILLS_AUTO_COMMIT: "0",
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    exitCode: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}

describe("a command that installs an external skill", () => {
  test.each([
    ["all", ["all", "--apply", "--yes", "--json"]],
    ["install-deck", ["install-deck", "folding", "--json"]],
  ])("%s --json keeps stdout to one JSON object", (_name, args) => {
    const { exitCode, stdout, stderr } = run(args);
    expect({ exitCode, stderr }).toMatchObject({ exitCode: 0 });
    expect(stdout.trim().split("\n")).toHaveLength(1);
    expect(JSON.parse(stdout)).toBeObject();
    expect(stderr).toContain(CLI_BANNER);
  });

  test("the text output still shows the skills CLI on stdout", () => {
    const { exitCode, stdout, stderr } = run(["install-deck", "folding"]);
    expect({ exitCode, stderr }).toMatchObject({ exitCode: 0 });
    expect(stdout).toContain(CLI_BANNER);
  });
});
