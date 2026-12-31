import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type {
  Project,
  ProjectChange,
  ProjectPreview,
  ProjectSkill,
  ProjectSource,
  ProjectStatus,
} from "../../shared/project-types";
import {
  activeDir,
  archiveDir,
  catalogRoot,
  globalLockFile,
  projectsDir,
} from "./config";
import { canonicalPath, resolveCatalogPath } from "./catalogPaths";
import { customSkillRepoDir } from "./custom";
import { loadDeck, UnknownDeckError } from "./decks";
import {
  AlreadyExistsError,
  UnapprovedRemovalError,
  ValueError,
} from "./errors";
import { frontmatterName } from "../infrastructure/github";
import {
  frontmatterDescription,
  loadGlobalLock,
  type Lock,
  trackedSkills,
} from "./inventory";
import {
  assertSkillName,
  copySkillTree,
  listSkillFiles,
  SKILL_TEXT_LIMIT,
  skillFilePath,
  skillTreeHash,
  writeSkillJson,
} from "./skill-files";
import { splitLines, unifiedDiff } from "./diff";
import { importDraftSkill } from "./drafts";
import { commitRepoChanges } from "../infrastructure/git";

// Codex と Antigravity は .agents/skills を直接読む（skills@1.7.6）。
const SKILL_DIRS = [".agents/skills", ".claude/skills"];
type Manifest = {
  version: 1;
  skills: Record<
    string,
    { source: ProjectSource; sourceVersion?: string | null; hash: string }
  >;
};

function present(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

function validateName(name: string): void {
  if (!/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(name))
    throw new ValueError("Invalid project name");
}

function registryPath(name: string): string {
  validateName(name);
  return skillFilePath(projectsDir(), `${name}.json`);
}

function overlaps(a: string, b: string): boolean {
  const rel = relative(a, b);
  return (
    !rel || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`))
  );
}

// fallow-ignore-next-line complexity
function validateProject(project: Project, allowMissing = false): Project {
  validateName(project.name);
  if (!isAbsolute(project.path))
    throw new ValueError("Project path must be an existing absolute directory");
  if (!existsSync(project.path)) {
    if (allowMissing) return project;
    throw new ValueError("Project path must be an existing absolute directory");
  }
  if (!statSync(project.path).isDirectory()) {
    if (allowMissing) return project;
    throw new ValueError("Project path must be an existing absolute directory");
  }
  if (allowMissing && lstatSync(project.path).isSymbolicLink())
    throw new ValueError(
      "Registered project root must not be replaced by a symlink"
    );
  const path = realpathSync(project.path);
  for (const dir of SKILL_DIRS) {
    const target = canonicalPath(join(path, dir));
    for (const global of [
      activeDir(),
      archiveDir(),
      globalLockFile(),
      projectsDir(),
    ]) {
      const protectedPath = canonicalPath(resolve(global));
      if (overlaps(target, protectedPath) || overlaps(protectedPath, target))
        throw new ValueError("Project skills must not overlap runtime paths");
    }
    skillFilePath(path, dir);
  }
  return {
    name: project.name,
    path,
    ...(project.deck ? { deck: project.deck } : {}),
  };
}

export function registerProject(
  name: string,
  path: string,
  deck?: string
): Project {
  const project = validateProject({ name, path, deck });
  if (deck) loadDeck(deck, new Set(), true);
  const file = registryPath(name);
  if (present(file))
    throw new AlreadyExistsError(`Project already exists: ${name}`);
  if (listProjects().some((p) => p.path === project.path))
    throw new AlreadyExistsError("Project path already registered");
  writeSkillJson(file, project);
  return project;
}

function loadProject(name: string): Project {
  const file = registryPath(name);
  if (!present(file)) throw new ValueError(`Unknown project: ${name}`);
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new ValueError("Invalid project registry");
  }
  if (!value || typeof value !== "object")
    throw new ValueError("Invalid project registry");
  const p = value as Project;
  if (
    p.name !== name ||
    typeof p.path !== "string" ||
    (p.deck !== undefined && typeof p.deck !== "string")
  )
    throw new ValueError("Invalid project registry");
  return validateProject(p, true);
}

export function listProjects(): Project[] {
  if (!existsSync(projectsDir())) return [];
  return readdirSync(projectsDir())
    .filter((n) => n.endsWith(".json"))
    .sort()
    .map((n) => loadProject(n.slice(0, -5)));
}

export function unregisterProject(name: string): void {
  validateName(name);
  if (!present(registryPath(name)))
    throw new ValueError(`Unknown project: ${name}`);
  rmSync(registryPath(name));
}

function manifestPath(project: Project): string {
  return skillFilePath(project.path, ".agents/skill-loom.json");
}

// fallow-ignore-next-line complexity
function loadManifest(project: Project): Manifest {
  const path = manifestPath(project);
  if (!present(path)) return { version: 1, skills: {} };
  let value: Manifest;
  try {
    value = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new ValueError("Invalid project manifest");
  }
  if (
    !value ||
    value.version !== 1 ||
    !value.skills ||
    typeof value.skills !== "object" ||
    Array.isArray(value.skills)
  )
    throw new ValueError("Invalid project manifest");
  for (const [name, entry] of Object.entries(value.skills)) {
    assertSkillName(name);
    if (
      !entry ||
      !["custom", "vendor", "external"].includes(entry.source) ||
      !/^[a-f0-9]{64}$/.test(entry.hash) ||
      (entry.sourceVersion !== undefined &&
        entry.sourceVersion !== null &&
        typeof entry.sourceVersion !== "string")
    )
      throw new ValueError("Invalid project manifest entry");
  }
  return value;
}

function location(project: Project, dir: string, name: string): string {
  assertSkillName(name);
  return join(skillFilePath(project.path, dir), name);
}

function isSkillSource(path: string | undefined): path is string {
  return Boolean(
    path &&
    existsSync(path) &&
    statSync(path).isDirectory() &&
    existsSync(join(path, "SKILL.md")) &&
    lstatSync(join(path, "SKILL.md")).isFile()
  );
}

// fallow-ignore-next-line complexity
function sourceFor(
  lock: Lock,
  name: string
): { path: string; kind: ProjectSource } | undefined {
  assertSkillName(name);
  let path: string | undefined;
  let kind: ProjectSource;
  if (Object.hasOwn(lock.vendor ?? {}, name)) {
    kind = "vendor";
    path = resolveCatalogPath(`vendor/${name}`);
  } else if (Object.hasOwn(lock.custom?.skills ?? {}, name)) {
    kind = "custom";
    path = customSkillRepoDir(lock, name) ?? undefined;
  } else if (Object.hasOwn(lock.external ?? {}, name)) {
    kind = "external";
    const local = lock.external?.[name]?.localRepoPath;
    if (local) path = resolveCatalogPath(local);
    if (!isSkillSource(path)) path = join(activeDir(), name);
  } else return undefined;
  if (!isSkillSource(path)) return undefined;
  return { path: realpathSync(path), kind };
}

// プロジェクト外のリンクは表示だけに留め、内容を読まない。
function readableRoot(project: Project, path: string): string | undefined {
  if (!existsSync(path)) return undefined;
  const real = realpathSync(path);
  if (!overlaps(project.path, real) || !statSync(real).isDirectory())
    return undefined;
  return real;
}

function correctLink(project: Project, name: string): boolean {
  const link = location(project, ".claude/skills", name);
  return (
    present(link) &&
    lstatSync(link).isSymbolicLink() &&
    readlinkSync(link) === `../../.agents/skills/${name}`
  );
}

function gitOutput(path: string, args: string[]): string | null {
  const result = Bun.spawnSync(["git", "-C", path, ...args], {
    stdout: "pipe",
    stderr: "pipe",
  });
  return result.exitCode === 0 ? result.stdout.toString().trim() : null;
}

function sourceVersion(lock: Lock, name: string): string | null {
  const source = sourceFor(lock, name);
  if (!source) return null;
  if (overlaps(canonicalPath(catalogRoot()), source.path)) {
    const commit = gitOutput(catalogRoot(), ["rev-parse", "HEAD"]);
    if (commit)
      return (
        commit +
        (gitOutput(catalogRoot(), [
          "status",
          "--porcelain",
          "--",
          relative(catalogRoot(), source.path),
        ])
          ? "+dirty"
          : "")
      );
  }
  const entry = loadGlobalLock()[name];
  return entry?.skillFolderHash ?? entry?.ref ?? null;
}

type ProjectSkillFacts = {
  unsafe: boolean;
  drifted: boolean;
  managed: boolean;
  desired: boolean;
  hasLocations: boolean;
  root: string | undefined;
  sourcePath: string | undefined;
};

function projectSkillState(facts: ProjectSkillFacts): ProjectSkill["state"] {
  if (facts.unsafe) return "conflict";
  if (facts.drifted) return "drifted";
  if (facts.managed) return facts.root ? "managed" : "missing";
  if (facts.hasLocations) return facts.desired ? "conflict" : "unmanaged";
  return facts.sourcePath ? "missing" : "unavailable";
}

function projectSyncConflict(
  facts: ProjectSkillFacts,
  force: boolean
): string | undefined {
  if (facts.unsafe) return "unsafe project skill";
  if (facts.drifted && !force) return "drifted";
  if (!facts.managed && facts.hasLocations) return "unmanaged conflict";
}

function planProjectSkill(
  facts: ProjectSkillFacts,
  force: boolean,
  installedHash: string | undefined
): Omit<ProjectChange, "name"> {
  const conflict = projectSyncConflict(facts, force);
  if (conflict) return { action: "skip", reason: conflict };
  if (!facts.desired) return { action: "remove" };
  if (!facts.sourcePath) return { action: "skip", reason: "unavailable" };
  if (!facts.managed || !facts.root) return { action: "add" };
  if (facts.drifted || skillTreeHash(facts.sourcePath) !== installedHash)
    return { action: "update" };
  return { action: "skip", reason: "unchanged" };
}

// fallow-ignore-next-line complexity
export function projectStatus(
  name: string,
  lock: Lock,
  force = false
): ProjectStatus {
  const project = loadProject(name);
  if (!existsSync(project.path) || !statSync(project.path).isDirectory())
    return { project, state: "missing", dirty: null, skills: [], plan: [] };
  const manifest = loadManifest(project);
  let deckError: string | undefined;
  let deckSkills: string[] = [];
  try {
    if (project.deck) deckSkills = loadDeck(project.deck, new Set(), true)[1];
  } catch (error) {
    if (!(error instanceof UnknownDeckError)) throw error;
    deckError = error.message;
  }
  const desired = new Set(deckSkills);
  const names = new Set([...desired, ...Object.keys(manifest.skills)]);
  for (const dir of SKILL_DIRS) {
    const root = skillFilePath(project.path, dir);
    if (existsSync(root))
      for (const entry of readdirSync(root, { withFileTypes: true })) {
        if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
        assertSkillName(entry.name);
        names.add(entry.name);
      }
  }
  const inventory = trackedSkills(lock);
  const plan: ProjectChange[] = [];
  // fallow-ignore-next-line complexity
  const skills = [...names].sort().map<ProjectSkill>((skill) => {
    const paths = SKILL_DIRS.map((dir) => location(project, dir, skill));
    const locations = paths
      .filter(present)
      .map((p) => relative(project.path, p));
    const managed = Object.hasOwn(manifest.skills, skill);
    const primary = paths[0]!;
    const root = paths.map((p) => readableRoot(project, p)).find(Boolean);
    let hash = "missing";
    const restorable =
      managed && !present(primary) && correctLink(project, skill);
    let unsafe = locations.length > 0 && !root && !restorable;
    try {
      if (root) hash = skillTreeHash(root);
    } catch (error) {
      if (!(error instanceof ValueError)) throw error;
      unsafe = true;
    }
    const drifted =
      managed &&
      !restorable &&
      locations.length > 0 &&
      (unsafe ||
        !present(primary) ||
        lstatSync(primary).isSymbolicLink() ||
        hash !== manifest.skills[skill]!.hash ||
        !correctLink(project, skill));
    const source = sourceFor(lock, skill);
    let importable = !inventory.has(skill) && !unsafe && Boolean(root);
    let importError: string | undefined;
    if (importable) {
      try {
        importable = paths.filter(present).every((path) => {
          const candidate = readableRoot(project, path);
          return Boolean(
            candidate &&
            existsSync(join(candidate, "SKILL.md")) &&
            (candidate === root || skillTreeHash(candidate) === hash)
          );
        });
      } catch (error) {
        importable = false;
        importError = error instanceof Error ? error.message : String(error);
      }
    }
    const facts: ProjectSkillFacts = {
      unsafe,
      drifted,
      managed,
      desired: desired.has(skill),
      hasLocations: locations.length > 0,
      root,
      sourcePath: source?.path,
    };
    if (project.deck && (managed || facts.desired))
      plan.push({
        name: skill,
        ...planProjectSkill(facts, force, manifest.skills[skill]?.hash),
      });
    return {
      name: skill,
      displayName:
        root && !unsafe
          ? frontmatterName(join(root, "SKILL.md")) || skill
          : skill,
      description:
        root && !unsafe ? frontmatterDescription(join(root, "SKILL.md")) : "",
      state: projectSkillState(facts),
      managed,
      globalActive: existsSync(join(activeDir(), skill)),
      inventory: inventory.has(skill),
      available: Boolean(source),
      importable,
      ...(importError ? { importError } : {}),
      locations,
      sourceVersion: manifest.skills[skill]?.sourceVersion ?? null,
    };
  });
  const dirty = gitOutput(project.path, [
    "status",
    "--porcelain",
    "--untracked-files=all",
    "--",
    ...SKILL_DIRS,
    ".agents/skill-loom.json",
  ]);
  return {
    project,
    state: "ready",
    dirty: dirty === null ? null : Boolean(dirty),
    skills,
    plan: deckError ? [] : plan,
    ...(deckError ? { deckError } : {}),
  };
}

// fallow-ignore-next-line complexity
export function previewProjectSkill(
  name: string,
  skill: string,
  lock: Lock
): ProjectPreview {
  assertSkillName(skill);
  const status = projectStatus(name, lock);
  if (status.state === "missing")
    throw new ValueError("Project directory is missing");
  const source = sourceFor(lock, skill);
  if (!source) throw new ValueError(`Unavailable skill: ${skill}`);
  const sourceHash = skillTreeHash(source.path);
  const revision = createHash("sha256").update(sourceHash);
  const diffs: string[] = [];
  for (const dir of SKILL_DIRS) {
    const path = location(status.project, dir, skill);
    const root = readableRoot(status.project, path);
    if (!present(path)) {
      revision.update(`${dir}:missing`);
    } else if (
      !root &&
      dir === ".claude/skills" &&
      correctLink(status.project, skill) &&
      !present(location(status.project, ".agents/skills", skill))
    ) {
      revision.update(dir).update(readlinkSync(path)).update("missing");
      diffs.push(
        `Recreate link: ${dir}/${skill} -> ../../.agents/skills/${skill}`
      );
      continue;
    } else {
      if (!root) throw new ValueError("Unsafe project skill");
      revision.update(dir).update(skillTreeHash(root));
      if (lstatSync(path).isSymbolicLink()) revision.update(readlinkSync(path));
    }
    const before = new Map(
      (root ? listSkillFiles(root) : []).map((f) => [f.path, f])
    );
    const after = new Map(listSkillFiles(source.path).map((f) => [f.path, f]));
    for (const file of [
      ...new Set([...before.keys(), ...after.keys()]),
    ].sort()) {
      const left =
        root && before.has(file)
          ? readFileSync(skillFilePath(root, file))
          : Buffer.alloc(0);
      const right = after.has(file)
        ? readFileSync(skillFilePath(source.path, file))
        : Buffer.alloc(0);
      const modeChanged =
        root &&
        before.has(file) &&
        after.has(file) &&
        (lstatSync(skillFilePath(root, file)).mode & 0o111) !==
          (lstatSync(skillFilePath(source.path, file)).mode & 0o111);
      if (
        left.equals(right) &&
        before.has(file) === after.has(file) &&
        !modeChanged
      )
        continue;
      diffs.push(
        before.get(file)?.binary || after.get(file)?.binary
          ? `Binary file changed: ${dir}/${skill}/${file}`
          : unifiedDiff(
              splitLines(left.toString()),
              splitLines(right.toString()),
              `${dir}/${skill}/${file}`,
              `Inventory/${skill}/${file}`
            ) || `File metadata changed: ${file}`
      );
      if (modeChanged) diffs.push(`Executable mode changed: ${file}`);
    }
  }
  const row = status.skills.find((s) => s.name === skill);
  return {
    skill,
    diff:
      diffs.join("\n\n") ||
      "No content differences. Placement and manifest will be normalized.",
    revision: revision.digest("hex"),
    requiresConfirmation: Boolean(
      row?.locations.length && (!row.managed || row.state === "drifted")
    ),
  };
}

function deleteSkill(project: Project, name: string): void {
  for (const dir of [...SKILL_DIRS].reverse()) {
    const path = location(project, dir, name);
    if (present(path)) rmSync(path, { recursive: true, force: true });
  }
}

function putSkill(
  project: Project,
  name: string,
  lock: Lock,
  manifest: Manifest
): void {
  const source = sourceFor(lock, name);
  if (!source) throw new ValueError(`Unavailable skill: ${name}`);
  const target = location(project, ".agents/skills", name);
  if (overlaps(target, source.path) || overlaps(source.path, target))
    throw new ValueError("Project and source skill paths overlap");
  const stage = skillFilePath(
    project.path,
    `.agents/.skill-loom-${randomUUID()}`
  );
  try {
    copySkillTree(source.path, stage);
    const hash = skillTreeHash(stage);
    mkdirSync(dirname(target), { recursive: true });
    const link = location(project, ".claude/skills", name);
    mkdirSync(dirname(link), { recursive: true });
    deleteSkill(project, name);
    renameSync(stage, target);
    symlinkSync(`../../.agents/skills/${name}`, link);
    manifest.skills[name] = {
      source: source.kind,
      sourceVersion: sourceVersion(lock, name),
      hash,
    };
  } finally {
    if (present(stage)) rmSync(stage, { recursive: true, force: true });
  }
}

function assertRemovalsApproved(
  plan: ProjectStatus["plan"],
  approved: string[]
): void {
  const unapproved = plan
    .filter(
      ({ action, name }) => action === "remove" && !approved.includes(name)
    )
    .map(({ name }) => name);
  if (unapproved.length)
    throw new UnapprovedRemovalError(
      `Confirm the skills to remove: ${unapproved.join(", ")}`
    );
}

export function syncProject(
  name: string,
  lock: Lock,
  options: {
    force?: boolean;
    dryRun?: boolean;
    revision?: string;
    approvedRemovals?: string[];
  } = {}
): ProjectStatus {
  const status = projectStatus(name, lock, options.force);
  if (status.state === "missing")
    throw new ValueError("Project directory is missing");
  if (!status.project.deck) throw new ValueError("Project has no deck");
  if (status.deckError) throw new ValueError(status.deckError);
  const drifted = status.plan.filter(
    (c) =>
      c.action !== "skip" &&
      status.skills.find((s) => s.name === c.name)?.state === "drifted"
  );
  if (drifted.length) {
    const previews = drifted.map((c) =>
      c.action === "remove"
        ? {
            revision: SKILL_DIRS.map((dir) => {
              const path = location(status.project, dir, c.name);
              if (!present(path)) return [dir, "missing"];
              const stat = lstatSync(path);
              if (stat.isSymbolicLink())
                return [dir, "link", readlinkSync(path)];
              if (stat.isFile()) {
                if (stat.size > 50 * SKILL_TEXT_LIMIT)
                  throw new ValueError(
                    "Project skill file exceeds the 50 MiB limit"
                  );
                return [
                  dir,
                  "file",
                  createHash("sha256")
                    .update(String(stat.mode & 0o111))
                    .update("\0")
                    .update(readFileSync(path))
                    .digest("hex"),
                ];
              }
              if (!stat.isDirectory())
                throw new ValueError("Unsupported project skill entry");
              return [dir, "directory", skillTreeHash(path)];
            }),
            diff: [
              `Remove drifted project skill: ${c.name}`,
              ...SKILL_DIRS.flatMap((dir) => {
                const path = location(status.project, dir, c.name);
                return present(path) && lstatSync(path).isFile()
                  ? [`Remove file: ${dir}/${c.name}`]
                  : [];
              }),
            ].join("\n"),
          }
        : previewProjectSkill(name, c.name, lock)
    );
    status.review = {
      revision: createHash("sha256")
        .update(JSON.stringify([status.plan, previews]))
        .digest("hex"),
      diff: previews.map((p) => p.diff).join("\n\n"),
    };
    if (!options.dryRun && options.revision !== status.review.revision)
      throw new ValueError(
        "Preview force sync and confirm its current revision"
      );
  }
  if (options.dryRun) return status;
  if (options.approvedRemovals)
    assertRemovalsApproved(status.plan, options.approvedRemovals);
  const manifest = loadManifest(status.project);
  for (const change of status.plan) {
    if (change.action === "skip") continue;
    if (change.action === "remove") {
      deleteSkill(status.project, change.name);
      delete manifest.skills[change.name];
    } else putSkill(status.project, change.name, lock, manifest);
    writeSkillJson(manifestPath(status.project), manifest);
  }
  return { ...projectStatus(name, lock), plan: status.plan };
}

// fallow-ignore-next-line complexity
export function projectSkillAction(
  name: string,
  skill: string,
  action: "install" | "update" | "remove",
  lock: Lock,
  force = false,
  revision?: string
): ProjectStatus {
  assertSkillName(skill);
  const status = projectStatus(name, lock);
  if (status.state === "missing")
    throw new ValueError("Project directory is missing");
  const row = status.skills.find((r) => r.name === skill);
  const manifest = loadManifest(status.project);
  if (action === "remove") {
    if (!row || !row.locations.length)
      throw new ValueError(`Missing project skill: ${skill}`);
    deleteSkill(status.project, skill);
    delete manifest.skills[skill];
  } else {
    if (
      action === "install" &&
      row?.locations.length &&
      row.state !== "missing"
    )
      throw new AlreadyExistsError(
        `Project skill already exists: ${skill}; use update`
      );
    if (action === "update" && !row?.locations.length)
      throw new ValueError(`Missing project skill: ${skill}; use install`);
    if (row?.state === "conflict" && row.managed)
      throw new ValueError("Unsafe project skill");
    if (row?.state === "drifted" && !force)
      throw new ValueError("Project skill drifted; use force");
    if (action === "update") {
      const preview = previewProjectSkill(name, skill, lock);
      if (
        preview.requiresConfirmation &&
        (!force || revision !== preview.revision)
      )
        throw new ValueError(
          "Review the diff and confirm with its current revision"
        );
    }
    putSkill(status.project, skill, lock, manifest);
  }
  writeSkillJson(manifestPath(status.project), manifest);
  return projectStatus(name, lock);
}

export function importProjectSkill(
  name: string,
  skill: string,
  lock: Lock,
  category = "imported"
) {
  assertSkillName(skill);
  const status = projectStatus(name, lock);
  if (status.state === "missing")
    throw new ValueError("Project directory is missing");
  const row = status.skills.find((s) => s.name === skill);
  if (!row?.locations.length)
    throw new ValueError(`Missing project skill: ${skill}`);
  if (row.inventory)
    throw new AlreadyExistsError(`Skill already exists in Inventory: ${skill}`);
  const roots = row.locations.map((path) =>
    readableRoot(status.project, join(status.project.path, path))
  );
  if (roots.some((root) => !root)) throw new ValueError("Unsafe project skill");
  const source = roots[0]!;
  const hash = skillTreeHash(source);
  if (roots.some((root) => skillTreeHash(root!) !== hash))
    throw new ValueError(
      "Project skill copies differ; reconcile them before import"
    );
  const draft = importDraftSkill(skill, source, lock, category);
  const message = commitRepoChanges(
    `feat: import project skill ${skill} as draft`,
    [resolveCatalogPath(draft.repoPath)]
  );
  return { ...projectStatus(name, lock), importedDraft: draft, message };
}
