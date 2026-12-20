import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("git spawned by tests ignores the developer's global and system config", () => {
  const repo = mkdtempSync(join(tmpdir(), "skill-loom-git-isolation-"));
  try {
    const result = Bun.spawnSync(
      ["git", "-C", repo, "config", "--list", "--show-scope", "--name-only"],
      { stdout: "pipe", stderr: "pipe" }
    );
    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString()).toBe("");
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});
