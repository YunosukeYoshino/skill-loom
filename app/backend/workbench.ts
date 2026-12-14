import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { WorkbenchMetadata } from "@shared/api-types";
import { activeDir, claudeSkillsDir, geminiSkillsDir } from "./domain/config";
import { loadDeck, listProjectDecks } from "./domain/decks";
import { draftRows } from "./domain/drafts";
import { externalSourceSummary } from "./domain/external";
import { hermesProfileDirs } from "./domain/hermes";
import { hermesProfileState } from "./domain/hermes-sync";
import { globalTristateRows, type Lock } from "./domain/inventory";

export function workbenchMetadata(lock: Lock): WorkbenchMetadata {
  const rows = globalTristateRows(lock).flat();
  const sources = externalSourceSummary(lock);
  const profileState = hermesProfileState();
  const targetStatus = (path: string) => ({
    path: path.startsWith(`${homedir()}/`)
      ? `~/${path.slice(homedir().length + 1)}`
      : path,
    skills: rows
      .filter((row) => existsSync(join(path, row.name, "SKILL.md")))
      .map((row) => row.name),
  });
  return {
    targets: [
      { label: "Claude Code", path: claudeSkillsDir() },
      { label: "Codex CLI", path: activeDir() },
      { label: "Antigravity", path: geminiSkillsDir() },
    ].map((target) => ({
      ...target,
      ...targetStatus(target.path),
    })),
    hermesProfiles: hermesProfileDirs().map(({ name, path }) => {
      const status = targetStatus(path);
      return { name, ...status, ...profileState(name, path, status.skills) };
    }),
    globalCount: rows.length,
    sourceCount: sources.length,
    draftCount: draftRows(lock).length,
    deckCounts: Object.fromEntries(
      listProjectDecks().map((name) => [name, projectDeckCount(name)])
    ),
  };
}

function projectDeckCount(name: string): number {
  try {
    return loadDeck(name, new Set(), true)[1].length;
  } catch (error) {
    throw new Error(`Project deck "${name}": ${(error as Error).message}`, {
      cause: error,
    });
  }
}
