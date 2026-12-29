import { afterEach, describe, expect, test } from "bun:test";
import { homedir } from "node:os";
import * as config from "./domain/config";

const HOME_WRITERS = {
  MY_SKILLS_ACTIVE_DIR: config.activeDir,
  MY_SKILLS_ARCHIVE_DIR: config.archiveDir,
  MY_SKILLS_CLAUDE_SKILLS_DIR: config.claudeSkillsDir,
  MY_SKILLS_GEMINI_SKILLS_DIR: config.geminiSkillsDir,
  MY_SKILLS_PRESETS_DIR: config.presetsDir,
  MY_SKILLS_PROJECTS_DIR: config.projectsDir,
  MY_SKILLS_GLOBAL_LOCK_FILE: config.globalLockFile,
  MY_SKILLS_INSPECTIONS_DIR: config.skillInspectionsDir,
};

describe("a test that sets no directory of its own", () => {
  afterEach(() => {
    for (const name of Object.keys(HOME_WRITERS)) delete process.env[name];
  });

  test.each(["first", "after another test deleted the variables"])(
    "never points at the developer's home: %s",
    () => {
      const inHome = Object.entries(HOME_WRITERS)
        .filter(([, path]) => path().startsWith(`${homedir()}/`))
        .map(([name]) => name);
      expect(inHome).toEqual([]);
    }
  );

  test("does not run the SkillSpector installed on this machine", () => {
    expect(Bun.which(config.skillSpectorBin())).toBeNull();
  });
});
