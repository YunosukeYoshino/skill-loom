import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import type { SkillInspection } from "../../shared/skill-inspection";
import { trackExternalDeployments } from "../domain/external-deployments";
import { inspectDeployments } from "../inspectDeployments";
import { inspectSkills } from "./skillspector";

const REPORT = JSON.stringify({
  issues: [
    {
      id: "E1",
      severity: "HIGH",
      category: "Data Exfiltration",
      location: { file: "SKILL.md", start_line: 1 },
    },
  ],
  analysis_completeness: { is_complete: true, status: "complete" },
});

const savedEnv = { ...process.env };
let root: string;
let bin: string;
let reports: string;

function placeSkill(name: string, content = "v1", state = "active"): void {
  mkdirSync(join(root, state, name), { recursive: true });
  writeFileSync(join(root, state, name, "SKILL.md"), content);
}

function writeLock(...names: string[]): void {
  writeFileSync(
    join(root, "skills.lock.json"),
    JSON.stringify({
      version: 1,
      custom: { repo: "owner/catalog", skills: {} },
      external: Object.fromEntries(
        names.map((name) => [
          name,
          {
            source: "owner/fixtures",
            sourceUrl: "https://github.com/owner/fixtures.git",
            skillPath: `skills/${name}/SKILL.md`,
          },
        ])
      ),
      vendor: {},
    })
  );
}

function fakeSkillSpector(
  scan: string,
  version = "SkillSpector v2.14.0"
): void {
  writeFileSync(
    bin,
    `#!/bin/bash
if [ "$1" = "--version" ]; then echo "${version}"; exit 0; fi
printf '%s\\n' "$*" >> "${root}/calls"
env > "${root}/env"
while [ "$1" != "--output" ]; do shift; done
output="$2"
${scan}
`
  );
  chmodSync(bin, 0o755);
}

async function onlyInspection(name: string): Promise<SkillInspection> {
  const [inspection] = await inspectSkills([name]);
  if (!inspection) throw new Error("one result per skill is expected");
  return inspection;
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "skillspector-"));
  bin = join(root, "skillspector");
  reports = join(root, "reports");
  Object.assign(process.env, {
    MY_SKILLS_ACTIVE_DIR: join(root, "active"),
    MY_SKILLS_ARCHIVE_DIR: join(root, "archive"),
    MY_SKILLS_LOCK_FILE: join(root, "skills.lock.json"),
    MY_SKILLS_INSPECTIONS_DIR: reports,
    MY_SKILLS_SKILLSPECTOR_BIN: bin,
    MY_SKILLS_INSPECTION_TIMEOUT: "20",
    FIXTURE_TOKEN: "must-not-leak",
  });
  writeLock("paper-crane", "tin-kettle");
  placeSkill("paper-crane");
});

afterEach(() => {
  for (const name of Object.keys(process.env))
    if (!(name in savedEnv)) delete process.env[name];
  Object.assign(process.env, savedEnv);
  rmSync(root, { recursive: true, force: true });
});

describe("inspectSkills", () => {
  test("reads the report even when SkillSpector exits with 2", async () => {
    fakeSkillSpector(`printf '%s' '${REPORT}' > "$output"; exit 2`);
    const inspection = await onlyInspection("paper-crane");
    expect(inspection).toMatchObject({
      state: "inspected",
      warnings: [{ rule: "E1", count: 1 }],
      gaps: null,
    });
    const reportPath = join(reports, "paper-crane.json");
    expect(statSync(reportPath).mode & 0o777).toBe(0o600);
    expect(statSync(reports).mode & 0o777).toBe(0o700);
    expect(readdirSync(reports)).toEqual(["paper-crane.json"]);
  });

  test("scans without an LLM and without the user's credentials", async () => {
    fakeSkillSpector(`printf '%s' '${REPORT}' > "$output"`);
    await inspectSkills(["paper-crane"]);
    expect(readFileSync(join(root, "calls"), "utf-8")).toContain("--no-llm");
    expect(readFileSync(join(root, "env"), "utf-8")).not.toContain(
      "FIXTURE_TOKEN"
    );
  });

  test("says when SkillSpector is not installed and drops the stale report", async () => {
    mkdirSync(reports);
    writeFileSync(join(reports, "paper-crane.json"), REPORT);
    expect(await onlyInspection("paper-crane")).toMatchObject({
      state: "not-inspected",
      reason: { kind: "not-installed" },
    });
    expect(existsSync(join(reports, "paper-crane.json"))).toBe(false);
  });

  test("does not scan with another version", async () => {
    fakeSkillSpector("exit 0", "SkillSpector v2.13.9");
    expect(await onlyInspection("paper-crane")).toMatchObject({
      state: "not-inspected",
      reason: { kind: "version-mismatch", found: "2.13.9" },
    });
    expect(existsSync(join(root, "calls"))).toBe(false);
  });

  test("stops at the time limit", async () => {
    process.env.MY_SKILLS_INSPECTION_TIMEOUT = "1";
    fakeSkillSpector("exec sleep 30");
    expect(await onlyInspection("paper-crane")).toMatchObject({
      state: "not-inspected",
      reason: { kind: "timeout", seconds: 2 },
    });
  });

  test.each(["exit 0", 'echo "not json" > "$output"; exit 1'])(
    "reports a run without a readable report: %s",
    async (scan) => {
      fakeSkillSpector(scan);
      expect(await onlyInspection("paper-crane")).toMatchObject({
        state: "not-inspected",
        reason: { kind: "failed" },
      });
    }
  );

  test("does not reject when the report directory cannot be made", async () => {
    fakeSkillSpector("exit 0");
    writeFileSync(join(root, "file"), "");
    process.env.MY_SKILLS_INSPECTIONS_DIR = join(root, "file", "reports");
    expect(await onlyInspection("paper-crane")).toMatchObject({
      state: "not-inspected",
      reason: { kind: "failed" },
    });
  });

  test("finishes an earlier inspection before starting a later one", async () => {
    fakeSkillSpector(
      `echo start >> "${root}/order"; sleep 0.2; echo end >> "${root}/order"; printf '%s' '${REPORT}' > "$output"`
    );
    await Promise.all([
      inspectSkills(["paper-crane"]),
      inspectSkills(["paper-crane"]),
    ]);
    expect(readFileSync(join(root, "order"), "utf-8")).toBe(
      "start\nend\nstart\nend\n"
    );
  });

  test("keeps the other results when one skill is missing", async () => {
    fakeSkillSpector(`printf '%s' '${REPORT}' > "$output"`);
    const inspections = await inspectSkills(["paper-crane", "tin-kettle"]);
    expect(inspections.map(({ skill, state }) => [skill, state])).toEqual([
      ["paper-crane", "inspected"],
      ["tin-kettle", "not-inspected"],
    ]);
  });
});

describe("trackExternalDeployments", () => {
  test("names new and rewritten skills only", () => {
    writeLock("paper-crane", "tin-kettle", "wool-hat");
    placeSkill("wool-hat");
    const placed = trackExternalDeployments();
    placeSkill("paper-crane", "version two");
    placeSkill("tin-kettle");
    expect(placed()).toEqual(["paper-crane", "tin-kettle"]);
  });

  test("does not count a move to the archive or a skill outside the lock", () => {
    const placed = trackExternalDeployments();
    mkdirSync(join(root, "archive"));
    Bun.spawnSync([
      "mv",
      join(root, "active/paper-crane"),
      join(root, "archive"),
    ]);
    placeSkill("not-in-the-lock");
    expect(placed()).toEqual([]);
  });

  test("survives a missing lock", () => {
    process.env.MY_SKILLS_LOCK_FILE = join(root, "none.json");
    expect(trackExternalDeployments()()).toEqual([]);
  });
});

describe("inspectDeployments", () => {
  function post(handler: () => Response): Promise<Response> {
    const app = new Hono();
    app.post("/place", inspectDeployments, handler);
    return Promise.resolve(app.request("/place", { method: "POST" }));
  }

  test("adds the results to the body and keeps the status", async () => {
    fakeSkillSpector(`printf '%s' '${REPORT}' > "$output"; exit 1`);
    const response = await post(() => {
      placeSkill("tin-kettle");
      return Response.json({ message: "partly failed" }, { status: 500 });
    });
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
      message: "partly failed",
      inspections: [{ skill: "tin-kettle", state: "inspected" }],
    });
  });

  test("keeps the response alive while a slow inspection runs", async () => {
    const finish = join(root, "finish");
    fakeSkillSpector(
      `while [ ! -e "${finish}" ]; do sleep 0.05; done; printf '%s' '${REPORT}' > "$output"`
    );
    const pending = post(() => {
      placeSkill("tin-kettle");
      return Response.json({ message: "placed" }, { status: 201 });
    });
    const early = await Promise.race([pending, Bun.sleep(3_000)]);
    if (!early) writeFileSync(finish, "");
    const response = await pending;
    const reader = response.body!.getReader();
    const chunks: Uint8Array[] = [];
    for (let i = 0; early && i < 3; i++)
      chunks.push((await reader.read()).value!);
    writeFileSync(finish, "");
    for (let next = await reader.read(); !next.done; next = await reader.read())
      chunks.push(next.value);

    expect(early).toBeDefined();
    expect(response.status).toBe(201);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(await new Response(Buffer.concat(chunks)).json()).toMatchObject({
      message: "placed",
      inspections: [{ skill: "tin-kettle", state: "inspected" }],
    });
  });

  test("reports skills placed before an unhandled error", async () => {
    const response = await post(() => {
      placeSkill("tin-kettle");
      throw new Error("fixture failure");
    });
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
      inspections: [{ skill: "tin-kettle", reason: { kind: "not-installed" } }],
    });
  });

  test("leaves the body alone when nothing was placed", async () => {
    const response = await post(() => Response.json({ message: "preview" }));
    expect(await response.json()).toEqual({ message: "preview" });
  });
});
