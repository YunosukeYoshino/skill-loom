import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  externalCheckSnapshot,
  resetExternalCheckStateForTest,
  replaceExternalUpdateStatuses,
  startExternalCheckAll,
} from "./external-check-state";

let root: string;
const previous = new Map<string, string | undefined>();

function env(name: string, value: string) {
  previous.set(name, process.env[name]);
  process.env[name] = value;
}

function write(path: string, content: string) {
  const file = join(root, path);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, content);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "external-check-state-"));
  env("MY_SKILLS_CATALOG_DIR", root);
  env("MY_SKILLS_CATALOG_EXPLICIT", "1");
  env("MY_SKILLS_ACTIVE_DIR", join(root, "active"));
  env("MY_SKILLS_ARCHIVE_DIR", join(root, "archive"));
  env("MY_SKILLS_GLOBAL_LOCK_FILE", join(root, "cli-lock.json"));
  env(
    "MY_SKILLS_EXTERNAL_CANDIDATES_FILE",
    join(root, "external-candidates.json")
  );
  mkdirSync(join(root, "active/alpha"), { recursive: true });
  mkdirSync(join(root, "archive"), { recursive: true });
  write(
    "active/alpha/SKILL.md",
    "---\nname: alpha\ndescription: installed fixture\n---\n"
  );
  write(
    "skills.lock.json",
    JSON.stringify({
      version: 1,
      custom: { repo: "owner/catalog", skills: {} },
      external: {
        alpha: {
          source: "owner-one/repo-one",
          sourceUrl: "https://github.com/owner-one/repo-one.git",
          skillPath: "skills/alpha/SKILL.md",
        },
      },
      vendor: {},
    })
  );
  write(
    "external-candidates.json",
    JSON.stringify([
      {
        name: "alpha",
        description: "fixture",
        path: "skills/alpha/SKILL.md",
        contentHash: "deadbeef",
      },
    ])
  );
  resetExternalCheckStateForTest();
});

afterEach(() => {
  resetExternalCheckStateForTest();
  for (const [name, value] of previous) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  previous.clear();
});

async function finishExternalCheck() {
  for (let index = 0; index < 100; index++) {
    if (externalCheckSnapshot().checkAll.status === "idle") break;
    await Bun.sleep(10);
  }
}

test("check-all runs in the background and keeps its result", async () => {
  const started = startExternalCheckAll();
  expect(started.status).toBe("running");
  expect(started.lastStartedAt).toBeNumber();
  expect(startExternalCheckAll().lastStartedAt).toBe(started.lastStartedAt);
  expect(externalCheckSnapshot().checkAll.status).toBe("running");

  await finishExternalCheck();

  const finished = externalCheckSnapshot();
  expect(finished.checkAll.status).toBe("idle");
  expect(finished.checkAll.lastFinishedAt).toBeNumber();
  expect(finished.checkAll.completionId).toBe(1);
  expect(finished.message).toEqual({
    code: "api.updatesFound",
    params: { count: 1 },
  });
  expect(finished.updateStatusBySource).toEqual({
    "owner-one/repo-one": { checked: true, updatable: ["alpha"] },
  });

  const restarted = startExternalCheckAll();
  expect(restarted.status).toBe("running");
  expect(restarted.lastFinishedAt).toBe(finished.checkAll.lastFinishedAt);
  expect(restarted.completionId).toBe(finished.checkAll.completionId);
  expect(externalCheckSnapshot().message).toEqual(finished.message);

  await finishExternalCheck();
  expect(externalCheckSnapshot().checkAll.status).toBe("idle");
  expect(externalCheckSnapshot().checkAll.completionId).toBe(2);
});

test("newer source status wins over a stale background completion", async () => {
  startExternalCheckAll();
  replaceExternalUpdateStatuses({
    "owner-one/repo-one": { checked: true, updatable: [] },
  });

  await finishExternalCheck();

  const finished = externalCheckSnapshot();
  expect(finished.checkAll.status).toBe("idle");
  expect(finished.checkAll.completionId).toBeNull();
  expect(finished.checkAll.lastFinishedAt).toBeNull();
  expect(finished.updateStatusBySource).toEqual({
    "owner-one/repo-one": { checked: true, updatable: [] },
  });
  expect(finished.message).toEqual({ code: "api.upToDate" });
});
