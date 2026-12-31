import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const CASES_DIR = join(import.meta.dir, "cases");

const FIXED_PORT = /\bport=["']?\d|\blaunch_ui\b.*--port[ =]["']?\d/;
const UI_COMMAND = /\bskill-loom["']?\s(?:.*\s)?ui(?:\s|$)/;
const OS_ASSIGNED_PORT_OR_HELP = /\s(?:--port 0|--help)(?:\s|$)/;

function hardcodedPorts(script: string): string[] {
  return script
    .replaceAll("\\\n", " ")
    .split("\n")
    .map((line) => line.trim())
    .filter(
      (line) =>
        FIXED_PORT.test(line) ||
        (UI_COMMAND.test(line) && !OS_ASSIGNED_PORT_OR_HELP.test(line))
    );
}

describe("ports in the shell suite", () => {
  test("every case starts the UI with launch_ui and reads its port with wait_for_ui_port", () => {
    const found = readdirSync(CASES_DIR)
      .filter((file) => file.endsWith(".sh"))
      .flatMap((file) =>
        hardcodedPorts(readFileSync(join(CASES_DIR, file), "utf8")).map(
          (line) => `${file}: ${line}`
        )
      );
    expect(found).toEqual([]);
  });

  test.each([
    "local port=18985",
    './skill-loom ui --port "$port" > /dev/null 2>&1 &',
    'MY_SKILLS_ACTIVE_DIR="$tmp_dir" \\\n  ./skill-loom ui &',
    '"$engine/skill-loom" --catalog-dir "$tmp_dir" ui --port 8765',
    "launch_ui --port 18985",
  ])("rejects %j", (script) => {
    expect(hardcodedPorts(script)).toHaveLength(1);
  });

  test.each([
    "launch_ui",
    'launch_ui --port "$port"',
    'exec "$engine/skill-loom" --catalog-dir "$tmp_dir" ui --port 0',
    "out=$(./skill-loom ui --help 2>&1)",
  ])("accepts %j", (script) => {
    expect(hardcodedPorts(script)).toEqual([]);
  });
});
