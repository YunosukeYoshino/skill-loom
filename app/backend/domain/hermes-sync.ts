import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import type { HermesSyncPreview, HermesSyncResult } from "@shared/api-types";
import { activeDir, hermesStateFile } from "./config";
import { AlreadyExistsError, ValueError } from "./errors";
import {
  hasHermesSkill,
  hasNestedHermesSkill,
  hermesSkillIdentity,
  installHermesSkill,
  profileSkillsDir,
  resolvedHermesHome,
  stageHermesRemoval,
} from "./hermes";
import {
  loadLock,
  visibleGlobalSkillNames,
  visibleInstalledNames,
} from "./inventory";
import {
  assertSkillFileLimits,
  assertSkillName,
  listSkillFiles,
  skillTreeHash,
  writeSkillJson,
} from "./skill-files";
import { resolveGlobalSkillSource } from "./skill-workspace";
import { rewriteSkillMdName } from "./skillMd";

interface ProfileState {
  excluded: string[];
  installed: Record<string, string>;
}

type HermesState = Record<string, ProfileState>;

interface HermesChange {
  rollback: () => void;
  commit?: () => void;
}

async function withFileChanges<T>(
  run: (changes: HermesChange[]) => Promise<T>
): Promise<T> {
  const changes: HermesChange[] = [];
  let result: T;
  try {
    result = await run(changes);
  } catch (error) {
    const failures: unknown[] = [];
    for (const change of changes.reverse()) {
      try {
        change.rollback();
      } catch (failure) {
        failures.push(failure);
      }
    }
    if (failures.length > 0)
      throw new AggregateError(
        [error, ...failures],
        "Could not roll back Hermes changes"
      );
    throw error;
  }
  for (const change of changes) {
    try {
      change.commit?.();
    } catch (error) {
      console.error("Could not clean up staged Hermes removal", error);
    }
  }
  return result;
}

function profileKey(profile: string, home = resolvedHermesHome()): string {
  return JSON.stringify([home, profile]);
}

function canonicalLegacyTarget(profile: string, name: string, target: string) {
  if (!isAbsolute(target)) return null;
  const skills = dirname(target);
  const home =
    profile === "default" ? dirname(skills) : dirname(dirname(dirname(skills)));
  const relativeSkills =
    profile === "default" ? ["skills"] : ["profiles", profile, "skills"];
  if (target !== join(home, ...relativeSkills, name)) return null;
  const resolved = resolvedHermesHome(home);
  return { home: resolved, target: join(resolved, ...relativeSkills, name) };
}

function legacyInstallation(
  profile: string,
  name: string,
  fingerprint: string
) {
  try {
    const value: unknown = JSON.parse(fingerprint);
    if (!Array.isArray(value)) return null;
    const hasHash = value.length === 2 && typeof value[0] === "string";
    const identity: unknown = hasHash ? JSON.parse(value[0]) : value;
    if (!Array.isArray(identity) || typeof identity[0] !== "string")
      return null;
    const canonical = canonicalLegacyTarget(profile, name, identity[0]);
    if (!canonical) return null;
    const canonicalIdentity = [canonical.target, ...identity.slice(1)];
    return {
      home: canonical.home,
      fingerprint: JSON.stringify(
        hasHash
          ? [JSON.stringify(canonicalIdentity), value[1]]
          : canonicalIdentity
      ),
    };
  } catch {
    return null;
  }
}

function legacyInstallsByHome(
  profile: string,
  legacy: ProfileState,
  defaultHome: string
) {
  const installs = new Map<string, [string, string][]>();
  for (const [name, fingerprint] of Object.entries(legacy.installed)) {
    const install = legacyInstallation(profile, name, fingerprint);
    const home = install?.home ?? defaultHome;
    const entries = installs.get(home) ?? [];
    entries.push([name, install?.fingerprint ?? fingerprint]);
    installs.set(home, entries);
  }
  return installs;
}

function migrateProfile(
  state: HermesState,
  profile: string,
  legacy: ProfileState
): void {
  const defaultHome = resolvedHermesHome(join(homedir(), ".hermes"));
  const installs = legacyInstallsByHome(profile, legacy, defaultHome);
  const exclusionHome =
    (installs.size === 1 ? installs.keys().next().value : undefined) ??
    defaultHome;
  if (!installs.has(exclusionHome)) installs.set(exclusionHome, []);
  for (const [home, entries] of installs) {
    const key = profileKey(profile, home);
    const scoped = state[key];
    state[key] = {
      excluded:
        scoped?.excluded ?? (home === exclusionHome ? legacy.excluded : []),
      installed: { ...Object.fromEntries(entries), ...scoped?.installed },
    };
  }
}

function readState(path = hermesStateFile()): HermesState {
  if (!existsSync(path)) return {};
  const entries = Object.entries<HermesState[string]>(
    JSON.parse(readFileSync(path, "utf8"))
  );
  const scoped = Object.fromEntries(
    entries.filter(([key]) => key.startsWith("["))
  );
  for (const [key, legacy] of entries) {
    if (!key.startsWith("[")) migrateProfile(scoped, key, legacy);
  }
  return scoped;
}

function profileState(state: HermesState, profile: string): ProfileState {
  if (!Object.hasOwn(state, profile)) return { excluded: [], installed: {} };
  return state[profile];
}

export function hermesProfileState() {
  const state = readState();
  return (profile: string, path: string, skills: string[]) => {
    const current = profileState(state, profileKey(profile));
    return {
      excluded: current.excluded,
      managed: skills.filter(
        (name) =>
          removable(path, name, current) &&
          !hasNestedHermesSkill(join(path, name))
      ),
    };
  };
}

let writing = false;

function saveProfile(
  path: string,
  profile: string,
  expected: string,
  current: ProfileState
): void {
  const lock = `${path}.lock`;
  mkdirSync(dirname(path), { recursive: true });
  try {
    mkdirSync(lock);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST")
      throw new AlreadyExistsError("Another Hermes change is being saved");
    throw error;
  }
  try {
    const latest = readState(path);
    if (JSON.stringify(profileState(latest, profile)) !== expected)
      throw new AlreadyExistsError("Hermes profile changed. Try again.");
    writeSkillJson(path, { ...latest, [profile]: current });
  } finally {
    try {
      rmdirSync(lock);
    } catch (error) {
      console.error("Could not release Hermes state lock", error);
    }
  }
}

async function withProfileWrite<T>(
  profile: string,
  run: (state: ProfileState, save: () => void) => T | Promise<T>
): Promise<T> {
  if (writing)
    throw new AlreadyExistsError("Another Hermes change is in progress");
  writing = true;
  try {
    profileSkillsDir(profile);
    const path = hermesStateFile();
    const key = profileKey(profile);
    const current = profileState(readState(path), key);
    const expected = JSON.stringify(current);
    return await run(current, () => saveProfile(path, key, expected, current));
  } finally {
    writing = false;
  }
}

function updateExclusion(state: ProfileState, name: string, excluded: boolean) {
  const names = new Set(state.excluded);
  if (excluded) names.add(name);
  else names.delete(name);
  state.excluded = [...names].sort();
}

export function setHermesExclusion(
  profile: string,
  name: string,
  excluded: boolean
) {
  assertSkillName(name);
  return withProfileWrite(profile, (state, save) => {
    if (excluded && !visibleGlobalSkillNames(loadLock()).has(name))
      throw new ValueError(`Unknown global skill: ${name}`);
    updateExclusion(state, name, excluded);
    save();
  });
}

async function installOwned(
  profile: string,
  name: string,
  state: ProfileState,
  changes: HermesChange[]
) {
  const install = await installHermesSkill(name, profile);
  try {
    const identity = installedFingerprint(install.target, name);
    if (identity) state.installed[name] = identity;
  } catch (error) {
    install.rollback();
    throw error;
  }
  changes.push(install);
}

function stageRemoval(
  profile: string,
  name: string,
  state: ProfileState,
  changes: HermesChange[]
) {
  const removal = stageHermesRemoval(name, profile, () =>
    removable(profileSkillsDir(profile), name, state)
  );
  if (removal) changes.push(removal);
  delete state.installed[name];
}

export function setHermesInstallation(
  profile: string,
  name: string,
  installed: boolean
) {
  return withProfileWrite(profile, (state, save) =>
    withFileChanges(async (changes) => {
      if (installed) await installOwned(profile, name, state, changes);
      else stageRemoval(profile, name, state, changes);
      updateExclusion(state, name, !installed);
      save();
    })
  );
}

function removable(path: string, name: string, state: ProfileState): boolean {
  const identity = state.installed[name];
  if (!identity) return false;
  try {
    return identity === installedFingerprint(join(path, name), name);
  } catch {
    return false;
  }
}

function installedFingerprint(target: string, name: string): string | null {
  const identity = hermesSkillIdentity(target, name);
  return identity && JSON.stringify([identity, skillTreeHash(target)]);
}

async function inspectAdditions(candidates: string[]) {
  const add: string[] = [];
  const notInstallable: string[] = [];
  for (const name of candidates) {
    try {
      const source = await resolveGlobalSkillSource(name);
      const files = listSkillFiles(source);
      const rewritten = rewriteSkillMdName(
        readFileSync(join(source, "SKILL.md"), "utf8"),
        name
      );
      if (rewritten !== null) {
        const rewrittenSize = Buffer.byteLength(rewritten);
        const bytes = files.reduce(
          (sum, file) =>
            sum + (file.path === "SKILL.md" ? rewrittenSize : file.size),
          0
        );
        assertSkillFileLimits(files.length, bytes);
      }
      add.push(name);
    } catch {
      notInstallable.push(name);
    }
  }
  return { add, notInstallable };
}

async function preview(
  profile: string,
  state: ProfileState
): Promise<HermesSyncPreview> {
  const path = profileSkillsDir(profile);
  const excluded = state.excluded;
  const excludedSet = new Set(excluded);
  const active = [...visibleInstalledNames(loadLock(), activeDir())].sort();
  const eligible = active.filter((name) => !excludedSet.has(name));
  const existing = eligible.filter((name) => hasHermesSkill(path, name));
  const skippedSet = new Set(existing);
  const additions = await inspectAdditions(
    eligible.filter((name) => !skippedSet.has(name))
  );
  const recorded = excluded.filter(
    (name) =>
      Object.hasOwn(state.installed, name) && existsSync(join(path, name))
  );
  const remove = recorded.filter(
    (name) =>
      removable(path, name, state) && !hasNestedHermesSkill(join(path, name))
  );
  const blocked = recorded.filter((name) => !remove.includes(name));
  const skipped = [...existing, ...blocked].sort();
  const plan = { ...additions, excluded, remove, skipped };
  const token = createHash("sha256")
    .update(
      JSON.stringify([
        profile,
        path,
        plan,
        remove.map((name) => state.installed[name]),
      ])
    )
    .digest("hex");
  return { ...plan, token };
}

export function previewHermesSync(profile: string): Promise<HermesSyncPreview> {
  return preview(profile, profileState(readState(), profileKey(profile)));
}

export function applyHermesSync(
  profile: string,
  token: string
): Promise<HermesSyncResult> {
  return withProfileWrite(profile, (state, save) =>
    withFileChanges(async (changes) => {
      const plan = await preview(profile, state);
      if (plan.token !== token)
        throw new AlreadyExistsError(
          "Hermes preview changed. Preview the changes again."
        );
      const result: HermesSyncResult = { added: [], removed: [], errors: [] };
      for (const name of plan.add) {
        try {
          await installOwned(profile, name, state, changes);
          result.added.push(name);
        } catch (error) {
          result.errors.push({ name, message: String(error) });
        }
      }
      for (const name of plan.remove) {
        try {
          if (!removable(profileSkillsDir(profile), name, state))
            throw new AlreadyExistsError("Hermes skill changed after preview");
          stageRemoval(profile, name, state, changes);
          result.removed.push(name);
        } catch (error) {
          result.errors.push({ name, message: String(error) });
        }
      }
      if (changes.length > 0) save();
      return result;
    })
  );
}
