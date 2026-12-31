import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { extname, isAbsolute, join, relative, sep } from "node:path";
import type {
  DeckKind,
  DeckManifest,
  DeckSummary,
  SkillManifestEntry,
  SkillManifestFile,
} from "../../shared/remote-types";
import { canonicalPath } from "./catalogPaths";
import { catalogRoot, decksDir } from "./config";
import { hasProjectDeck, listProjectDecks, loadDeck, type Deck } from "./decks";
import { NotFoundError, ValueError } from "./errors";
import {
  frontmatterDescription,
  loadLock,
  sortNames,
  type Lock,
} from "./inventory";
import { skillSourceDir } from "./plugin";
import {
  assertSkillName,
  listSkillFiles,
  skillFilePath,
  skillTreeHash,
} from "./skill-files";

const SEP_2640_MAX_FILES_PER_SKILL = 512;
const SEP_2640_MAX_BYTES_PER_SKILL = 16 * 1024 * 1024;
const MAX_CACHE_ENTRIES = 4096;

const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/;
const BLOCK_SCALAR_INDICATORS = new Set(["|", ">", "|-", ">-"]);

const MIME_BY_EXT: Record<string, string> = {
  ".md": "text/markdown",
  ".mdx": "text/markdown",
  ".txt": "text/plain",
  ".json": "application/json",
  ".yaml": "application/yaml",
  ".yml": "application/yaml",
  ".toml": "application/toml",
  ".ts": "text/typescript",
  ".tsx": "text/typescript",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".py": "text/x-python",
  ".sh": "text/x-shellscript",
  ".html": "text/html",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".pdf": "application/pdf",
};

export type ManifestOptions = {
  allowlist?: ReadonlySet<string>;
  includeCore?: boolean;
  maxFilesPerSkill?: number;
  maxBytesPerSkill?: number;
};

export type BlobResolution = {
  sha256: string;
  size: number;
  mimeType: string;
  data: Uint8Array;
};

type FileDigestCacheEntry = {
  mtimeNs: bigint;
  ctimeNs: bigint;
  size: bigint;
  ino: bigint;
  mode: bigint;
  sha256: string;
};

type BlobHint = {
  skillName: string;
  relPath: string;
  mimeType: string;
};

const fileDigestCache = new Map<string, FileDigestCacheEntry>();
const blobHintCache = new Map<string, BlobHint>();

function setBoundedCache<K, V>(cache: Map<K, V>, key: K, value: V): void {
  if (cache.size >= MAX_CACHE_ENTRIES && !cache.has(key)) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
  cache.set(key, value);
}

function sha256Hex(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

function readCachedFileDigest(fullPath: string): {
  size: number;
  mode: number;
  sha256: string;
} {
  const stat = lstatSync(fullPath, { bigint: true });
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new ValueError(`Unsupported skill file: ${fullPath}`);
  }
  const cached = fileDigestCache.get(fullPath);
  if (
    cached &&
    cached.mtimeNs === stat.mtimeNs &&
    cached.ctimeNs === stat.ctimeNs &&
    cached.size === stat.size &&
    cached.ino === stat.ino &&
    cached.mode === stat.mode
  ) {
    return {
      size: Number(stat.size),
      mode: Number(stat.mode) & 0o777,
      sha256: cached.sha256,
    };
  }
  const data = readFileSync(fullPath);
  const sha256 = sha256Hex(data);
  setBoundedCache(fileDigestCache, fullPath, {
    mtimeNs: stat.mtimeNs,
    ctimeNs: stat.ctimeNs,
    size: stat.size,
    ino: stat.ino,
    mode: stat.mode,
    sha256,
  });
  return {
    size: data.byteLength,
    mode: Number(stat.mode) & 0o777,
    sha256,
  };
}

function mimeTypeForPath(filePath: string, binary: boolean): string {
  const mapped = MIME_BY_EXT[extname(filePath).toLowerCase()];
  if (mapped) return mapped;
  return binary ? "application/octet-stream" : "text/plain";
}

function listSharedDecks(): string[] {
  const root = decksDir();
  if (!existsSync(root)) return [];
  const found: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.endsWith(".json")) {
        found.push(
          relative(root, full)
            .split("\\")
            .join("/")
            .replace(/\.json$/, "")
        );
      }
    }
  };
  walk(root);
  return found.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function resolveDeckChecked(
  name: string,
  allowlist?: ReadonlySet<string>
): { deck: Deck; skills: string[]; kind: DeckKind } {
  if (allowlist && !allowlist.has(name)) {
    throw new NotFoundError(`Deck is not exposed: ${name}`);
  }
  const isProject = hasProjectDeck(name);
  const [deck, skills] = loadDeck(name, new Set(), isProject);
  return { deck, skills, kind: isProject ? "project" : "shared" };
}

function unquoteYamlScalar(rawVal: string): string {
  const isDoubleQuoted = rawVal.startsWith('"') && rawVal.endsWith('"');
  const isSingleQuoted = rawVal.startsWith("'") && rawVal.endsWith("'");
  return isDoubleQuoted || isSingleQuoted ? rawVal.slice(1, -1) : rawVal;
}

function consumeBlockScalar(
  lines: readonly string[],
  startIndex: number
): { value: string; nextIndex: number } {
  const blockLines: string[] = [];
  let i = startIndex;
  while (i < lines.length) {
    const line = lines[i] ?? "";
    if (line.trim() === "---") break;
    if (line !== "" && !/^\s+/.test(line)) break;
    blockLines.push(line.replace(/^\s{2}/, ""));
    i += 1;
  }
  return { value: blockLines.join("\n").trim(), nextIndex: i };
}

function parseFrontmatterLine(
  lines: readonly string[],
  index: number,
  result: Record<string, unknown>
): number {
  const match = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(lines[index] ?? "");
  if (!match) return index + 1;
  const key = match[1] as string;
  const rawVal = (match[2] ?? "").trim();
  if (BLOCK_SCALAR_INDICATORS.has(rawVal)) {
    const block = consumeBlockScalar(lines, index + 1);
    result[key] = block.value;
    return block.nextIndex;
  }
  const unquoted = unquoteYamlScalar(rawVal);
  if (unquoted !== "") result[key] = unquoted;
  return index + 1;
}

function parseSkillFrontmatter(
  skillMdContent: string,
  fallbackName: string,
  fallbackDescription: string
): Record<string, unknown> {
  const result: Record<string, unknown> = {
    name: fallbackName,
    description: fallbackDescription,
  };
  const lines = skillMdContent.split(/\r?\n/);
  if (lines[0]?.trim() !== "---") return result;

  let i = 1;
  while (i < lines.length && lines[i]?.trim() !== "---") {
    i = parseFrontmatterLine(lines, i, result);
  }

  result.name = result.name || fallbackName;
  result.description = result.description || fallbackDescription;
  return result;
}

function isPathWithin(root: string, target: string): boolean {
  const rel = relative(root, target);
  return (
    rel === "" ||
    (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel))
  );
}

function resolvePublicSkillDir(lock: Lock, name: string): string | undefined {
  const dir = skillSourceDir(lock, name);
  if (!dir || !existsSync(dir)) return undefined;
  const draftsRoot = canonicalPath(join(catalogRoot(), "drafts"));
  if (isPathWithin(draftsRoot, canonicalPath(dir))) {
    throw new ValueError(`Refusing to expose skill under drafts/: ${name}`);
  }
  return dir;
}

function buildSkillEntry(
  lock: Lock,
  name: string,
  maxFiles: number,
  maxBytes: number
): SkillManifestEntry {
  assertSkillName(name);
  const dir = resolvePublicSkillDir(lock, name);
  if (!dir) {
    throw new NotFoundError(`Skill source directory not found: ${name}`);
  }

  const rawFiles = listSkillFiles(dir);
  const files: SkillManifestFile[] = [];
  let totalBytes = 0;

  for (const raw of rawFiles) {
    const fullPath = skillFilePath(dir, raw.path);
    const { size, mode, sha256 } = readCachedFileDigest(fullPath);
    totalBytes += size;
    if (files.length + 1 > maxFiles) {
      throw new ValueError(
        `Skill ${name} exceeds ${maxFiles} file limit (${files.length + 1})`
      );
    }
    if (totalBytes > maxBytes) {
      throw new ValueError(
        `Skill ${name} exceeds ${maxBytes} byte limit (${totalBytes})`
      );
    }
    const mimeType = mimeTypeForPath(raw.path, raw.binary);
    files.push({
      path: raw.path,
      size,
      sha256,
      mode,
      binary: raw.binary,
      mimeType,
    });
  }

  for (const file of files) {
    setBoundedCache(blobHintCache, file.sha256, {
      skillName: name,
      relPath: file.path,
      mimeType: file.mimeType,
    });
  }

  const skillMdPath = join(dir, "SKILL.md");
  const skillMdContent = existsSync(skillMdPath)
    ? readFileSync(skillMdPath, "utf-8")
    : "";
  const description = frontmatterDescription(skillMdPath);
  const frontmatter = parseSkillFrontmatter(skillMdContent, name, description);

  return {
    name,
    description:
      typeof frontmatter.description === "string"
        ? frontmatter.description
        : description,
    treeHash: skillTreeHash(dir),
    totalBytes,
    fileCount: files.length,
    frontmatter,
    files,
  };
}

export function listAvailableDecks(
  allowlist?: ReadonlySet<string>
): DeckSummary[] {
  const projectNames = new Set(listProjectDecks());
  const sharedNames = listSharedDecks();
  const ordered: { name: string; kind: DeckKind }[] = [];
  const seen = new Set<string>();

  for (const name of [...projectNames].sort()) {
    if (allowlist && !allowlist.has(name)) continue;
    seen.add(name);
    ordered.push({ name, kind: "project" });
  }
  for (const name of sharedNames) {
    if (seen.has(name)) continue;
    if (allowlist && !allowlist.has(name)) continue;
    seen.add(name);
    ordered.push({ name, kind: "shared" });
  }

  ordered.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  const summaries: DeckSummary[] = [];
  for (const item of ordered) {
    try {
      const [deck, skills] = loadDeck(
        item.name,
        new Set(),
        item.kind === "project"
      );
      summaries.push({
        name: item.name,
        kind: item.kind,
        description: deck.description ?? "",
        skillCount: skills.length,
      });
    } catch {
      // Skip malformed deck files so one broken deck cannot hide healthy ones.
    }
  }
  return summaries;
}

export function buildDeckManifest(
  deckName: string,
  options: ManifestOptions = {}
): DeckManifest {
  const lock = loadLock();
  const {
    deck,
    skills: rawSkills,
    kind,
  } = resolveDeckChecked(deckName, options.allowlist);
  const nameSet = new Set(rawSkills);

  if (options.includeCore) {
    try {
      const [, coreSkills] = loadDeck("core", new Set(), false);
      for (const s of coreSkills) nameSet.add(s);
    } catch {
      // Catalogs without a shared core deck still resolve their explicit deck skills.
    }
  }

  const maxFiles = options.maxFilesPerSkill ?? SEP_2640_MAX_FILES_PER_SKILL;
  const maxBytes = options.maxBytesPerSkill ?? SEP_2640_MAX_BYTES_PER_SKILL;

  const entries: SkillManifestEntry[] = [];
  for (const skillName of sortNames(nameSet)) {
    entries.push(buildSkillEntry(lock, skillName, maxFiles, maxBytes));
  }

  const revisionHash = createHash("sha256");
  revisionHash.update(`deck:${deckName}\0`);
  for (const entry of entries) {
    revisionHash.update(`${entry.name}:${entry.treeHash}\0`);
  }

  return {
    schemaVersion: 1,
    deck: deckName,
    deckKind: kind,
    description: deck.description ?? "",
    revision: revisionHash.digest("hex"),
    generatedAt: new Date().toISOString(),
    skills: entries,
  };
}

export function listExposedSkills(
  options: {
    allowlist?: ReadonlySet<string>;
    deck?: string;
    query?: string;
    includeCore?: boolean;
  } = {}
): { deck: string; entry: SkillManifestEntry }[] {
  const deckNames = options.deck
    ? [options.deck]
    : listAvailableDecks(options.allowlist).map((d) => d.name);

  const byName = new Map<string, { deck: string; entry: SkillManifestEntry }>();
  for (const deckName of deckNames) {
    const manifest = buildDeckManifest(deckName, {
      allowlist: options.allowlist,
      includeCore: options.includeCore,
    });
    for (const entry of manifest.skills) {
      if (!byName.has(entry.name)) {
        byName.set(entry.name, { deck: deckName, entry });
      }
    }
  }

  const q = options.query?.trim().toLowerCase() ?? "";
  const results = [...byName.values()].filter(({ entry }) => {
    if (!q) return true;
    return (
      entry.name.toLowerCase().includes(q) ||
      entry.description.toLowerCase().includes(q)
    );
  });

  results.sort((a, b) =>
    a.entry.name < b.entry.name ? -1 : a.entry.name > b.entry.name ? 1 : 0
  );
  return results;
}

function collectExposedSkillNames(options: {
  allowlist?: ReadonlySet<string>;
  includeCore?: boolean;
}): Set<string> {
  const decks = listAvailableDecks(options.allowlist);
  const names = new Set<string>();
  for (const deck of decks) {
    try {
      const [, skills] = loadDeck(
        deck.name,
        new Set(),
        deck.kind === "project"
      );
      for (const name of skills) names.add(name);
    } catch {
      continue;
    }
  }
  if (options.includeCore && decks.length > 0) {
    try {
      const [, coreSkills] = loadDeck("core", new Set(), false);
      for (const name of coreSkills) names.add(name);
    } catch {
      // Optional core deck may be absent.
    }
  }
  return names;
}

function readVerifiedBlobAt(
  dir: string,
  relPath: string,
  mimeType: string,
  expectedSha256: string
): BlobResolution | undefined {
  const fullPath = skillFilePath(dir, relPath);
  if (!existsSync(fullPath)) return undefined;
  const stat = lstatSync(fullPath);
  if (stat.isSymbolicLink() || !stat.isFile()) return undefined;
  const data = new Uint8Array(readFileSync(fullPath));
  if (sha256Hex(data) !== expectedSha256) return undefined;
  return {
    sha256: expectedSha256,
    size: data.byteLength,
    mimeType,
    data,
  };
}

function tryResolveBlobFromHint(
  sha256: string,
  lock: Lock,
  allowedSkills: ReadonlySet<string>
): BlobResolution | undefined {
  const hint = blobHintCache.get(sha256);
  if (!hint || !allowedSkills.has(hint.skillName)) return undefined;
  let dir: string | undefined;
  try {
    dir = resolvePublicSkillDir(lock, hint.skillName);
  } catch {
    blobHintCache.delete(sha256);
    return undefined;
  }
  if (!dir) {
    blobHintCache.delete(sha256);
    return undefined;
  }
  const resolved = readVerifiedBlobAt(dir, hint.relPath, hint.mimeType, sha256);
  if (!resolved) blobHintCache.delete(sha256);
  return resolved;
}

function findBlobInSkill(
  lock: Lock,
  skillName: string,
  sha256: string
): BlobResolution | undefined {
  try {
    const entry = buildSkillEntry(
      lock,
      skillName,
      SEP_2640_MAX_FILES_PER_SKILL,
      SEP_2640_MAX_BYTES_PER_SKILL
    );
    const file = entry.files.find((f) => f.sha256 === sha256);
    if (!file) return undefined;
    const dir = resolvePublicSkillDir(lock, skillName);
    if (!dir) return undefined;
    return readVerifiedBlobAt(dir, file.path, file.mimeType, sha256);
  } catch {
    return undefined;
  }
}

function resolveExposedSkillDir(
  skillName: string,
  options: {
    allowlist?: ReadonlySet<string>;
    deck?: string;
    includeCore?: boolean;
  }
): { deck: string; entry: SkillManifestEntry; dir: string } {
  assertSkillName(skillName);
  const found = listExposedSkills({
    allowlist: options.allowlist,
    deck: options.deck,
    includeCore: options.includeCore,
  }).find((item) => item.entry.name === skillName);

  if (!found) {
    throw new NotFoundError(`Skill not found in exposed decks: ${skillName}`);
  }
  const lock = loadLock();
  const dir = resolvePublicSkillDir(lock, skillName);
  if (!dir) throw new NotFoundError(`Skill directory not found: ${skillName}`);
  return { deck: found.deck, entry: found.entry, dir };
}

export function readExposedSkill(
  skillName: string,
  options: {
    allowlist?: ReadonlySet<string>;
    deck?: string;
    includeCore?: boolean;
  } = {}
): { deck: string; entry: SkillManifestEntry; content: string } {
  const { deck, entry, dir } = resolveExposedSkillDir(skillName, options);
  const fullPath = skillFilePath(dir, "SKILL.md");
  if (!existsSync(fullPath)) {
    throw new NotFoundError(`SKILL.md not found for skill: ${skillName}`);
  }
  return {
    deck,
    entry,
    content: readFileSync(fullPath, "utf-8"),
  };
}

export function readExposedSkillFile(
  skillName: string,
  filePath: string,
  options: {
    allowlist?: ReadonlySet<string>;
    deck?: string;
    includeCore?: boolean;
    maxBytes?: number;
  } = {}
): { file: SkillManifestFile; data: Uint8Array; text?: string } {
  const { entry, dir } = resolveExposedSkillDir(skillName, options);
  const fullPath = skillFilePath(dir, filePath);
  const manifestFile = entry.files.find((f) => f.path === filePath);
  if (!manifestFile || !existsSync(fullPath)) {
    throw new NotFoundError(
      `File not found in skill ${skillName}: ${filePath}`
    );
  }
  const limit = options.maxBytes ?? SEP_2640_MAX_BYTES_PER_SKILL;
  if (manifestFile.size > limit) {
    throw new ValueError(
      `File exceeds read limit (${manifestFile.size} > ${limit} bytes): ${filePath}`
    );
  }
  const data = new Uint8Array(readFileSync(fullPath));
  return {
    file: manifestFile,
    data,
    text: manifestFile.binary
      ? undefined
      : new TextDecoder("utf-8").decode(data),
  };
}

export function resolveExposedBlob(
  sha256: string,
  options: { allowlist?: ReadonlySet<string>; includeCore?: boolean } = {}
): BlobResolution {
  if (!SHA256_HEX_PATTERN.test(sha256)) {
    throw new ValueError("Invalid SHA-256 digest format");
  }
  const lock = loadLock();
  const allowedSkills = collectExposedSkillNames(options);
  const fromHint = tryResolveBlobFromHint(sha256, lock, allowedSkills);
  if (fromHint) return fromHint;

  for (const skillName of sortNames(allowedSkills)) {
    const resolved = findBlobInSkill(lock, skillName, sha256);
    if (resolved) return resolved;
  }

  throw new NotFoundError(`Blob not found: ${sha256}`);
}
