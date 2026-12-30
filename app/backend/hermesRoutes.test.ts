import { expect, spyOn, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import * as os from "node:os";
import { join } from "node:path";
import type { HermesSyncPreview } from "@shared/api-types";
import { loadLock } from "./domain/inventory";
import { createHermesRoutes } from "./hermesRoutes";
import { workbenchMetadata } from "./workbench";

async function withHermesFixture(
  run: (fixture: ReturnType<typeof buildFixture>) => Promise<void>
) {
  const root = mkdtempSync(join(os.tmpdir(), "loom-hermes-sync-"));
  const settings = {
    HERMES_HOME: join(root, "hermes"),
    MY_SKILLS_CATALOG_DIR: root,
    MY_SKILLS_CATALOG_EXPLICIT: "1",
    MY_SKILLS_ACTIVE_DIR: join(root, "active"),
    MY_SKILLS_ARCHIVE_DIR: join(root, "archive"),
  };
  const previous = Object.entries(settings).map(
    ([key]) => [key, process.env[key]] as const
  );
  Object.assign(process.env, settings);
  const home = join(root, "home");
  mkdirSync(join(home, ".hermes"), { recursive: true });
  const homedir = spyOn(os, "homedir").mockReturnValue(home);
  try {
    await run(buildFixture(root, settings.HERMES_HOME));
  } finally {
    homedir.mockRestore();
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(root, { recursive: true, force: true });
  }
}

function buildFixture(root: string, hermes: string) {
  const profiles = join(hermes, "profiles");
  for (const profile of ["work", "personal"]) {
    mkdirSync(join(profiles, profile), { recursive: true });
    writeFileSync(join(profiles, profile, "config.yaml"), "{}");
  }
  function writeSkill(path: string, name: string, body = "") {
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, "SKILL.md"), `---\nname: ${name}\n---\n${body}`);
  }
  const tracked = [
    "alpha",
    "beta",
    "gamma",
    "offline",
    "too-large",
    "too-many",
  ];
  for (const name of tracked) writeSkill(join(root, "skills", name), name);
  for (const name of ["alpha", "beta", "gamma"])
    writeSkill(join(root, "active", name), name);
  writeFileSync(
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
  const personal = join(profiles, "personal", "skills");
  const work = join(profiles, "work", "skills");
  writeSkill(join(personal, "gamma"), "gamma", "manually installed");

  const routes = createHermesRoutes();
  async function request(
    profile: string,
    path: string,
    method = "GET",
    body?: object
  ) {
    return routes.request(`/profiles/${profile}/${path}`, {
      method,
      headers: { "content-type": "application/json" },
      body: body && JSON.stringify(body),
    });
  }
  const preview = async (profile: string): Promise<HermesSyncPreview> =>
    (await request(profile, "sync")).json();
  const apply = (profile: string, token: string) =>
    request(profile, "sync", "POST", { token });
  const exclude = (profile: string, name: string, excluded = true) =>
    request(profile, `exclusions/${name}`, "PUT", { excluded });
  return {
    root,
    hermes,
    personal,
    work,
    writeSkill,
    request,
    preview,
    apply,
    exclude,
  };
}

test("Hermes bulk sync previews persisted profile exclusions and only removes recorded installs", () =>
  withHermesFixture(
    async ({
      root,
      hermes,
      personal,
      work,
      writeSkill,
      request,
      preview,
      apply,
      exclude,
    }) => {
      expect((await request("personal", "skills/gamma", "DELETE")).status).toBe(
        409
      );
      expect(readFileSync(join(personal, "gamma/SKILL.md"), "utf8")).toContain(
        "manually installed"
      );
      expect((await preview("personal")).excluded).toEqual([]);

      const initial = await preview("personal");
      expect(initial).toMatchObject({
        add: ["alpha", "beta"],
        excluded: [],
        skipped: ["gamma"],
        remove: [],
      });
      expect(existsSync(join(personal, "alpha"))).toBe(false);
      expect((await request("personal", "skills/beta", "DELETE")).status).toBe(
        200
      );
      expect((await exclude("personal", "gamma")).status).toBe(200);
      expect((await apply("personal", initial.token)).status).toBe(409);
      const plan = await preview("personal");
      expect(plan).toMatchObject({
        add: ["alpha"],
        excluded: ["beta", "gamma"],
        remove: [],
      });
      expect(await (await apply("personal", plan.token)).json()).toEqual({
        added: ["alpha"],
        removed: [],
        errors: [],
      });
      const workPlan = await preview("work");
      expect(workPlan).toMatchObject({
        add: ["alpha", "beta", "gamma"],
        excluded: [],
        remove: [],
      });
      expect(await (await apply("work", workPlan.token)).json()).toEqual({
        added: ["alpha", "beta", "gamma"],
        removed: [],
        errors: [],
      });
      expect(readFileSync(join(personal, "gamma/SKILL.md"), "utf8")).toContain(
        "manually installed"
      );
      expect(existsSync(join(personal, "beta"))).toBe(false);
      expect(existsSync(join(work, "offline"))).toBe(false);

      expect((await request("personal", "skills/beta", "POST")).status).toBe(
        201
      );
      expect((await preview("personal")).excluded).toEqual(["gamma"]);
      for (const name of ["alpha", "beta"])
        expect((await exclude("personal", name)).status).toBe(200);
      renameSync(join(personal, "beta"), join(root, "original-beta"));
      writeSkill(join(personal, "beta"), "beta", "manually replaced");
      const removal = await preview("personal");
      expect(removal).toMatchObject({
        add: [],
        excluded: ["alpha", "beta", "gamma"],
        remove: ["alpha"],
      });
      expect(await (await apply("personal", removal.token)).json()).toEqual({
        added: [],
        removed: ["alpha"],
        errors: [],
      });
      expect(existsSync(join(personal, "alpha"))).toBe(false);
      expect(readFileSync(join(personal, "beta/SKILL.md"), "utf8")).toContain(
        "manually replaced"
      );
      expect(existsSync(join(work, "alpha/SKILL.md"))).toBe(true);
      const nested = join(work, "alpha/references/manual");
      writeSkill(nested, "manual", "manually installed");
      const directRemoval = await request("work", "skills/alpha", "DELETE");
      expect(directRemoval.status).toBe(409);
      expect((await directRemoval.json()).message).toContain(
        "contains another skill"
      );
      expect((await preview("work")).excluded).toEqual([]);
      expect((await exclude("work", "alpha")).status).toBe(200);
      const blocked = await preview("work");
      expect(blocked).toMatchObject({
        remove: [],
        skipped: ["alpha", "beta", "gamma"],
      });
      expect(await (await apply("work", blocked.token)).json()).toEqual({
        added: [],
        removed: [],
        errors: [],
      });
      expect(existsSync(join(work, "alpha/SKILL.md"))).toBe(true);
      expect(readFileSync(join(nested, "SKILL.md"), "utf8")).toContain(
        "manually installed"
      );
      const edited = join(work, "beta/SKILL.md");
      writeFileSync(edited, readFileSync(edited, "utf8") + "\nlocal edits\n");
      expect((await request("work", "skills/beta", "DELETE")).status).toBe(409);
      expect((await exclude("work", "beta")).status).toBe(200);
      const editedPlan = await preview("work");
      expect(editedPlan).toMatchObject({
        remove: [],
        skipped: ["alpha", "beta", "gamma"],
      });
      expect(await (await apply("work", editedPlan.token)).json()).toEqual({
        added: [],
        removed: [],
        errors: [],
      });
      expect(readFileSync(edited, "utf8")).toContain("local edits");
      expect(
        JSON.parse(readFileSync(join(root, ".hermes-skills.json"), "utf8"))[
          JSON.stringify([realpathSync(hermes), "personal"])
        ].excluded
      ).toEqual(["alpha", "beta", "gamma"]);

      const installInFlight = request("work", "skills/offline", "POST");
      const otherWriter = Bun.spawnSync({
        cmd: [
          process.execPath,
          "-e",
          'import { setHermesExclusion } from "./domain/hermes-sync"; await setHermesExclusion("personal", "offline", true);',
        ],
        cwd: import.meta.dir,
        env: process.env,
      });
      expect(otherWriter.stderr.toString()).toBe("");
      expect(otherWriter.exitCode).toBe(0);
      expect((await installInFlight).status).toBe(201);
      expect((await preview("personal")).excluded).toContain("offline");

      if (process.getuid?.() !== 0) {
        expect((await request("personal", "skills/alpha", "POST")).status).toBe(
          201
        );
        expect((await exclude("personal", "alpha")).status).toBe(200);
        expect((await exclude("personal", "gamma", false)).status).toBe(200);
        rmSync(join(personal, "gamma"), { recursive: true });
        const mixed = await preview("personal");
        expect(mixed).toMatchObject({ add: ["gamma"], remove: ["alpha"] });
        const stateFile = join(root, ".hermes-skills.json");
        const saved = readFileSync(stateFile, "utf8");
        const beforeSkills = readdirSync(personal).sort();
        expect(existsSync(join(hermes, "skills"))).toBe(false);
        chmodSync(root, 0o555);
        try {
          expect((await request("default", "skills/beta", "POST")).status).toBe(
            500
          );
          expect(existsSync(join(hermes, "skills"))).toBe(false);
          expect(
            (await request("personal", "skills/alpha", "DELETE")).status
          ).toBe(500);
          expect(readdirSync(personal).sort()).toEqual(beforeSkills);
          expect((await apply("personal", mixed.token)).status).toBe(500);
          expect(readdirSync(personal).sort()).toEqual(beforeSkills);
          expect(readFileSync(stateFile, "utf8")).toEqual(saved);
          expect(await preview("personal")).toEqual(mixed);
        } finally {
          chmodSync(root, 0o700);
        }
        expect(await (await apply("personal", mixed.token)).json()).toEqual({
          added: ["gamma"],
          removed: ["alpha"],
          errors: [],
        });
      }
    }
  ));

test("Hermes preview and apply omit skills exceeding either copy limit", () =>
  withHermesFixture(async ({ root, writeSkill, preview, apply }) => {
    const tooLarge = join(root, "skills/too-large/resource");
    writeFileSync(tooLarge, "");
    truncateSync(tooLarge, 50 * 1024 * 1024 + 1);
    for (let index = 0; index < 2000; index++)
      writeFileSync(join(root, "skills/too-many", `file-${index}`), "");
    for (const name of ["too-large", "too-many"])
      writeSkill(join(root, "active", name), name);
    const limits = await preview("default");
    expect(limits).toMatchObject({
      add: ["alpha", "beta", "gamma"],
      notInstallable: ["too-large", "too-many"],
    });
    expect(await (await apply("default", limits.token)).json()).toEqual({
      added: ["alpha", "beta", "gamma"],
      removed: [],
      errors: [],
    });
  }));

test("Hermes preview checks the copy size after rewriting the skill name", () =>
  withHermesFixture(async ({ root, writeSkill, preview, apply }) => {
    const limit = 50 * 1024 * 1024;
    for (const [name, extraByte] of [
      ["alpha", 1],
      ["beta", 0],
    ] as const) {
      const source = join(root, "skills", name);
      writeSkill(source, "é");
      const resource = join(source, "resource");
      writeFileSync(resource, "");
      truncateSync(
        resource,
        limit - Buffer.byteLength(`---\nname: ${name}\n---\n`) + extraByte
      );
    }
    const plan = await preview("default");
    expect(plan.add).toEqual(["beta", "gamma"]);
    expect(plan.notInstallable).toEqual(["alpha"]);
    expect(await (await apply("default", plan.token)).json()).toEqual({
      added: ["beta", "gamma"],
      removed: [],
      errors: [],
    });
  }));

test("Hermes migrates legacy state and isolates matching profiles across real homes", () =>
  withHermesFixture(
    async ({ root, hermes, work, request, preview, apply, exclude }) => {
      const stateFile = join(root, ".hermes-skills.json");
      const home = realpathSync(hermes);
      expect((await request("work", "skills/offline", "POST")).status).toBe(
        201
      );
      const prior = JSON.parse(readFileSync(stateFile, "utf8"));
      const legacy = JSON.stringify({
        default: { excluded: ["alpha"], installed: {} },
        work: {
          excluded: ["offline"],
          installed: prior[JSON.stringify([home, "work"])].installed,
        },
      });
      writeFileSync(stateFile, legacy);
      const alias = join(root, "hermes-alias");
      symlinkSync(home, alias, "dir");
      process.env.HERMES_HOME = alias;
      const owned = await preview("work");
      expect(owned.excluded).toEqual(["offline"]);
      expect(owned.remove).toEqual(["offline"]);
      expect(readFileSync(stateFile, "utf8")).toBe(legacy);

      const secondHome = join(root, "other-hermes");
      mkdirSync(secondHome);
      process.env.HERMES_HOME = secondHome;
      expect((await preview("default")).excluded).toEqual([]);
      expect((await exclude("default", "beta")).status).toBe(200);
      const migrated = JSON.parse(readFileSync(stateFile, "utf8"));
      expect(migrated.default).toBeUndefined();
      const nativeKey = JSON.stringify([
        realpathSync(join(root, "home/.hermes")),
        "default",
      ]);
      expect(migrated[nativeKey].excluded).toEqual(["alpha"]);
      expect(
        migrated[JSON.stringify([realpathSync(secondHome), "default"])].excluded
      ).toEqual(["beta"]);
      expect((await request("default", "skills/beta", "POST")).status).toBe(
        201
      );
      process.env.HERMES_HOME = alias;
      expect(await (await apply("work", owned.token)).json()).toMatchObject({
        removed: ["offline"],
      });
      expect(existsSync(join(work, "offline"))).toBe(false);
      expect(existsSync(join(secondHome, "skills/beta/SKILL.md"))).toBe(true);
    }
  ));

test("Hermes targets stay hidden and routes do not create a missing home", () =>
  withHermesFixture(async ({ root, request, exclude, preview, apply }) => {
    expect((await exclude("default", "beta")).status).toBe(200);
    const { token } = await preview("default");
    const absent = join(root, "hermes-not-installed");
    process.env.HERMES_HOME = absent;
    const stateFile = join(root, ".hermes-skills.json");
    const beforeMissing = readFileSync(stateFile, "utf8");
    expect(workbenchMetadata(loadLock()).hermesProfiles).toEqual([]);
    expect((await request("default", "skills/alpha", "POST")).status).toBe(400);
    expect((await request("default", "skills/alpha", "DELETE")).status).toBe(
      400
    );
    expect((await exclude("default", "alpha")).status).toBe(400);
    expect((await request("default", "sync")).status).toBe(400);
    expect((await apply("default", token)).status).toBe(400);
    expect(existsSync(absent)).toBe(false);
    expect(readFileSync(stateFile, "utf8")).toBe(beforeMissing);
  }));
