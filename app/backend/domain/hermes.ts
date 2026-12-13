import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { AlreadyExistsError, ValueError } from "./errors";
import { assertSkillName, copySkillTree } from "./skill-files";
import { resolveGlobalSkillSource } from "./skill-workspace";
import { syncSkillMdName } from "./skillMd";

const PROFILE_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const PROFILE_MARKERS = [
  "config.yaml",
  ".env",
  "SOUL.md",
  "profile.yaml",
  "auth.json",
  "state.db",
];
const SKILL_DOCS = new Bun.Glob("**/SKILL.md");
const EXCLUDED_SKILL_DIRS = new Set([
  ".git",
  ".github",
  ".hub",
  ".archive",
  ".curator_backups",
  ".locks",
  ".hermes-dist",
  ".venv",
  "venv",
  "node_modules",
  "site-packages",
  "__pycache__",
  ".tox",
  ".nox",
  ".pytest_cache",
  ".mypy_cache",
  ".ruff_cache",
]);
const SKILL_SUPPORT_DIRS = new Set([
  "references",
  "templates",
  "assets",
  "scripts",
]);

function hermesRoot(): string {
  const native = join(
    homedir(),
    ".hermes" + (process.env.HERMES_DATA_DIR_SUFFIX || "")
  );
  const configured = process.env.HERMES_HOME?.trim();
  if (!configured) return native;
  const expanded = configured.replace(
    /\$(?:\{([^}]+)\}|(\w+))/g,
    (match, braced, bare) => process.env[braced ?? bare] ?? match
  );
  const home = resolve(expanded.replace(/^~(?=\/|$)/, homedir()));
  if (home === native || home.startsWith(native + "/")) return native;
  const parent = dirname(home);
  return basename(parent) === "profiles" ? dirname(parent) : home;
}

function isNamedProfile(root: string, name: string): boolean {
  if (name === "default" || !PROFILE_ID.test(name)) return false;
  const home = join(root, name);
  if (!statSync(home, { throwIfNoEntry: false })?.isDirectory()) return false;
  if (existsSync(join(root, ".deleted", name))) return false;
  return PROFILE_MARKERS.some((marker) => {
    const stat = lstatSync(join(home, marker), { throwIfNoEntry: false });
    return stat?.isFile() || stat?.isSymbolicLink();
  });
}

export function hermesProfileDirs(): { name: string; path: string }[] {
  const root = hermesRoot();
  const profiles = join(root, "profiles");
  const names = statSync(profiles, { throwIfNoEntry: false })?.isDirectory()
    ? readdirSync(profiles).sort()
    : [];
  return [
    { name: "default", path: join(root, "skills") },
    ...names
      .filter((name) => isNamedProfile(profiles, name))
      .map((name) => ({
        name,
        path: join(profiles, name, "skills"),
      })),
  ];
}

export function profileSkillsDir(profile: string): string {
  const root = hermesRoot();
  if (profile === "default") return join(root, "skills");
  const profiles = join(root, "profiles");
  if (!isNamedProfile(profiles, profile))
    throw new ValueError(`Unknown Hermes profile: ${profile}`);
  return join(profiles, profile, "skills");
}

function isIndexedSkillPath(skillsDir: string, relative: string): boolean {
  const dirs = relative.split("/").slice(0, -1);
  return !dirs.some(
    (dir, i) =>
      EXCLUDED_SKILL_DIRS.has(dir) ||
      (SKILL_SUPPORT_DIRS.has(dir) &&
        existsSync(join(skillsDir, ...dirs.slice(0, i), "SKILL.md")))
  );
}

function hasDeclaredSkillName(path: string, name: string): boolean {
  try {
    const content = readFileSync(path, "utf8");
    const yaml =
      /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(
        content
      )?.[1];
    if (yaml === undefined) return false;
    const metadata: unknown = Bun.YAML.parse(yaml);
    return (
      metadata !== null &&
      typeof metadata === "object" &&
      "name" in metadata &&
      metadata.name === name
    );
  } catch {
    return false;
  }
}

function existingHermesSkill(
  skillsDir: string,
  name: string
): string | undefined {
  if (!statSync(skillsDir, { throwIfNoEntry: false })?.isDirectory()) return;
  for (const file of SKILL_DOCS.scanSync({
    cwd: skillsDir,
    dot: true,
    followSymlinks: true,
  })) {
    if (!isIndexedSkillPath(skillsDir, file)) continue;
    if (
      basename(dirname(file)) === name ||
      hasDeclaredSkillName(join(skillsDir, file), name)
    )
      return file;
  }
}

function reserveDestination(skillsDir: string, name: string): string {
  const target = join(skillsDir, name);
  mkdirSync(skillsDir, { recursive: true });
  try {
    mkdirSync(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST")
      throw new AlreadyExistsError(`Hermes skill already exists: ${name}`);
    throw error;
  }
  return target;
}

export function hasHermesSkill(destination: string, name: string): boolean {
  return (
    !!lstatSync(join(destination, name), { throwIfNoEntry: false }) ||
    !!existingHermesSkill(destination, name)
  );
}

function isCanonicalHermesPath(path: string): boolean {
  const root = hermesRoot();
  return realpathSync(path) === join(realpathSync(root), relative(root, path));
}

export async function installHermesSkill(
  name: string,
  profile: string
): Promise<void> {
  assertSkillName(name);
  const destination = profileSkillsDir(profile);
  if (lstatSync(join(destination, name), { throwIfNoEntry: false }))
    throw new AlreadyExistsError(`Hermes skill already exists: ${name}`);
  const existing = existingHermesSkill(destination, name);
  if (existing)
    throw new AlreadyExistsError(`Hermes skill already exists: ${existing}`);
  const source = await resolveGlobalSkillSource(name);
  const skillsDir = profileSkillsDir(profile);
  for (let path = skillsDir; path !== hermesRoot(); path = dirname(path)) {
    if (
      lstatSync(path, { throwIfNoEntry: false }) &&
      !isCanonicalHermesPath(path)
    )
      throw new AlreadyExistsError(`Not safe to install Hermes skill: ${name}`);
  }
  const target = reserveDestination(skillsDir, name);
  try {
    copySkillTree(source, target);
    syncSkillMdName(join(target, "SKILL.md"), name);
  } catch (error) {
    rmSync(target, { recursive: true, force: true });
    throw error;
  }
}

export function hermesSkillIdentity(
  target: string,
  name: string
): string | null {
  const directory = lstatSync(target, { throwIfNoEntry: false });
  const doc = join(target, "SKILL.md");
  if (
    !directory?.isDirectory() ||
    !isCanonicalHermesPath(target) ||
    !lstatSync(doc, { throwIfNoEntry: false })?.isFile() ||
    !hasDeclaredSkillName(doc, name)
  )
    return null;
  return JSON.stringify([
    target,
    directory.dev,
    directory.ino,
    directory.birthtimeMs,
  ]);
}

export function hasNestedHermesSkill(target: string): boolean {
  for (const file of SKILL_DOCS.scanSync({
    cwd: target,
    dot: true,
    onlyFiles: false,
  })) {
    if (file !== "SKILL.md") return true;
  }
  return false;
}

export function uninstallHermesSkill(name: string, profile: string): void {
  assertSkillName(name);
  const target = join(profileSkillsDir(profile), name);
  if (!lstatSync(target, { throwIfNoEntry: false })) return;
  if (!hermesSkillIdentity(target, name))
    throw new AlreadyExistsError(`Not safe to remove Hermes skill: ${name}`);
  if (hasNestedHermesSkill(target))
    throw new AlreadyExistsError(
      `Hermes skill contains another skill: ${name}`
    );
  rmSync(target, { recursive: true });
}
