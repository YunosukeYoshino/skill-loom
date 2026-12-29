import { expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { createHermesRoutes } from "./hermesRoutes";
import { workbenchMetadata } from "./workbench";
import { loadLock, type Lock } from "./domain/inventory";

test("workbench reports real sandbox links, inherited deck counts without remote requests", () => {
  const root = mkdtempSync(join(tmpdir(), "loom-workbench-"));
  const overrides: Record<string, string> = {
    MY_SKILLS_CATALOG_DIR: root,
    MY_SKILLS_CATALOG_EXPLICIT: "1",
    MY_SKILLS_ACTIVE_DIR: join(root, "active"),
    MY_SKILLS_ARCHIVE_DIR: join(root, "archive"),
    MY_SKILLS_CLAUDE_SKILLS_DIR: join(root, "claude"),
    MY_SKILLS_GEMINI_SKILLS_DIR: join(root, "gemini"),
    HERMES_HOME: join(root, "hermes"),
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
    expect(result.catalogName).toBe(basename(root));
    expect(result.deckSkills.test).toEqual(["alpha", "beta"]);
    expect(result.globalCounts).toEqual({
      active: 1,
      off: 2,
      archive: 0,
      total: 3,
    });
    expect(result.sourceCount).toBe(1);
    expect(result.deckCounts.test).toBe(2);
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

test("Hermes profile discovery and installation use only the selected profile", async () => {
  const root = mkdtempSync(join(tmpdir(), "loom-hermes-"));
  const hermes = join(root, "hermes");
  const overrides = {
    MY_SKILLS_CATALOG_DIR: root,
    MY_SKILLS_CATALOG_EXPLICIT: "1",
    MY_SKILLS_ACTIVE_DIR: join(root, "active"),
    MY_SKILLS_ARCHIVE_DIR: join(root, "archive"),
    MY_SKILLS_CLAUDE_SKILLS_DIR: join(root, "claude"),
    MY_SKILLS_GEMINI_SKILLS_DIR: join(root, "gemini"),
    HERMES_HOME: "$HERMES_TEST_ROOT/hermes/profiles/work",
    HERMES_TEST_ROOT: root,
  };
  const previous = Object.fromEntries(
    Object.keys(overrides).map((name) => [name, process.env[name]])
  );
  Object.assign(process.env, overrides);
  try {
    for (const path of [
      "skills/demo/scripts",
      "hermes/profiles/work",
      "hermes/profiles/personal",
      "hermes/profiles/stray",
      "hermes/profiles/deleted",
      "hermes/profiles/.deleted",
    ])
      mkdirSync(join(root, path), { recursive: true });
    for (const name of ["work", "personal", "deleted"])
      writeFileSync(join(hermes, "profiles", name, "config.yaml"), "{}");
    writeFileSync(join(hermes, "profiles/.deleted/deleted"), "deleted");
    writeFileSync(join(hermes, "profiles/not-a-directory"), "");
    const skill = "---\nname: demo\ndescription: test\n---\n";
    writeFileSync(join(root, "skills/demo/SKILL.md"), skill);
    writeFileSync(join(root, "skills/demo/scripts/helper.sh"), "echo demo");
    writeFileSync(
      join(root, "skills.lock.json"),
      JSON.stringify({
        version: 1,
        custom: {
          repo: "test/catalog",
          skills: { demo: { repoPath: "skills/demo", category: "test" } },
        },
        external: {
          projected: {
            source: "test/upstream",
            sourceUrl: "https://github.com/test/upstream",
            skillPath: "projected/SKILL.md",
            localRepoPath: "external/projected",
          },
        },
        vendor: {},
      })
    );

    function profileStatus() {
      return workbenchMetadata(loadLock()).hermesProfiles.map(
        ({ name, skills }) => [name, skills]
      );
    }
    expect(profileStatus()).toEqual([
      ["default", []],
      ["personal", []],
      ["work", []],
    ]);

    const routes = createHermesRoutes();
    const install = (profile: string, name = "demo") =>
      routes.request(`/profiles/${profile}/skills/${name}`, { method: "POST" });
    const uninstall = (profile: string, name = "demo") =>
      routes.request(`/profiles/${profile}/skills/${name}`, {
        method: "DELETE",
      });
    expect((await install("missing")).status).toBe(400);
    expect((await install("deleted")).status).toBe(400);
    expect((await install("..%2Fescape")).status).toBe(400);
    expect((await install("work", "untracked")).status).toBe(400);
    expect(existsSync(join(hermes, "profiles/work/skills"))).toBe(false);

    const work = await install("work");
    expect(work.status).toBe(201);
    expect(work.headers.get("content-type")).toContain("application/json");
    expect(await work.json()).toEqual({ installed: "demo", profile: "work" });
    const installed = join(hermes, "profiles/work/skills/demo");
    expect(readFileSync(join(installed, "SKILL.md"), "utf8")).toBe(skill);
    expect(readFileSync(join(installed, "scripts/helper.sh"), "utf8")).toBe(
      "echo demo"
    );
    expect(profileStatus()).toEqual([
      ["default", []],
      ["personal", []],
      ["work", ["demo"]],
    ]);
    writeFileSync(join(installed, "SKILL.md"), "local edit");
    expect((await install("work")).status).toBe(409);
    expect(readFileSync(join(installed, "SKILL.md"), "utf8")).toBe(
      "local edit"
    );

    const nested = join(hermes, "profiles/personal/skills/category/demo");
    const personal = `${skill}\nPersonal version.\n`;
    mkdirSync(nested, { recursive: true });
    writeFileSync(join(nested, "SKILL.md"), personal);
    expect((await install("personal")).status).toBe(409);
    expect(existsSync(join(hermes, "profiles/personal/skills/demo"))).toBe(
      false
    );
    expect(readFileSync(join(nested, "SKILL.md"), "utf8")).toBe(personal);

    const renamed = join(hermes, "profiles/personal/skills/category/renamed");
    renameSync(nested, renamed);
    writeFileSync(
      join(renamed, "SKILL.md"),
      personal.replace("---\n", "---  \n")
    );
    expect((await install("personal")).status).toBe(409);

    process.env.HERMES_HOME = "${HERMES_TEST_ROOT}/hermes";
    const support = join(hermes, "skills/other/scripts/demo");
    mkdirSync(support, { recursive: true });
    writeFileSync(
      join(hermes, "skills/other/SKILL.md"),
      "---\nmetadata:\n  name: demo\nname: other\n---\n"
    );
    writeFileSync(join(support, "SKILL.md"), skill);
    const defaultInstall = await install("default");
    expect(defaultInstall.status).toBe(201);
    expect(await defaultInstall.json()).toEqual({
      installed: "demo",
      profile: "default",
    });
    expect(readFileSync(join(hermes, "skills/demo/SKILL.md"), "utf8")).toBe(
      skill
    );
    expect(existsSync(join(root, "active"))).toBe(false);
    expect(existsSync(join(root, "archive"))).toBe(false);

    expect((await uninstall("missing")).status).toBe(400);
    expect((await uninstall("work", "..%2Fescape")).status).toBe(400);
    expect((await uninstall("work")).status).toBe(409);
    expect(readFileSync(join(installed, "SKILL.md"), "utf8")).toBe(
      "local edit"
    );
    expect((await uninstall("personal")).status).toBe(200);
    expect(existsSync(join(renamed, "SKILL.md"))).toBe(true);

    const linked = join(hermes, "profiles/personal/skills/demo");
    symlinkSync(join(hermes, "skills/demo"), linked, "dir");
    expect((await uninstall("personal")).status).toBe(409);
    expect(existsSync(join(linked, "SKILL.md"))).toBe(true);
    expect(existsSync(join(hermes, "skills/demo/SKILL.md"))).toBe(true);

    writeFileSync(join(installed, "SKILL.md"), skill);
    symlinkSync(
      join(hermes, "profiles/work"),
      join(hermes, "profiles/alias"),
      "dir"
    );
    expect((await uninstall("alias")).status).toBe(409);
    expect(existsSync(installed)).toBe(true);
    const removed = await uninstall("work");
    expect(removed.status).toBe(200);
    expect(await removed.json()).toEqual({
      uninstalled: "demo",
      profile: "work",
    });
    expect(existsSync(installed)).toBe(false);
    expect(profileStatus()).toContainEqual(["work", []]);
    expect(profileStatus()).toContainEqual(["default", ["demo"]]);

    for (const path of [
      "external/projected",
      "active/projected",
      "archive/projected",
    ])
      mkdirSync(join(root, path), { recursive: true });
    const projected = skill.replace("name: demo", "name: projected");
    writeFileSync(join(root, "archive/projected/SKILL.md"), projected);
    expect((await install("default", "projected")).status).toBe(201);
    expect(
      readFileSync(join(hermes, "skills/projected/SKILL.md"), "utf8")
    ).toBe(projected);
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    rmSync(root, { recursive: true, force: true });
  }
});
