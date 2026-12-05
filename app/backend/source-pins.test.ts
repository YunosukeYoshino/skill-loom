import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { externalSourcePins } from "./domain/external";
import type { Lock } from "./domain/inventory";
import { workbenchMetadata } from "./workbench";

let root: string;
const previous = new Map<string, string | undefined>();
const lock: Lock = {
  version: 1,
  custom: { repo: "test/catalog", skills: {} },
  external: {
    gamma: { source: "test/upstream", skillPath: "gamma/SKILL.md" },
    delta: { source: "test/upstream", skillPath: "delta/SKILL.md" },
    omega: { source: "test/unpinned", skillPath: "omega/SKILL.md" },
  },
  vendor: {},
};

function writePins(content: string): void {
  writeFileSync(join(root, "skills.lock.pins.json"), content);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "loom-source-pins-"));
  const overrides: Record<string, string> = {
    MY_SKILLS_CATALOG_DIR: root,
    MY_SKILLS_CATALOG_EXPLICIT: "1",
    MY_SKILLS_ACTIVE_DIR: join(root, "active"),
    MY_SKILLS_ARCHIVE_DIR: join(root, "archive"),
    MY_SKILLS_CLAUDE_SKILLS_DIR: join(root, "claude"),
    MY_SKILLS_GEMINI_SKILLS_DIR: join(root, "gemini"),
  };
  for (const [name, value] of Object.entries(overrides)) {
    previous.set(name, process.env[name]);
    process.env[name] = value;
  }
  for (const path of ["project-decks", "shared-decks"])
    mkdirSync(join(root, path), { recursive: true });
});

afterEach(() => {
  for (const [name, value] of previous) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  previous.clear();
  rmSync(root, { recursive: true, force: true });
});

test("source pins stay readable when a project deck breaks the workbench counts", () => {
  writeFileSync(
    join(root, "shared-decks/loop.json"),
    JSON.stringify({ extends: ["loop"] })
  );
  writeFileSync(
    join(root, "project-decks/app.json"),
    JSON.stringify({ extends: ["loop"] })
  );
  writePins(
    JSON.stringify({
      external: {
        gamma: { commit: "abc123456789" },
        delta: { commit: "abc123456789" },
      },
      vendor: {},
    })
  );

  expect(() => workbenchMetadata(lock)).toThrow("Deck cycle detected: loop");
  expect(externalSourcePins(lock)).toEqual({
    "test/unpinned": [],
    "test/upstream": ["abc123456789"],
  });
});

test("a catalog without a pins file reports every source as unpinned", () => {
  expect(externalSourcePins(lock)).toEqual({
    "test/unpinned": [],
    "test/upstream": [],
  });
});

test("a malformed pins file is an error, not an unpinned source", () => {
  writePins("{ not json");
  expect(() => externalSourcePins(lock)).toThrow(SyntaxError);
});
