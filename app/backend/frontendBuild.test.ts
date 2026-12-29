import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isFrontendBuildFresh } from "./frontendBuild";

const SOURCE_TIME = new Date("2026-01-01T00:00:00Z");
const BUILD_TIME = new Date("2026-01-02T00:00:00Z");
const EDIT_TIME = new Date("2026-01-03T00:00:00Z");

let app: string;
let frontend: string;

function write(path: string, time: Date): void {
  writeFileSync(join(app, path), path);
  utimesSync(join(app, path), time, time);
}

beforeEach(() => {
  app = mkdtempSync(join(tmpdir(), "frontend-build-"));
  frontend = join(app, "frontend");
  for (const dir of ["shared", "frontend/src/api", "frontend/public"])
    mkdirSync(join(app, dir), { recursive: true });
  mkdirSync(join(frontend, "dist"));
  for (const file of [
    "shared/types.ts",
    "frontend/src/api/client.ts",
    "frontend/src/main.tsx",
    "frontend/public/icon.svg",
    "frontend/index.html",
    "frontend/package.json",
    "frontend/bun.lock",
    "frontend/tsconfig.json",
    "frontend/vite.config.ts",
    "frontend/tsconfig.tsbuildinfo",
  ])
    write(file, SOURCE_TIME);
  for (const entry of readdirSync(app, {
    recursive: true,
    withFileTypes: true,
  }))
    if (entry.isDirectory())
      utimesSync(join(entry.parentPath, entry.name), SOURCE_TIME, SOURCE_TIME);
  write("frontend/dist/index.html", BUILD_TIME);
});

afterEach(() => rmSync(app, { recursive: true, force: true }));

describe("isFrontendBuildFresh", () => {
  test("keeps a build that is newer than everything it was built from", () => {
    expect(isFrontendBuildFresh(frontend)).toBe(true);
  });

  test.each([
    "shared/types.ts",
    "frontend/src/api/client.ts",
    "frontend/public/icon.svg",
    "frontend/index.html",
    "frontend/package.json",
    "frontend/bun.lock",
    "frontend/tsconfig.json",
    "frontend/vite.config.ts",
  ])("rejects a build older than %s", (path) => {
    write(path, EDIT_TIME);
    expect(isFrontendBuildFresh(frontend)).toBe(false);
  });

  test.each(["src/api/client.ts", "public"])(
    "rejects a build after %s was deleted",
    (path) => {
      rmSync(join(frontend, path), { recursive: true });
      expect(isFrontendBuildFresh(frontend)).toBe(false);
    }
  );

  test("ignores files the build itself writes", () => {
    write("frontend/tsconfig.tsbuildinfo", EDIT_TIME);
    expect(isFrontendBuildFresh(frontend)).toBe(true);
  });
});
