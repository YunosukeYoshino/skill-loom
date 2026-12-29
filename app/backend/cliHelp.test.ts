import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const REPO_ROOT = join(import.meta.dir, "..", "..");
const LAUNCHER = join(REPO_ROOT, "skill-loom");

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "cli-help-"));
  cpSync(join(REPO_ROOT, "examples", "catalog"), join(root, "catalog"), {
    recursive: true,
  });
  mkdirSync(join(root, "project"));
  mkdirSync(join(root, "home", ".agents", "skills", "demo"), {
    recursive: true,
  });
  writeFileSync(
    join(root, "home", ".agents", "skills", "demo", "SKILL.md"),
    "# demo\n"
  );
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

function run(args: string[], catalog = join(root, "catalog")) {
  const result = Bun.spawnSync([LAUNCHER, ...args], {
    env: {
      PATH: process.env.PATH ?? "",
      HOME: join(root, "home"),
      TMPDIR: tmpdir(),
      BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0",
      MY_SKILLS_CATALOG_DIR: catalog,
      MY_SKILLS_ADD_BIN: "/usr/bin/false",
      MY_SKILLS_UPDATE_BIN: "/usr/bin/false",
      MY_SKILLS_REMOVE_BIN: "/usr/bin/false",
      MY_SKILLS_SKILLSPECTOR_BIN: join(root, "no-skillspector"),
      MY_SKILLS_AUTO_COMMIT: "0",
    },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    exitCode: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}

const files = () => readdirSync(root, { recursive: true }).sort();

function listedCommands(help: string): string[] {
  const choices = help.match(/^positional arguments:\n {2}\{(.+)\}$/m)?.[1];
  return choices?.split(",") ?? [];
}

function everyCommandPath(): string[][] {
  return listedCommands(run(["--help"]).stdout).flatMap((command) => [
    [command],
    ...listedCommands(run([command, "--help"]).stdout).map((subcommand) => [
      command,
      subcommand,
    ]),
  ]);
}

describe("--help", () => {
  test("the top-level help lists project in the usage line and the choices", () => {
    const { stdout } = run(["--help"]);
    expect(listedCommands(stdout)).toContain("project");
    expect(stdout.split("\n")[0]).toContain(",project,");
  });

  test("every listed command and subcommand prints its own usage and exits 0", () => {
    const paths = everyCommandPath();
    const names = paths.map((path) => path.join(" "));
    for (const name of [
      "status",
      "ui",
      "preset restore",
      "external update",
      "custom check",
      "draft promote",
      "deck merge",
      "project sync",
      "plugin export",
    ])
      expect(names).toContain(name);

    for (const path of paths)
      for (const flag of ["--help", "-h"]) {
        const { exitCode, stdout, stderr } = run([...path, flag]);
        expect({ path, exitCode, stderr }).toEqual({
          path,
          exitCode: 0,
          stderr: "",
        });
        expect(stdout).toStartWith(`usage: skill-loom ${path.join(" ")} [-h]`);
      }
  }, 60_000);

  test("an unknown subcommand stays an error", () => {
    const { exitCode, stderr } = run(["external", "bogus", "--help"]);
    expect(exitCode).toBe(2);
    expect(stderr).toContain("invalid choice: bogus");
  });

  test.each([
    ["preset save", ["preset", "save", "probe"]],
    ["link-agents", ["link-agents", "demo"]],
    ["skill", ["skill", "archive", "demo", "-y"]],
    ["project add", ["project", "add", "probe", "PROJECT", "-y"]],
    ["all --apply", ["all", "--apply"]],
  ])("%s writes only without --help", (_name, template) => {
    const args = template.map((arg) =>
      arg === "PROJECT" ? join(root, "project") : arg
    );
    const before = files();
    const help = run([...args, "--help"]);
    expect(help).toMatchObject({ exitCode: 0, stderr: "" });
    expect(help.stdout).toStartWith("usage: skill-loom ");
    expect(files()).toEqual(before);

    run(args);
    expect(files()).not.toEqual(before);
  });
});

describe("without a Catalog", () => {
  const missing = () => join(root, "no-catalog");

  test.each([
    [["status"]],
    [["all"]],
    [["install-deck", "probe"]],
    [["skill", "active", "probe"]],
    [["external", "list"]],
    [["external", "check"]],
    [["external", "update", "probe"]],
    [["external", "update", "--all"]],
    [["custom", "check"]],
    [["custom", "update", "probe"]],
    [["draft", "list"]],
    [["preset", "save", "probe"]],
    [["preset", "apply", "probe"]],
    [["preset", "restore"]],
    [["project", "status", "probe"]],
    [["plugin", "export", "probe", "--out", "unused"]],
  ])("%j names the missing file and the next step", (args) => {
    const { exitCode, stdout, stderr } = run(args, missing());
    expect({ exitCode, stdout }).toEqual({ exitCode: 2, stdout: "" });
    expect(stderr.trim().split("\n")).toHaveLength(2);
    expect(stderr).toContain(join(missing(), "skills.lock.json"));
    expect(stderr).toContain("--catalog-dir");
    expect(stderr).not.toContain("ENOENT");
    expect(existsSync(missing())).toBe(false);
  });

  test("status --json reports it as one JSON line", () => {
    const { exitCode, stdout, stderr } = run(["status", "--json"], missing());
    expect({ exitCode, stdout }).toEqual({ exitCode: 2, stdout: "" });
    const report = JSON.parse(stderr);
    expect(report.error).toContain(join(missing(), "skills.lock.json"));
    expect(report.hint).toContain("--catalog-dir");
  });

  test("a broken lock file is still reported as itself", () => {
    writeFileSync(join(root, "catalog", "skills.lock.json"), "{");
    const { exitCode, stderr } = run(["status"]);
    expect(exitCode).toBe(1);
    expect(stderr).toContain("invalid JSON");
    expect(stderr).not.toContain("--catalog-dir");
  });
});
