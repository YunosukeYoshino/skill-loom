import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import type { WorkbenchMetadata } from "@shared/api-types";
import {
  catalogRoot,
  activeDir,
  claudeSkillsDir,
  geminiSkillsDir,
} from "./domain/config";
import { loadDeck, listProjectDecks } from "./domain/decks";
import { draftRows } from "./domain/drafts";
import { externalSourceSummary } from "./domain/external";
import { hermesProfileDirs } from "./domain/hermes";
import { hermesProfileState } from "./domain/hermes-sync";
import {
  globalCounts,
  globalTristateRows,
  type Lock,
} from "./domain/inventory";

export function workbenchMetadata(lock: Lock): WorkbenchMetadata {
  const [mainRows, archivedRows] = globalTristateRows(lock);
  const rows = [...mainRows, ...archivedRows];
  const sources = externalSourceSummary(lock);
  const hermesDirs = hermesProfileDirs();
  const profileState = hermesDirs.length ? hermesProfileState() : null;
  const targetStatus = (path: string) => ({
    path: path.startsWith(`${homedir()}/`)
      ? `~/${path.slice(homedir().length + 1)}`
      : path,
    skills: rows
      .filter((row) => existsSync(join(path, row.name, "SKILL.md")))
      .map((row) => row.name),
  });
  const decks = listProjectDecks().map((name) => ({
    name,
    skills: projectDeckSkills(name),
  }));
  return {
    catalogName: basename(catalogRoot()),
    deckSkills: Object.fromEntries(
      decks.map(({ name, skills }) => [name, skills])
    ),
    targets: [
      { label: "Claude Code", path: claudeSkillsDir() },
      { label: "Codex CLI", path: activeDir() },
      { label: "Antigravity", path: geminiSkillsDir() },
    ].map((target) => ({
      ...target,
      ...targetStatus(target.path),
    })),
    hermesProfiles: profileState
      ? hermesDirs.map(({ name, path }) => {
          const status = targetStatus(path);
          return {
            name,
            ...status,
            ...profileState(name, path, status.skills),
          };
        })
      : [],
    globalCounts: globalCounts(mainRows, archivedRows),
    sourceCount: sources.length,
    draftCount: draftRows(lock).length,
    deckCounts: Object.fromEntries(
      decks.map(({ name, skills }) => [name, skills.length])
    ),
  };
}

function projectDeckSkills(name: string): string[] {
  try {
    return loadDeck(name, new Set(), true)[1];
  } catch (error) {
    throw new Error(`Project deck "${name}": ${(error as Error).message}`, {
      cause: error,
    });
  }
}
