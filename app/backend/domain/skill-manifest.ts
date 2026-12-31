/**
 * Catalog と Deck から決定論的な Skill Manifest と Content-Addressed Blobs を構築する。
 *
 * Plane 1 (Tailnet Nodes API / skill-loom-connect) と
 * Plane 2 (Read-Only Remote MCP / SEP-2640 / Bundle REST) の共通ドメイン層。
 * すべてのファイル参照は `skillFilePath` と `resolveCatalogPath` を経由し、
 * symlink 追跡・ディレクトリトラバーサル・`.git` 露出・drafts 漏洩を構造的に防ぐ。
 */

import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { extname, join, relative } from "node:path";
import type {
  DeckKind,
  DeckManifest,
  DeckSummary,
  SkillManifestEntry,
  SkillManifestFile,
} from "../../shared/remote-types";
import { resolveCatalogPath } from "./catalogPaths";
import { activeDir, archiveDir, decksDir } from "./config";
import { customSkillRepoDir } from "./custom";
import { hasProjectDeck, listProjectDecks, loadDeck, type Deck } from "./decks";
import { NotFoundError, ValueError } from "./errors";
import {
  frontmatterDescription,
  loadLock,
  sortNames,
  type Lock,
} from "./inventory";
import {
  assertSkillName,
  listSkillFiles,
  skillFilePath,
  skillTreeHash,
} from "./skill-files";

/** SEP-2640 Beta 仕様の 1 スキルあたり上限に準拠したデフォルト。 */
const SEP_2640_MAX_FILES_PER_SKILL = 512;
const SEP_2640_MAX_BYTES_PER_SKILL = 16 * 1024 * 1024;
const DEFAULT_MAX_FILE_READ_BYTES = 512 * 1024;

const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/;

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
  /** 公開を許可するデッキ名の集合。指定時は allowlist 外のデッキ・スキルを拒否する。 */
  allowlist?: ReadonlySet<string>;
  /** true のとき shared-decks/core が存在すれば自動的に union する。 */
  includeCore?: boolean;
  /** 1 スキルあたりの最大ファイル数（既定: SEP-2640 の 512）。 */
  maxFilesPerSkill?: number;
  /** 1 スキルあたりの合計バイト数上限（既定: SEP-2640 の 16 MiB）。 */
  maxBytesPerSkill?: number;
};

export type BlobResolution = {
  sha256: string;
  size: number;
  mimeType: string;
  data: Uint8Array;
};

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

function skillSourceDir(lock: Lock, name: string): string | undefined {
  const customDir = customSkillRepoDir(lock, name);
  if (customDir) return customDir;
  if (lock.vendor?.[name]) {
    const dir = resolveCatalogPath(`vendor/${name}`);
    if (existsSync(dir)) return dir;
  }
  const external = lock.external?.[name];
  if (!external) return undefined;
  if (external.localRepoPath) {
    const dir = resolveCatalogPath(external.localRepoPath);
    if (existsSync(dir)) return dir;
  }
  for (const base of [activeDir(), archiveDir()]) {
    const dir = join(base, name);
    if (existsSync(dir)) return dir;
  }
  return undefined;
}

/**
 * SKILL.md 先頭の YAML frontmatter を軽量に JSON オブジェクトへパースする。
 * ネストした複雑 YAML は文字列値としてそのまま保持し、`name` / `description` を確実に拾う。
 */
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
    const line = lines[i] ?? "";
    const match = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (match) {
      const key = match[1] as string;
      const rawVal = (match[2] ?? "").trim();
      if (
        rawVal === "|" ||
        rawVal === ">" ||
        rawVal === "|-" ||
        rawVal === ">-"
      ) {
        const blockLines: string[] = [];
        i += 1;
        while (
          i < lines.length &&
          (/^\s+/.test(lines[i] ?? "") || lines[i] === "")
        ) {
          if (lines[i]?.trim() === "---") break;
          blockLines.push((lines[i] ?? "").replace(/^\s{2}/, ""));
          i += 1;
        }
        result[key] = blockLines.join("\n").trim();
        continue;
      }
      const unquoted =
        (rawVal.startsWith('"') && rawVal.endsWith('"')) ||
        (rawVal.startsWith("'") && rawVal.endsWith("'"))
          ? rawVal.slice(1, -1)
          : rawVal;
      if (unquoted !== "") result[key] = unquoted;
    }
    i += 1;
  }
  if (!result.name) result.name = fallbackName;
  if (!result.description) result.description = fallbackDescription;
  return result;
}

function sha256Hex(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

function buildSkillEntry(
  lock: Lock,
  name: string,
  maxFiles: number,
  maxBytes: number
): SkillManifestEntry | undefined {
  assertSkillName(name);
  const dir = skillSourceDir(lock, name);
  if (!dir || !existsSync(dir)) return undefined;

  const rawFiles = listSkillFiles(dir);
  const files: SkillManifestFile[] = [];
  let totalBytes = 0;

  for (const raw of rawFiles) {
    const fullPath = skillFilePath(dir, raw.path);
    const data = readFileSync(fullPath);
    const stat = lstatSync(fullPath);
    totalBytes += data.byteLength;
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
    files.push({
      path: raw.path,
      size: data.byteLength,
      sha256: sha256Hex(data),
      mode: stat.mode & 0o777,
      binary: raw.binary,
      mimeType: mimeTypeForPath(raw.path, raw.binary),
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

/** 利用可能な Deck 一覧を決定論的順序で返す。allowlist 指定時は許可分のみ。 */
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
      // 壊れたデッキ定義は一覧からスキップする
    }
  }
  return summaries;
}

/** 指定 Deck の決定論的 Manifest を構築する。 */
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
      // core デッキが無いカタログではそのまま続行
    }
  }

  const maxFiles = options.maxFilesPerSkill ?? SEP_2640_MAX_FILES_PER_SKILL;
  const maxBytes = options.maxBytesPerSkill ?? SEP_2640_MAX_BYTES_PER_SKILL;

  const entries: SkillManifestEntry[] = [];
  for (const skillName of sortNames(nameSet)) {
    const entry = buildSkillEntry(lock, skillName, maxFiles, maxBytes);
    if (entry) entries.push(entry);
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

/** 許可デッキ集合に属する全スキルを決定論的順序で列挙する（重複除去）。 */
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
  const dir = skillSourceDir(lock, skillName);
  if (!dir) throw new NotFoundError(`Skill directory not found: ${skillName}`);
  return { deck: found.deck, entry: found.entry, dir };
}

/** 指定スキルの SKILL.md 本文とメタデータを返す（allowlist 境界付き）。 */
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

/** 指定スキルの同梱ファイルを安全に読み取る（Path Traversal・symlink・サイズ上限検証付き）。 */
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
  const limit = options.maxBytes ?? DEFAULT_MAX_FILE_READ_BYTES;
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

/** 公開許可されたデッキ内ファイルから SHA-256 一致の Blob を解決する。 */
export function resolveExposedBlob(
  sha256: string,
  options: { allowlist?: ReadonlySet<string>; includeCore?: boolean } = {}
): BlobResolution {
  if (!SHA256_HEX_PATTERN.test(sha256)) {
    throw new ValueError("Invalid SHA-256 digest format");
  }
  const lock = loadLock();
  const exposed = listExposedSkills({
    allowlist: options.allowlist,
    includeCore: options.includeCore,
  });

  for (const { entry } of exposed) {
    const matched = entry.files.find((f) => f.sha256 === sha256);
    if (!matched) continue;
    const dir = skillSourceDir(lock, entry.name);
    if (!dir) continue;
    const fullPath = skillFilePath(dir, matched.path);
    const data = new Uint8Array(readFileSync(fullPath));
    if (sha256Hex(data) !== sha256) continue;
    return {
      sha256,
      size: data.byteLength,
      mimeType: matched.mimeType,
      data,
    };
  }

  throw new NotFoundError(`Blob not found: ${sha256}`);
}
