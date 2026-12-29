import { type Dirent, lstatSync, readdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { activeDir, archiveDir } from "./config";
import { isArgvSafeSkillName } from "./external";
import { loadLock, sortNames } from "./inventory";

export function deployedSkillDir(name: string): string | null {
  for (const root of [activeDir(), archiveDir()]) {
    try {
      const path = realpathSync(join(root, name));
      if (lstatSync(path).isDirectory()) return path;
    } catch {
      continue;
    }
  }
  return null;
}

function entryStamp(path: string): string {
  try {
    const { ino, ctimeMs, size } = lstatSync(path);
    return `${ino}:${ctimeMs}:${size}`;
  } catch {
    return "unreadable";
  }
}

function listEntries(dir: string): Dirent[] {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

function descendantsStamp(root: string): string {
  const stamps: string[] = [];
  const pending = [""];
  for (let dir = pending.pop(); dir !== undefined; dir = pending.pop()) {
    for (const entry of listEntries(join(root, dir))) {
      const path = join(dir, entry.name);
      stamps.push(`${path}\0${entryStamp(join(root, path))}`);
      if (entry.isDirectory()) pending.push(path);
    }
  }
  return sortNames(stamps).join("\n");
}

function lockedExternalNames(): string[] {
  try {
    return Object.keys(loadLock().external ?? {});
  } catch {
    return [];
  }
}

function externalStamps(readNames: () => string[]): Map<string, string> {
  const stamps = new Map<string, string>();
  for (const name of readNames()) {
    if (!isArgvSafeSkillName(name)) continue;
    const dir = deployedSkillDir(name);
    if (dir) stamps.set(name, descendantsStamp(dir));
  }
  return stamps;
}

export function trackExternalDeployments(
  readNames: () => string[] = lockedExternalNames
): () => string[] {
  const before = externalStamps(readNames);
  return () => {
    const after = externalStamps(readNames);
    return sortNames(
      [...after.keys()].filter((name) => after.get(name) !== before.get(name))
    );
  };
}
