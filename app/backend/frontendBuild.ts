import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const BUILD_INPUTS = [
  "index.html",
  "package.json",
  "bun.lock",
  "tsconfig.json",
  "vite.config.ts",
  "public",
  "src",
  "../shared",
];

/** A directory's own mtime is included because deleting a file changes only that. */
function isNewerThan(time: number, path: string): boolean {
  const stat = statSync(path);
  return (
    stat.mtimeMs > time ||
    (stat.isDirectory() &&
      readdirSync(path).some((name) => isNewerThan(time, join(path, name))))
  );
}

export function isFrontendBuildFresh(frontendDir: string): boolean {
  const builtAt = statSync(join(frontendDir, "dist", "index.html")).mtimeMs;
  return !BUILD_INPUTS.map((input) => join(frontendDir, input)).some(
    (path) => existsSync(path) && isNewerThan(builtAt, path)
  );
}
