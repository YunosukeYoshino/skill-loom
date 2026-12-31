import { afterAll, beforeEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const sandbox = mkdtempSync(join(tmpdir(), "skill-loom-test-home-"));

const SANDBOX_ENV = {
  MY_SKILLS_ACTIVE_DIR: "skills",
  MY_SKILLS_ARCHIVE_DIR: "skills-archive",
  MY_SKILLS_CLAUDE_SKILLS_DIR: "claude-skills",
  MY_SKILLS_GEMINI_SKILLS_DIR: "gemini-skills",
  MY_SKILLS_PRESETS_DIR: "skill-presets",
  MY_SKILLS_PROJECTS_DIR: "skill-projects",
  MY_SKILLS_NODES_DIR: "skill-nodes",
  MY_SKILLS_GLOBAL_LOCK_FILE: ".skill-lock.json",
  MY_SKILLS_INSPECTIONS_DIR: "skill-inspections",
  MY_SKILLS_SKILLSPECTOR_BIN: "skillspector-not-installed",
};

function pointAtSandbox(): void {
  for (const [name, path] of Object.entries(SANDBOX_ENV))
    process.env[name] = join(sandbox, path);
}

pointAtSandbox();
beforeEach(pointAtSandbox);
afterAll(() => rmSync(sandbox, { recursive: true, force: true }));
