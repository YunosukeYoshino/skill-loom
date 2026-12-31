import type { SkillManifestEntry } from "../../shared/remote-types";
import { UnknownDeckError } from "../domain/decks";
import { NotFoundError, ValueError } from "../domain/errors";
import {
  listExposedSkills,
  readExposedSkill,
  readExposedSkillFile,
} from "../domain/skill-manifest";

export class JsonRpcError extends Error {
  readonly code: number;
  readonly data?: unknown;

  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.code = code;
    this.data = data;
  }
}

export function requireStringParam(
  params: Record<string, unknown>,
  key: string
): string {
  const value = params[key];
  if (typeof value !== "string" || value.length === 0) {
    throw new JsonRpcError(-32602, `Missing or invalid parameter: ${key}`);
  }
  return value;
}

export function optionalStringParam(
  params: Record<string, unknown>,
  key: string
): string | undefined {
  const value = params[key];
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    throw new JsonRpcError(-32602, `Invalid parameter type: ${key}`);
  }
  return value.length > 0 ? value : undefined;
}

function runInvalidParams<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    if (error instanceof JsonRpcError) throw error;
    if (
      error instanceof NotFoundError ||
      error instanceof ValueError ||
      error instanceof UnknownDeckError
    ) {
      throw new JsonRpcError(-32602, error.message);
    }
    throw error;
  }
}

function extractSkillUriSegments(uri: string): string[] {
  if (!uri.startsWith("skill://")) {
    throw new JsonRpcError(-32602, `Invalid skill URI scheme: ${uri}`);
  }
  const body = uri.slice("skill://".length);
  if (!body || /[\\\0]/.test(body)) {
    throw new JsonRpcError(-32602, `Invalid skill URI: ${uri}`);
  }
  const rawSegments = body.split("/");
  const segments =
    rawSegments.length > 1 && rawSegments.at(-1) === ""
      ? rawSegments.slice(0, -1)
      : rawSegments;
  if (segments.length < 2) {
    throw new JsonRpcError(-32602, `Incomplete skill URI: ${uri}`);
  }
  if (segments.some((seg) => !seg || seg === "." || seg === "..")) {
    throw new JsonRpcError(-32602, `Invalid path segment in URI: ${uri}`);
  }
  return segments;
}

type ParsedSkillUri = { deck: string; name: string; subPath: string };
type UriResolutionMode = "skill" | "file" | "directory";

function collectUriCandidates(
  segments: readonly string[],
  allowlist: ReadonlySet<string>
): ParsedSkillUri[] {
  const candidates: ParsedSkillUri[] = [];
  const sortedDecks = [...allowlist].sort((a, b) => b.length - a.length);
  for (const deck of sortedDecks) {
    const deckSegs = deck.split("/");
    if (segments.length <= deckSegs.length) continue;
    if (!deckSegs.every((seg, idx) => segments[idx] === seg)) continue;
    candidates.push({
      deck,
      name: segments[deckSegs.length]!,
      subPath: segments.slice(deckSegs.length + 1).join("/"),
    });
  }
  return candidates;
}

function findSkillEntryInDeck(
  deck: string,
  name: string,
  allowlist: ReadonlySet<string>,
  includeCore: boolean
): SkillManifestEntry | undefined {
  try {
    return listExposedSkills({ allowlist, deck, includeCore }).find(
      (item) => item.entry.name === name
    )?.entry;
  } catch {
    return undefined;
  }
}

function matchesCandidateMode(
  entry: SkillManifestEntry,
  subPath: string,
  mode: UriResolutionMode
): boolean {
  if (mode === "skill") return subPath === "" || subPath === "SKILL.md";
  if (mode === "file") {
    return subPath !== "" && entry.files.some((f) => f.path === subPath);
  }
  return (
    subPath === "" || entry.files.some((f) => f.path.startsWith(`${subPath}/`))
  );
}

function resolveSkillUri(
  uri: string,
  mode: UriResolutionMode,
  allowlist: ReadonlySet<string>,
  includeCore: boolean
): ParsedSkillUri {
  const segments = extractSkillUriSegments(uri);
  const candidates = collectUriCandidates(segments, allowlist);
  if (candidates.length === 0) {
    const [deck, name, ...rest] = segments as [string, string, ...string[]];
    return { deck, name, subPath: rest.join("/") };
  }

  let firstExistingSkill: ParsedSkillUri | undefined;
  for (const candidate of candidates) {
    const entry = findSkillEntryInDeck(
      candidate.deck,
      candidate.name,
      allowlist,
      includeCore
    );
    if (!entry) continue;
    if (!firstExistingSkill) firstExistingSkill = candidate;
    if (matchesCandidateMode(entry, candidate.subPath, mode)) return candidate;
  }
  return firstExistingSkill ?? candidates[0]!;
}

function formatSep2640Resources(deck: string, entry: SkillManifestEntry) {
  return entry.files.map((f) => ({
    uri: `skill://${deck}/${entry.name}/${f.path}`,
    digest: `sha256:${f.sha256}`,
    size: f.size,
    mimeType: f.mimeType,
  }));
}

type DirectoryEntry = {
  name: string;
  uri: string;
  type: "file" | "directory";
  size?: number;
  mimeType?: string;
  digest?: string;
};

function selectFilesUnderDir(
  entry: SkillManifestEntry,
  subDir: string,
  baseUri: string
) {
  if (!subDir) return entry.files;
  if (entry.files.some((f) => f.path === subDir)) {
    throw new JsonRpcError(
      -32602,
      `URI refers to a file, not a directory: ${baseUri}`
    );
  }
  const prefix = `${subDir}/`;
  const matchedFiles = entry.files.filter((f) => f.path.startsWith(prefix));
  if (matchedFiles.length === 0) {
    throw new JsonRpcError(-32602, `Directory not found: ${baseUri}`);
  }
  return matchedFiles;
}

function directoryEntriesForSkill(
  deck: string,
  entry: SkillManifestEntry,
  subDir: string
) {
  const baseUri = subDir
    ? `skill://${deck}/${entry.name}/${subDir}`
    : `skill://${deck}/${entry.name}`;
  const matchedFiles = selectFilesUnderDir(entry, subDir, baseUri);
  const prefix = subDir ? `${subDir}/` : "";
  const dirNames = new Set<string>();
  const entries: DirectoryEntry[] = [];

  for (const file of matchedFiles) {
    const rel = subDir ? file.path.slice(prefix.length) : file.path;
    const slashIdx = rel.indexOf("/");
    if (slashIdx === -1) {
      entries.push({
        name: rel,
        uri: `skill://${deck}/${entry.name}/${file.path}`,
        type: "file",
        size: file.size,
        mimeType: file.mimeType,
        digest: `sha256:${file.sha256}`,
      });
      continue;
    }
    const childDir = rel.slice(0, slashIdx);
    if (dirNames.has(childDir)) continue;
    dirNames.add(childDir);
    const childPath = subDir ? `${subDir}/${childDir}` : childDir;
    entries.push({
      name: childDir,
      uri: `skill://${deck}/${entry.name}/${childPath}`,
      type: "directory",
    });
  }

  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { uri: baseUri, entries };
}

export function dispatchSep2640Method(
  method: string,
  params: Record<string, unknown>,
  context: {
    allowlist: ReadonlySet<string>;
    includeCore: boolean;
    ttlMs: number;
  }
): { handled: true; result: unknown } | { handled: false } {
  const { allowlist, includeCore, ttlMs } = context;

  switch (method) {
    case "skills/list": {
      const deck = optionalStringParam(params, "deck");
      return {
        handled: true,
        result: runInvalidParams(() => {
          const exposed = listExposedSkills({ allowlist, deck, includeCore });
          const skills = exposed.map(({ deck: d, entry }) => ({
            uri: `skill://${d}/${entry.name}/SKILL.md`,
            name: entry.name,
            description: entry.description,
            frontmatter: entry.frontmatter,
            resources: formatSep2640Resources(d, entry),
          }));
          return { skills, ttlMs, cacheScope: "private" };
        }),
      };
    }

    case "skills/get": {
      const uri = requireStringParam(params, "uri");
      const { deck, name, subPath } = resolveSkillUri(
        uri,
        "skill",
        allowlist,
        includeCore
      );
      if (subPath !== "" && subPath !== "SKILL.md") {
        throw new JsonRpcError(
          -32602,
          `skills/get URI must target a skill or SKILL.md: ${uri}`
        );
      }
      return {
        handled: true,
        result: runInvalidParams(() => {
          const { entry, content } = readExposedSkill(name, {
            allowlist,
            deck,
            includeCore,
          });
          return {
            uri: `skill://${deck}/${entry.name}/SKILL.md`,
            name: entry.name,
            description: entry.description,
            frontmatter: entry.frontmatter,
            content,
            resources: formatSep2640Resources(deck, entry),
          };
        }),
      };
    }

    case "resources/read": {
      const uri = requireStringParam(params, "uri");
      const { deck, name, subPath } = resolveSkillUri(
        uri,
        "file",
        allowlist,
        includeCore
      );
      if (!subPath) {
        throw new JsonRpcError(
          -32602,
          `resources/read URI must include a file path: ${uri}`
        );
      }
      return {
        handled: true,
        result: runInvalidParams(() => {
          const { file, data, text } = readExposedSkillFile(name, subPath, {
            allowlist,
            deck,
            includeCore,
          });
          return {
            contents: [
              text !== undefined
                ? { uri, mimeType: file.mimeType, text }
                : {
                    uri,
                    mimeType: file.mimeType,
                    blob: Buffer.from(data).toString("base64"),
                  },
            ],
          };
        }),
      };
    }

    case "resources/directory/read": {
      const uri = requireStringParam(params, "uri");
      const { deck, name, subPath } = resolveSkillUri(
        uri,
        "directory",
        allowlist,
        includeCore
      );
      return {
        handled: true,
        result: runInvalidParams(() => {
          const found = listExposedSkills({
            allowlist,
            deck,
            includeCore,
          }).find((item) => item.entry.name === name);
          if (!found) {
            throw new JsonRpcError(
              -32602,
              `Skill not found in exposed deck: ${uri}`
            );
          }
          return directoryEntriesForSkill(deck, found.entry, subPath);
        }),
      };
    }

    case "resources/list": {
      const exposed = listExposedSkills({ allowlist, includeCore });
      const resources = exposed.flatMap(({ deck, entry }) =>
        entry.files.map((f) => ({
          uri: `skill://${deck}/${entry.name}/${f.path}`,
          name: `${entry.name}/${f.path}`,
          mimeType: f.mimeType,
          size: f.size,
        }))
      );
      return { handled: true, result: { resources } };
    }

    default:
      return { handled: false };
  }
}
