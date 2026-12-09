import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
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

  expect(() => workbenchMetadata(lock)).toThrow(
    'Project deck "app": Deck cycle detected: loop'
  );
  expect(externalSourcePins(lock)).toEqual({
    "test/unpinned": [],
    "test/upstream": ["abc123456789"],
  });
});

test("a project deck whose skills is not a list names the deck file", () => {
  const path = join(root, "project-decks/app.json");
  writeFileSync(path, JSON.stringify({ skills: {} }));

  expect(() => workbenchMetadata(lock)).toThrow(
    `Project deck "app": ${path}: "skills" must be an array of names`
  );
});

test("a project deck with broken JSON names the deck file", () => {
  const path = join(root, "project-decks/app.json");
  writeFileSync(path, "{ not json");

  expect(() => workbenchMetadata(lock)).toThrow(
    `Project deck "app": ${path}: invalid JSON`
  );
});

test("a catalog without a pins file reports every source as unpinned", () => {
  expect(externalSourcePins(lock)).toEqual({
    "test/unpinned": [],
    "test/upstream": [],
  });
});

test("a malformed pins file is an error, not an unpinned source", () => {
  writePins("{ not json");
  expect(() => externalSourcePins(lock)).toThrow(
    `${join(root, "skills.lock.pins.json")}: invalid JSON`
  );
});

test("a pin whose commit is not a string is an error naming the entry", () => {
  writePins(JSON.stringify({ external: { gamma: { commit: 123 } } }));
  expect(() => externalSourcePins(lock)).toThrow(
    `${join(root, "skills.lock.pins.json")}: "external.gamma.commit" must be a string`
  );
});

test.skipIf(process.getuid?.() === 0)(
  "an unreadable catalog folder is an EACCES error, not an unpinned source",
  () => {
    chmodSync(root, 0o000);
    try {
      expect(() => externalSourcePins(lock)).toThrow("EACCES");
    } finally {
      chmodSync(root, 0o700);
    }
  }
);
