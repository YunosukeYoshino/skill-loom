import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { HermesSyncPreview, HermesSyncResult } from "@shared/api-types";
import type { Lock } from "./domain/inventory";
import { addGlobalSkillsToProjectDeck } from "./domain/decks";
import {
  projectStatus,
  registerProject,
  syncProject,
  unregisterProject,
} from "./domain/projects";
import { createHermesRoutes } from "./hermesRoutes";
import { createProjectRoutes } from "./projectRoutes";

const ENV_KEYS = [
  "HERMES_HOME",
  "HERMES_DATA_DIR_SUFFIX",
  "MY_SKILLS_CATALOG_DIR",
  "MY_SKILLS_CATALOG_EXPLICIT",
  "MY_SKILLS_ACTIVE_DIR",
  "MY_SKILLS_ARCHIVE_DIR",
  "MY_SKILLS_CLI_LOCK_FILE",
  "MY_SKILLS_AUTO_COMMIT",
  "MY_SKILLS_PROJECTS_DIR",
] as const;

function writeFile(path: string, content: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

function writeSkill(dir: string, name: string, body = "default body") {
  writeFile(join(dir, "SKILL.md"), `---\nname: ${name}\n---\n${body}\n`);
}

let savedEnv: Map<string, string | undefined>;
let root: string;

beforeEach(() => {
  savedEnv = new Map(ENV_KEYS.map((key) => [key, process.env[key]]));
  root = realpathSync(mkdtempSync(join(tmpdir(), "loom-deletion-safety-")));
});

afterEach(() => {
  for (const [key, value] of savedEnv) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(root, { recursive: true, force: true });
});

function setupHermesWorkspace(tracked = ["alpha", "beta", "gamma"]) {
  const hermesHome = join(root, "hermes");
  process.env.HERMES_HOME = hermesHome;
  delete process.env.HERMES_DATA_DIR_SUFFIX;
  process.env.MY_SKILLS_CATALOG_DIR = root;
  process.env.MY_SKILLS_CATALOG_EXPLICIT = "1";
  process.env.MY_SKILLS_ACTIVE_DIR = join(root, "active");
  process.env.MY_SKILLS_ARCHIVE_DIR = join(root, "archive");
  process.env.MY_SKILLS_AUTO_COMMIT = "0";

  const profilesDir = join(hermesHome, "profiles");
  for (const profile of ["personal", "work"]) {
    writeFile(join(profilesDir, profile, "config.yaml"), "{}\n");
  }
  for (const name of tracked) {
    writeSkill(join(root, "skills", name), name, `catalog ${name}`);
    writeSkill(join(root, "active", name), name, `active ${name}`);
  }
  writeFile(
    join(root, "skills.lock.json"),
    JSON.stringify({
      version: 1,
      custom: {
        repo: "test/catalog",
        skills: Object.fromEntries(
          tracked.map((name) => [
            name,
            { repoPath: `skills/${name}`, category: "test" },
          ])
        ),
      },
      external: {},
      vendor: {},
    })
  );

  const routes = createHermesRoutes();
  const request = (
    profile: string,
    path: string,
    method = "GET",
    body?: object
  ) =>
    routes.request(`/profiles/${profile}/${path}`, {
      method,
      headers: { "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });

  return {
    hermesHome,
    defaultSkills: join(hermesHome, "skills"),
    personalSkills: join(profilesDir, "personal", "skills"),
    workSkills: join(profilesDir, "work", "skills"),
    request,
    preview: async (profile: string): Promise<HermesSyncPreview> =>
      (await request(profile, "sync")).json(),
    apply: (profile: string, token: string) =>
      request(profile, "sync", "POST", { token }),
    exclude: (profile: string, name: string) =>
      request(profile, `exclusions/${name}`, "PUT", { excluded: true }),
  };
}

function setupProjectWorkspace() {
  const catalog = join(root, "catalog");
  const project = join(root, "project");
  const runtime = join(root, "runtime");
  mkdirSync(catalog, { recursive: true });
  mkdirSync(project, { recursive: true });
  mkdirSync(runtime, { recursive: true });

  process.env.MY_SKILLS_CATALOG_DIR = catalog;
  process.env.MY_SKILLS_CATALOG_EXPLICIT = "1";
  process.env.MY_SKILLS_ACTIVE_DIR = join(runtime, "active");
  process.env.MY_SKILLS_ARCHIVE_DIR = join(runtime, "archive");
  process.env.MY_SKILLS_CLI_LOCK_FILE = join(runtime, ".skill-lock.json");
  process.env.MY_SKILLS_PROJECTS_DIR = join(runtime, "projects");
  process.env.MY_SKILLS_AUTO_COMMIT = "0";

  writeSkill(join(catalog, "skills/dev/alpha"), "alpha", "catalog alpha");
  const lock: Lock = {
    version: 1,
    custom: {
      repo: "test/catalog",
      skills: {
        alpha: { repoPath: "skills/dev/alpha", category: "dev" },
      },
    },
    external: {},
    vendor: {},
  };
  writeFile(join(catalog, "skills.lock.json"), JSON.stringify(lock));

  const setDeck = (skills: string[]) =>
    writeFile(
      join(catalog, "project-decks/work.json"),
      JSON.stringify({ version: 1, name: "work", skills })
    );
  setDeck(["alpha"]);

  return { catalog, project, runtime, lock, setDeck };
}

describe("Hermes uninstall deletion safety", () => {
  test("does not delete a manually placed skill in a named profile", async () => {
    const env = setupHermesWorkspace();
    const manualDir = join(env.personalSkills, "manual");
    writeSkill(manualDir, "manual", "manually placed");

    const response = await env.request("personal", "skills/manual", "DELETE");

    expect(response.status).toBeLessThan(500);
    expect(existsSync(join(manualDir, "SKILL.md"))).toBe(true);
    expect(readFileSync(join(manualDir, "SKILL.md"), "utf8")).toContain(
      "manually placed"
    );
  });

  test("does not delete a manually placed skill in the default profile", async () => {
    const env = setupHermesWorkspace();
    const manualDir = join(env.defaultSkills, "manual-default");
    writeSkill(manualDir, "manual-default", "manually placed default");

    const response = await env.request(
      "default",
      "skills/manual-default",
      "DELETE"
    );

    expect(response.status).toBeLessThan(500);
    expect(existsSync(join(manualDir, "SKILL.md"))).toBe(true);
    expect(readFileSync(join(manualDir, "SKILL.md"), "utf8")).toContain(
      "manually placed default"
    );
  });

  test("does not delete a skill-loom-installed skill after the user manually replaces it", async () => {
    const env = setupHermesWorkspace();
    expect((await env.request("personal", "skills/beta", "POST")).status).toBe(
      201
    );

    const betaDir = join(env.personalSkills, "beta");
    renameSync(betaDir, join(root, "original-beta"));
    writeSkill(betaDir, "beta", "manually replaced");

    const response = await env.request("personal", "skills/beta", "DELETE");

    expect(response.status).toBeLessThan(500);
    expect(existsSync(join(betaDir, "SKILL.md"))).toBe(true);
    expect(readFileSync(join(betaDir, "SKILL.md"), "utf8")).toContain(
      "manually replaced"
    );
  });

  test("deletes an unmodified skill-loom-installed skill without touching other profiles", async () => {
    const env = setupHermesWorkspace();
    expect((await env.request("personal", "skills/alpha", "POST")).status).toBe(
      201
    );
    expect((await env.request("work", "skills/alpha", "POST")).status).toBe(
      201
    );

    const response = await env.request("personal", "skills/alpha", "DELETE");

    expect(response.status).toBe(200);
    expect(existsSync(join(env.personalSkills, "alpha"))).toBe(false);
    expect(existsSync(join(env.workSkills, "alpha", "SKILL.md"))).toBe(true);
  });

  test("refuses to delete external symlinks, non-skill directories, and mismatched SKILL.md names", async () => {
    const env = setupHermesWorkspace();
    const outsideDir = join(root, "outside-skill");
    writeSkill(outsideDir, "linked", "outside secret");
    mkdirSync(env.personalSkills, { recursive: true });
    symlinkSync(outsideDir, join(env.personalSkills, "linked"));

    const linkRes = await env.request("personal", "skills/linked", "DELETE");
    expect(linkRes.status).toBe(409);
    expect(lstatSync(join(env.personalSkills, "linked")).isSymbolicLink()).toBe(
      true
    );
    expect(readFileSync(join(outsideDir, "SKILL.md"), "utf8")).toContain(
      "outside secret"
    );

    expect((await env.request("personal", "skills/alpha", "POST")).status).toBe(
      201
    );
    rmSync(join(env.personalSkills, "alpha"), { recursive: true, force: true });
    symlinkSync(outsideDir, join(env.personalSkills, "alpha"));

    const replacedLinkRes = await env.request(
      "personal",
      "skills/alpha",
      "DELETE"
    );
    expect(replacedLinkRes.status).toBe(409);
    expect(readFileSync(join(outsideDir, "SKILL.md"), "utf8")).toContain(
      "outside secret"
    );

    const nonSkillFile = join(env.personalSkills, "notes", "README.md");
    writeFile(nonSkillFile, "user notes");
    const nonSkillRes = await env.request("personal", "skills/notes", "DELETE");
    expect(nonSkillRes.status).toBe(409);
    expect(readFileSync(nonSkillFile, "utf8")).toBe("user notes");

    const mismatchedDir = join(env.personalSkills, "renamed");
    writeSkill(mismatchedDir, "different-name", "custom skill");
    const mismatchRes = await env.request(
      "personal",
      "skills/renamed",
      "DELETE"
    );
    expect(mismatchRes.status).toBe(409);
    expect(readFileSync(join(mismatchedDir, "SKILL.md"), "utf8")).toContain(
      "custom skill"
    );
  });
});

describe("Hermes bulk sync deletion safety", () => {
  test("never plans or deletes a manually placed skill even when excluded", async () => {
    const env = setupHermesWorkspace();
    const gammaDir = join(env.personalSkills, "gamma");
    writeSkill(gammaDir, "gamma", "manually placed");

    expect((await env.exclude("personal", "gamma")).status).toBe(200);
    const plan = await env.preview("personal");
    expect(plan.remove).not.toContain("gamma");

    const applyRes = await env.apply("personal", plan.token);
    expect(applyRes.status).toBe(200);
    const result: HermesSyncResult = await applyRes.json();
    expect(result.removed).not.toContain("gamma");
    expect(readFileSync(join(gammaDir, "SKILL.md"), "utf8")).toContain(
      "manually placed"
    );
  });

  test("never plans or deletes a skill-loom-installed skill after manual replacement", async () => {
    const env = setupHermesWorkspace();
    const initial = await env.preview("personal");
    expect((await env.apply("personal", initial.token)).status).toBe(200);

    expect((await env.exclude("personal", "beta")).status).toBe(200);
    const betaDir = join(env.personalSkills, "beta");
    renameSync(betaDir, join(root, "original-beta"));
    writeSkill(betaDir, "beta", "manually replaced");

    const plan = await env.preview("personal");
    expect(plan.remove).not.toContain("beta");

    const applyRes = await env.apply("personal", plan.token);
    expect(applyRes.status).toBe(200);
    const result: HermesSyncResult = await applyRes.json();
    expect(result.removed).not.toContain("beta");
    expect(readFileSync(join(betaDir, "SKILL.md"), "utf8")).toContain(
      "manually replaced"
    );
  });

  test("refuses to delete a skill replaced between preview and apply", async () => {
    const env = setupHermesWorkspace();
    const initial = await env.preview("personal");
    expect((await env.apply("personal", initial.token)).status).toBe(200);

    expect((await env.exclude("personal", "alpha")).status).toBe(200);
    const plan = await env.preview("personal");
    expect(plan.remove).toContain("alpha");

    const alphaDir = join(env.personalSkills, "alpha");
    renameSync(alphaDir, join(root, "original-alpha"));
    writeSkill(alphaDir, "alpha", "replaced after preview");

    const applyRes = await env.apply("personal", plan.token);
    expect(applyRes.status).toBe(409);
    expect(readFileSync(join(alphaDir, "SKILL.md"), "utf8")).toContain(
      "replaced after preview"
    );
  });

  test("never deletes an external symlink target when an installed skill is replaced by a symlink", async () => {
    const env = setupHermesWorkspace();
    const initial = await env.preview("personal");
    expect((await env.apply("personal", initial.token)).status).toBe(200);

    const outsideDir = join(root, "outside-alpha");
    writeSkill(outsideDir, "alpha", "outside secret");
    expect((await env.exclude("personal", "alpha")).status).toBe(200);
    rmSync(join(env.personalSkills, "alpha"), { recursive: true, force: true });
    symlinkSync(outsideDir, join(env.personalSkills, "alpha"));

    const plan = await env.preview("personal");
    expect(plan.remove).not.toContain("alpha");

    const applyRes = await env.apply("personal", plan.token);
    expect(applyRes.status).toBe(200);
    expect(readFileSync(join(outsideDir, "SKILL.md"), "utf8")).toContain(
      "outside secret"
    );
  });

  test("removes only unmodified skill-loom-owned excluded skills in the target profile", async () => {
    const env = setupHermesWorkspace();
    const personalInitial = await env.preview("personal");
    expect((await env.apply("personal", personalInitial.token)).status).toBe(
      200
    );
    const workInitial = await env.preview("work");
    expect((await env.apply("work", workInitial.token)).status).toBe(200);

    expect((await env.exclude("personal", "alpha")).status).toBe(200);
    const removalPlan = await env.preview("personal");
    expect(removalPlan.remove).toEqual(["alpha"]);

    const applyRes = await env.apply("personal", removalPlan.token);
    expect(applyRes.status).toBe(200);
    expect(await applyRes.json()).toEqual({
      added: [],
      removed: ["alpha"],
      errors: [],
    });
    expect(existsSync(join(env.personalSkills, "alpha"))).toBe(false);
    expect(existsSync(join(env.personalSkills, "beta", "SKILL.md"))).toBe(true);
    expect(existsSync(join(env.workSkills, "alpha", "SKILL.md"))).toBe(true);
  });
});

describe("Project skill deletion safety", () => {
  test("rejects an entire incompatible Global addition without breaking project sync", () => {
    const { catalog, project, lock } = setupProjectWorkspace();
    registerProject("work", project, "work");
    const path = join(catalog, "project-decks/work.json");
    const before = readFileSync(path, "utf8");
    expect(() =>
      addGlobalSkillsToProjectDeck("work", new Set(["beta", "bad name"]))
    ).toThrow("Invalid skill name");
    expect(readFileSync(path, "utf8")).toBe(before);
    expect(projectStatus("work", lock).skills).toHaveLength(1);
    syncProject("work", lock);
    expect(
      readFileSync(join(project, ".agents/skills/alpha/SKILL.md"), "utf8")
    ).toContain("catalog alpha");
  });

  test("syncProject never deletes manually placed skills in .agents/skills or .claude/skills", () => {
    const { project, lock, setDeck } = setupProjectWorkspace();
    const manualAgents = join(project, ".agents/skills/manual-agents");
    const manualClaude = join(project, ".claude/skills/manual-claude");
    writeSkill(manualAgents, "manual-agents", "manual agents skill");
    writeSkill(manualClaude, "manual-claude", "manual claude skill");

    setDeck([]);
    registerProject("work", project, "work");
    syncProject("work", lock);
    syncProject("work", lock, { force: true });

    expect(readFileSync(join(manualAgents, "SKILL.md"), "utf8")).toContain(
      "manual agents skill"
    );
    expect(readFileSync(join(manualClaude, "SKILL.md"), "utf8")).toContain(
      "manual claude skill"
    );
  });

  test("syncProject never deletes or overwrites an unmanaged skill colliding with a deck skill even with force", () => {
    const { project, lock } = setupProjectWorkspace();
    const manualAlpha = join(project, ".claude/skills/alpha");
    writeSkill(manualAlpha, "alpha", "handcrafted");

    registerProject("work", project, "work");
    const result = syncProject("work", lock, { force: true });

    expect(result.plan).toContainEqual({
      name: "alpha",
      action: "skip",
      reason: "unmanaged conflict",
    });
    expect(readFileSync(join(manualAlpha, "SKILL.md"), "utf8")).toContain(
      "handcrafted"
    );
  });

  test("syncProject never deletes a drifted managed skill without explicit force and matching revision", () => {
    const { project, lock, setDeck } = setupProjectWorkspace();
    registerProject("work", project, "work");
    syncProject("work", lock);

    const installedDoc = join(project, ".agents/skills/alpha/SKILL.md");
    writeFile(installedDoc, "---\nname: alpha\n---\nlocal user edit\n");
    setDeck([]);

    const normal = syncProject("work", lock);
    expect(normal.plan).toContainEqual({
      name: "alpha",
      action: "skip",
      reason: "drifted",
    });
    expect(readFileSync(installedDoc, "utf8")).toContain("local user edit");

    expect(() => syncProject("work", lock, { force: true })).toThrow(
      "confirm its current revision"
    );
    expect(() =>
      syncProject("work", lock, { force: true, revision: "stale" })
    ).toThrow("confirm its current revision");
    expect(readFileSync(installedDoc, "utf8")).toContain("local user edit");
  });

  test("syncProject never deletes an unsafe external symlink skill even with force", () => {
    const { project, lock, setDeck } = setupProjectWorkspace();
    const outsideDir = join(root, "outside-project-skill");
    writeSkill(outsideDir, "alpha", "outside secret");

    registerProject("work", project, "work");
    syncProject("work", lock);
    setDeck([]);
    rmSync(join(project, ".agents/skills/alpha"), {
      recursive: true,
      force: true,
    });
    symlinkSync(outsideDir, join(project, ".agents/skills/alpha"));

    const result = syncProject("work", lock, { force: true });

    expect(result.plan).toContainEqual({
      name: "alpha",
      action: "skip",
      reason: "unsafe project skill",
    });
    expect(
      lstatSync(join(project, ".agents/skills/alpha")).isSymbolicLink()
    ).toBe(true);
    expect(readFileSync(join(outsideDir, "SKILL.md"), "utf8")).toContain(
      "outside secret"
    );
  });

  test("syncProject deletes only unmodified managed skills removed from deck while keeping unmanaged siblings", () => {
    const { project, lock, setDeck } = setupProjectWorkspace();
    registerProject("work", project, "work");
    syncProject("work", lock);

    const localDir = join(project, ".agents/skills/local");
    writeSkill(localDir, "local", "unmanaged sibling");
    setDeck([]);

    const result = syncProject("work", lock);

    expect(result.plan).toContainEqual({ name: "alpha", action: "remove" });
    expect(existsSync(join(project, ".agents/skills/alpha"))).toBe(false);
    expect(existsSync(join(project, ".claude/skills/alpha"))).toBe(false);
    expect(readFileSync(join(localDir, "SKILL.md"), "utf8")).toContain(
      "unmanaged sibling"
    );
  });

  test("project remove route requires confirmation and never deletes external symlink targets", async () => {
    const { project, lock } = setupProjectWorkspace();
    registerProject("work", project, "work");
    syncProject("work", lock);

    const routes = createProjectRoutes();
    const post = (path: string, body: object) =>
      routes.request(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });

    const unconfirmed = await post("/work/skills/alpha/remove", {});
    expect(unconfirmed.status).toBe(400);
    expect(existsSync(join(project, ".agents/skills/alpha/SKILL.md"))).toBe(
      true
    );

    const outsideDir = join(root, "outside-remove-target");
    writeSkill(outsideDir, "linked", "outside secret");
    mkdirSync(join(project, ".claude/skills"), { recursive: true });
    symlinkSync(outsideDir, join(project, ".claude/skills/linked"));

    const confirmed = await post("/work/skills/linked/remove", {
      confirm: true,
    });
    expect(confirmed.status).toBe(200);
    expect(existsSync(join(project, ".claude/skills/linked"))).toBe(false);
    expect(readFileSync(join(outsideDir, "SKILL.md"), "utf8")).toContain(
      "outside secret"
    );
  });

  test("unregisterProject removes only the registry entry and never deletes project skill files", () => {
    const { project, lock } = setupProjectWorkspace();
    registerProject("work", project, "work");
    syncProject("work", lock);
    const localDir = join(project, ".agents/skills/local");
    writeSkill(localDir, "local", "unmanaged local");

    unregisterProject("work");

    expect(existsSync(join(project, ".agents/skills/alpha/SKILL.md"))).toBe(
      true
    );
    expect(readFileSync(join(localDir, "SKILL.md"), "utf8")).toContain(
      "unmanaged local"
    );
  });
});
