import { expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { workbenchMetadata } from "./workbench";
import type { Lock } from "./domain/inventory";

test("workbench reports real sandbox links, inherited deck counts and lock pins without remote requests", () => {
  const root = mkdtempSync(join(tmpdir(), "loom-workbench-"));
  const overrides: Record<string, string> = {
    MY_SKILLS_CATALOG_DIR: root,
    MY_SKILLS_CATALOG_EXPLICIT: "1",
    MY_SKILLS_ACTIVE_DIR: join(root, "active"),
    MY_SKILLS_ARCHIVE_DIR: join(root, "archive"),
    MY_SKILLS_CLAUDE_SKILLS_DIR: join(root, "claude"),
    MY_SKILLS_GEMINI_SKILLS_DIR: join(root, "gemini"),
  };
  const previous = Object.fromEntries(
    Object.keys(overrides).map((name) => [name, process.env[name]])
  );
  Object.assign(process.env, overrides);
  try {
    for (const path of [
      "skills/alpha",
      "skills/beta",
      "active",
      "claude",
      "gemini",
      "project-decks",
      "shared-decks",
    ])
      mkdirSync(join(root, path), { recursive: true });
    for (const name of ["alpha", "beta"])
      writeFileSync(
        join(root, "skills", name, "SKILL.md"),
        `---\nname: ${name}\ndescription: test\n---\n`
      );
    symlinkSync(join(root, "skills/alpha"), join(root, "active/alpha"));
    symlinkSync(join(root, "active/alpha"), join(root, "claude/alpha"));
    symlinkSync(join(root, "missing"), join(root, "claude/beta"));
    writeFileSync(
      join(root, "shared-decks/core.json"),
      JSON.stringify({ skills: ["alpha"] })
    );
    writeFileSync(
      join(root, "project-decks/test.json"),
      JSON.stringify({ extends: ["core"], skills: ["alpha", "beta"] })
    );
    writeFileSync(
      join(root, "skills.lock.pins.json"),
      JSON.stringify({
        external: { gamma: { commit: "abc123456789" } },
        vendor: {},
      })
    );
    const lock: Lock = {
      version: 1,
      custom: {
        repo: "test/catalog",
        skills: {
          alpha: { repoPath: "skills/alpha" },
          beta: { repoPath: "skills/beta" },
        },
      },
      external: {
        gamma: {
          source: "test/upstream",
          sourceUrl: "https://github.com/test/upstream",
          skillPath: "gamma/SKILL.md",
        },
      },
      vendor: {},
    };
    const result = workbenchMetadata(lock);
    expect(result.globalCount).toBe(3);
    expect(result.sourceCount).toBe(1);
    expect(result.deckCounts.test).toBe(2);
    expect(result.sourcePins["test/upstream"]).toEqual(["abc123456789"]);
    expect(result.targets.map((target) => target.skills)).toEqual([
      ["alpha"],
      ["alpha"],
      [],
    ]);
    expect(result.targets[0]?.path).toBe(join(root, "claude"));
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    rmSync(root, { recursive: true, force: true });
  }
});
