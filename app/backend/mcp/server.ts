/**
 * Plane 2: Read-Only Streamable HTTP MCP + SEP-2640 + Bundle REST サーバ。
 *
 * ローカル管理 UI (`app/backend/index.ts`) から完全に独立した Hono アプリとして動作し、
 * `allowedDecks`（fail-closed）と認証境界（Static Bearer / OAuth 2.1 `verifyToken`）の
 * 内側にある公開済みスキルのみを読み取り専用で配信する。
 */

import { createHash, timingSafeEqual } from "node:crypto";
import { Hono, type Context, type MiddlewareHandler } from "hono";
import type { SkillManifestEntry } from "../../shared/remote-types";
import { UnknownDeckError } from "../domain/decks";
import { NotFoundError, ValueError } from "../domain/errors";
import {
  buildDeckManifest,
  listAvailableDecks,
  listExposedSkills,
  readExposedSkill,
  readExposedSkillFile,
  resolveExposedBlob,
} from "../domain/skill-manifest";

const SUPPORTED_MCP_PROTOCOL_VERSIONS = [
  "2026-07-28",
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
] as const;

type McpProtocolVersion = (typeof SUPPORTED_MCP_PROTOCOL_VERSIONS)[number];

const LATEST_PROTOCOL_VERSION: McpProtocolVersion = "2026-07-28";
const DEFAULT_TTL_MS = 300_000;
const REQUIRED_SCOPE = "skills:read";
const DEFAULT_SEARCH_LIMIT = 50;
const MAX_SEARCH_LIMIT = 200;

export type TokenVerificationResult = {
  valid: boolean;
  scopes?: string[];
  subject?: string;
};

export type McpServerOptions = {
  /** 公開を許可するデッキ一覧。空配列なら fail-closed で 0 件しか公開しない。 */
  allowedDecks: readonly string[];
  /** true のとき各許可デッキの Manifest 構築に `shared-decks/core` を union する。 */
  includeCore?: boolean;
  /** RFC 9728 / RFC 8707 audience 検証の基準となる公開リソース URL。 */
  publicResourceUrl?: string;
  /** RFC 9728 `authorization_servers` に出力する認可サーバ URL 一覧。 */
  authorizationServers?: readonly string[];
  /** 個人用 Static Bearer トークン（`timingSafeEqual` で検証）。 */
  bearerToken?: string;
  /** OAuth 2.1 JWT / Introspection 検証フック。audience 一致と `skills:read` を検査する。 */
  verifyToken?: (
    token: string,
    expectedResource: string
  ) => Promise<TokenVerificationResult>;
  /** DNS Rebinding 防御用の許可 `Origin` 一覧。未指定時は同一オリジンのみ許可。 */
  allowedOrigins?: readonly string[];
  /** テスト用明示フラグ。既定 `false`（認証未設定なら 401 fail-closed）。 */
  allowAnonymous?: boolean;
  serverName?: string;
  serverVersion?: string;
};

type JsonRpcId = string | number | null;

type JsonRpcRequest = {
  jsonrpc: "2.0";
  id?: JsonRpcId;
  method: string;
  params?: Record<string, unknown>;
};

class JsonRpcError extends Error {
  readonly code: number;
  readonly data?: unknown;

  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.code = code;
    this.data = data;
  }
}

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

type ToolDefinition = {
  name:
    | "list_decks"
    | "search_skills"
    | "get_skill"
    | "read_skill_file"
    | "get_deck_manifest";
  description: string;
  annotations: typeof READ_ONLY_ANNOTATIONS;
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
};

/** 決定論的順序固定の Read-Only 5 Tools 定義。 */
const MCP_TOOLS: readonly ToolDefinition[] = [
  {
    name: "list_decks",
    description: "List exposed read-only skill decks available on this server.",
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        decks: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: { type: "string" },
              kind: { type: "string", enum: ["project", "shared"] },
              description: { type: "string" },
              skillCount: { type: "integer" },
            },
            required: ["name", "kind", "description", "skillCount"],
          },
        },
      },
      required: ["decks"],
    },
  },
  {
    name: "search_skills",
    description:
      "Search exposed skills and return layer-1 metadata only (no SKILL.md body).",
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        deck: { type: "string" },
        query: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: MAX_SEARCH_LIMIT },
        cursor: { type: "string" },
      },
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        skills: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: { type: "string" },
              description: { type: "string" },
              deck: { type: "string" },
              fileCount: { type: "integer" },
              totalBytes: { type: "integer" },
              treeHash: { type: "string" },
            },
            required: [
              "name",
              "description",
              "deck",
              "fileCount",
              "totalBytes",
              "treeHash",
            ],
          },
        },
        total: { type: "integer" },
        nextCursor: { type: "string" },
      },
      required: ["skills", "total"],
    },
  },
  {
    name: "get_skill",
    description:
      "Fetch layer-2 skill details: full SKILL.md content and bundled file metadata.",
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        skill_name: { type: "string" },
        deck: { type: "string" },
      },
      required: ["skill_name"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        deck: { type: "string" },
        description: { type: "string" },
        treeHash: { type: "string" },
        totalBytes: { type: "integer" },
        fileCount: { type: "integer" },
        frontmatter: { type: "object" },
        content: { type: "string" },
        files: {
          type: "array",
          items: {
            type: "object",
            properties: {
              path: { type: "string" },
              size: { type: "integer" },
              sha256: { type: "string" },
              mimeType: { type: "string" },
              binary: { type: "boolean" },
            },
            required: ["path", "size", "sha256", "mimeType", "binary"],
          },
        },
      },
      required: [
        "name",
        "deck",
        "description",
        "treeHash",
        "totalBytes",
        "fileCount",
        "frontmatter",
        "content",
        "files",
      ],
    },
  },
  {
    name: "read_skill_file",
    description:
      "Read a specific bundled file inside an exposed skill (layer-3 content).",
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        skill_name: { type: "string" },
        file_path: { type: "string" },
        deck: { type: "string" },
      },
      required: ["skill_name", "file_path"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        skill_name: { type: "string" },
        path: { type: "string" },
        size: { type: "integer" },
        sha256: { type: "string" },
        mimeType: { type: "string" },
        binary: { type: "boolean" },
        text: { type: "string" },
        base64: { type: "string" },
      },
      required: ["skill_name", "path", "size", "sha256", "mimeType", "binary"],
    },
  },
  {
    name: "get_deck_manifest",
    description:
      "Return the complete deterministic DeckManifest with revision and per-file SHA-256 digests.",
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        deck: { type: "string" },
      },
      required: ["deck"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        schemaVersion: { type: "integer" },
        deck: { type: "string" },
        deckKind: { type: "string", enum: ["project", "shared"] },
        description: { type: "string" },
        revision: { type: "string" },
        generatedAt: { type: "string" },
        skills: { type: "array", items: { type: "object" } },
      },
      required: [
        "schemaVersion",
        "deck",
        "deckKind",
        "description",
        "revision",
        "generatedAt",
        "skills",
      ],
    },
  },
];

function stripTrailingSlashes(value: string): string {
  return value.replace(/\/+$/, "");
}

function resolveResourceUrl(
  publicResourceUrl: string | undefined,
  requestUrl: string
): string {
  if (publicResourceUrl && publicResourceUrl.trim()) {
    return stripTrailingSlashes(publicResourceUrl.trim());
  }
  return new URL(requestUrl).origin;
}

function timingSafeTokenEquals(candidate: string, expected: string): boolean {
  if (!expected || !candidate) return false;
  const candidateDigest = createHash("sha256").update(candidate).digest();
  const expectedDigest = createHash("sha256").update(expected).digest();
  return (
    timingSafeEqual(candidateDigest, expectedDigest) &&
    candidate.length === expected.length
  );
}

function parseBearerToken(authHeader: string | undefined): string | undefined {
  if (!authHeader) return undefined;
  const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
  return match?.[1];
}

function normalizeOrigin(origin: string): string | undefined {
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return undefined;
    }
    return parsed.origin;
  } catch {
    return undefined;
  }
}

function isOriginAllowed(
  originHeader: string | undefined,
  requestUrl: string,
  publicResourceUrl: string | undefined,
  allowedOrigins: readonly string[] | undefined
): boolean {
  if (!originHeader) return true;
  const normalized = normalizeOrigin(originHeader);
  if (!normalized) return false;

  if (allowedOrigins !== undefined) {
    for (const allowed of allowedOrigins) {
      const normalizedAllowed = normalizeOrigin(allowed);
      if (normalizedAllowed && normalizedAllowed === normalized) return true;
    }
    return false;
  }

  const reqOrigin = new URL(requestUrl).origin;
  if (normalized === reqOrigin) return true;
  if (publicResourceUrl) {
    const pubOrigin = normalizeOrigin(publicResourceUrl);
    if (pubOrigin && normalized === pubOrigin) return true;
  }
  return false;
}

function wwwAuthenticateHeader(resourceUrl: string): string {
  const metadataUrl = `${resourceUrl}/.well-known/oauth-protected-resource`;
  return `Bearer realm="skill-loom", resource_metadata="${metadataUrl}", scope="${REQUIRED_SCOPE}"`;
}

function etagMatches(
  ifNoneMatch: string | undefined,
  revision: string
): boolean {
  if (!ifNoneMatch) return false;
  const trimmed = ifNoneMatch.trim();
  if (trimmed === "*") return true;
  const quoted = `"${revision}"`;
  const weak = `W/"${revision}"`;
  return trimmed
    .split(",")
    .map((part) => part.trim())
    .some((tag) => tag === quoted || tag === weak);
}

function negotiateProtocolVersion(requested: unknown): McpProtocolVersion {
  if (typeof requested === "string") {
    for (const version of SUPPORTED_MCP_PROTOCOL_VERSIONS) {
      if (version === requested) return version;
    }
  }
  return LATEST_PROTOCOL_VERSION;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireStringParam(
  params: Record<string, unknown>,
  key: string
): string {
  const value = params[key];
  if (typeof value !== "string" || value.length === 0) {
    throw new JsonRpcError(-32602, `Missing or invalid parameter: ${key}`);
  }
  return value;
}

function optionalStringParam(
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

function parseSkillUri(
  uri: string,
  allowlist: ReadonlySet<string>
): { deck: string; name: string; subPath: string } {
  if (!uri.startsWith("skill://")) {
    throw new JsonRpcError(-32602, `Invalid skill URI scheme: ${uri}`);
  }
  const body = uri.slice("skill://".length);
  if (!body || /[\\\0]/.test(body)) {
    throw new JsonRpcError(-32602, `Invalid skill URI: ${uri}`);
  }
  const rawSegments = body.split("/");
  // 末尾スラッシュはディレクトリ指定の正規化として1つだけ許容する
  const segments =
    rawSegments.length > 1 && rawSegments[rawSegments.length - 1] === ""
      ? rawSegments.slice(0, -1)
      : rawSegments;
  if (segments.length < 2) {
    throw new JsonRpcError(-32602, `Incomplete skill URI: ${uri}`);
  }
  for (const seg of segments) {
    if (!seg || seg === "." || seg === "..") {
      throw new JsonRpcError(-32602, `Invalid path segment in URI: ${uri}`);
    }
  }

  const normalizedBody = segments.join("/");
  // ネストされた shared-decks 名（例: team/remote）にも対応するため最長一致で照合する
  const sortedDecks = [...allowlist].sort((a, b) => b.length - a.length);
  for (const candidateDeck of sortedDecks) {
    const prefix = `${candidateDeck}/`;
    if (normalizedBody.startsWith(prefix)) {
      const remainder = normalizedBody.slice(prefix.length).split("/");
      const [name, ...rest] = remainder as [string, ...string[]];
      if (!name) {
        throw new JsonRpcError(-32602, `Incomplete skill URI: ${uri}`);
      }
      return { deck: candidateDeck, name, subPath: rest.join("/") };
    }
  }

  const [deck, name, ...rest] = segments as [string, string, ...string[]];
  return {
    deck,
    name,
    subPath: rest.join("/"),
  };
}

function formatSep2640Resources(deck: string, entry: SkillManifestEntry) {
  return entry.files.map((f) => ({
    uri: `skill://${deck}/${entry.name}/${f.path}`,
    digest: `sha256:${f.sha256}`,
    size: f.size,
    mimeType: f.mimeType,
  }));
}

function directoryEntriesForSkill(
  deck: string,
  entry: SkillManifestEntry,
  subDir: string
): {
  uri: string;
  entries: Array<{
    name: string;
    uri: string;
    type: "file" | "directory";
    size?: number;
    mimeType?: string;
    digest?: string;
  }>;
} {
  const baseUri = subDir
    ? `skill://${deck}/${entry.name}/${subDir}`
    : `skill://${deck}/${entry.name}`;

  if (subDir) {
    // ファイルそのものを指定された場合はディレクトリではないため -32602
    if (entry.files.some((f) => f.path === subDir)) {
      throw new JsonRpcError(
        -32602,
        `URI refers to a file, not a directory: ${baseUri}`
      );
    }
  }

  const prefix = subDir ? `${subDir}/` : "";
  const matchedFiles = subDir
    ? entry.files.filter((f) => f.path.startsWith(prefix))
    : entry.files;

  if (subDir && matchedFiles.length === 0) {
    throw new JsonRpcError(-32602, `Directory not found: ${baseUri}`);
  }

  const dirNames = new Set<string>();
  const entries: Array<{
    name: string;
    uri: string;
    type: "file" | "directory";
    size?: number;
    mimeType?: string;
    digest?: string;
  }> = [];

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
    } else {
      const childDir = rel.slice(0, slashIdx);
      if (!dirNames.has(childDir)) {
        dirNames.add(childDir);
        const childPath = subDir ? `${subDir}/${childDir}` : childDir;
        entries.push({
          name: childDir,
          uri: `skill://${deck}/${entry.name}/${childPath}`,
          type: "directory",
        });
      }
    }
  }

  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { uri: baseUri, entries };
}

function handleDomainRestError(c: Context, error: unknown): Response {
  if (error instanceof ValueError) {
    return c.json({ error: error.message }, 400);
  }
  if (error instanceof NotFoundError || error instanceof UnknownDeckError) {
    return c.json({ error: error.message }, 404);
  }
  return c.json({ error: "Internal server error" }, 500);
}

/**
 * Read-Only Streamable HTTP MCP + SEP-2640 + Bundle REST の Hono アプリを生成する。
 */
export function createMcpApp(options: McpServerOptions): Hono {
  const allowlist: ReadonlySet<string> = new Set(
    options.allowedDecks.map((d) => d.trim()).filter((d) => d.length > 0)
  );
  const includeCore = options.includeCore === true;
  const serverName = options.serverName ?? "skill-loom-mcp";
  const serverVersion = options.serverVersion ?? "0.1.0";
  const authorizationServers = [...(options.authorizationServers ?? [])];
  const bearerToken = options.bearerToken?.trim() || undefined;
  const verifyToken = options.verifyToken;
  const allowAnonymous = options.allowAnonymous === true;
  const publicResourceUrl = options.publicResourceUrl?.trim() || undefined;
  const allowedOrigins = options.allowedOrigins;

  const app = new Hono();

  // ---- 公開メタデータ & ヘルスチェック（認証不要） ----

  const protectedResourceHandler = (c: Context) => {
    const resource = resolveResourceUrl(publicResourceUrl, c.req.url);
    return c.json({
      resource,
      authorization_servers: authorizationServers,
      scopes_supported: [REQUIRED_SCOPE],
      bearer_methods_supported: ["header"],
    });
  };

  app.get("/.well-known/oauth-protected-resource", protectedResourceHandler);
  app.get(
    "/.well-known/oauth-protected-resource/mcp",
    protectedResourceHandler
  );

  app.get("/health", (c) => c.json({ ok: true, mode: "read-only" }));

  // ---- Origin 検証 + Bearer / OAuth 2.1 認証ミドルウェア ----

  const authMiddleware: MiddlewareHandler = async (c, next) => {
    const originHeader = c.req.header("origin");
    if (
      !isOriginAllowed(
        originHeader,
        c.req.url,
        publicResourceUrl,
        allowedOrigins
      )
    ) {
      return c.json({ error: "Origin not allowed" }, 403);
    }

    const resourceUrl = resolveResourceUrl(publicResourceUrl, c.req.url);
    const unauthorized = () => {
      c.header("WWW-Authenticate", wwwAuthenticateHeader(resourceUrl));
      return c.json({ error: "Unauthorized" }, 401);
    };

    const token = parseBearerToken(c.req.header("authorization"));
    if (!token) {
      if (allowAnonymous) {
        await next();
        return;
      }
      return unauthorized();
    }

    // 認証手段が1つも設定されていない場合は fail-closed（allowAnonymous 除く）
    if (!bearerToken && !verifyToken) {
      if (allowAnonymous) {
        await next();
        return;
      }
      return unauthorized();
    }

    if (bearerToken && timingSafeTokenEquals(token, bearerToken)) {
      await next();
      return;
    }

    if (verifyToken) {
      try {
        const verified = await verifyToken(token, resourceUrl);
        const hasRequiredScope =
          verified.scopes === undefined ||
          verified.scopes.includes(REQUIRED_SCOPE);
        if (verified.valid && hasRequiredScope) {
          await next();
          return;
        }
      } catch {
        return unauthorized();
      }
    }

    return unauthorized();
  };

  app.use("/mcp", authMiddleware);
  app.use("/v1/*", authMiddleware);

  // ---- MCP JSON-RPC 2.0 ハンドラ ----

  function buildCapabilities() {
    return {
      tools: {},
      resources: { subscribe: false },
      extensions: {
        "io.modelcontextprotocol/skills": {
          directoryRead: true,
        },
      },
    };
  }

  function callTool(
    toolName: string,
    args: Record<string, unknown>
  ): {
    content: Array<{ type: "text"; text: string }>;
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
  } {
    const ok = (structured: Record<string, unknown>) => ({
      content: [
        { type: "text" as const, text: JSON.stringify(structured, null, 2) },
      ],
      structuredContent: structured,
    });

    const fail = (message: string) => ({
      content: [{ type: "text" as const, text: message }],
      isError: true,
    });

    try {
      switch (toolName) {
        case "list_decks": {
          const decks = listAvailableDecks(allowlist);
          return ok({ decks });
        }
        case "search_skills": {
          const deck = optionalStringParam(args, "deck");
          const query = optionalStringParam(args, "query");
          let limit = DEFAULT_SEARCH_LIMIT;
          if (args.limit !== undefined) {
            if (
              typeof args.limit !== "number" ||
              !Number.isInteger(args.limit) ||
              args.limit < 1 ||
              args.limit > MAX_SEARCH_LIMIT
            ) {
              throw new ValueError(
                `limit must be an integer between 1 and ${MAX_SEARCH_LIMIT}`
              );
            }
            limit = args.limit;
          }
          let offset = 0;
          if (args.cursor !== undefined) {
            if (typeof args.cursor !== "string" || !/^\d+$/.test(args.cursor)) {
              throw new ValueError("Invalid cursor");
            }
            offset = Number.parseInt(args.cursor, 10);
          }

          const all = listExposedSkills({
            allowlist,
            deck,
            query,
            includeCore,
          });
          const slice = all
            .slice(offset, offset + limit)
            .map(({ deck: d, entry }) => ({
              name: entry.name,
              description: entry.description,
              deck: d,
              fileCount: entry.fileCount,
              totalBytes: entry.totalBytes,
              treeHash: entry.treeHash,
            }));
          const nextCursor =
            offset + limit < all.length ? String(offset + limit) : undefined;
          return ok({
            skills: slice,
            total: all.length,
            ...(nextCursor !== undefined ? { nextCursor } : {}),
          });
        }
        case "get_skill": {
          const skillName = requireStringParam(args, "skill_name");
          const deck = optionalStringParam(args, "deck");
          const {
            deck: foundDeck,
            entry,
            content,
          } = readExposedSkill(skillName, { allowlist, deck, includeCore });
          return ok({
            name: entry.name,
            deck: foundDeck,
            description: entry.description,
            treeHash: entry.treeHash,
            totalBytes: entry.totalBytes,
            fileCount: entry.fileCount,
            frontmatter: entry.frontmatter,
            content,
            files: entry.files.map((f) => ({
              path: f.path,
              size: f.size,
              sha256: f.sha256,
              mimeType: f.mimeType,
              binary: f.binary,
            })),
          });
        }
        case "read_skill_file": {
          const skillName = requireStringParam(args, "skill_name");
          const filePath = requireStringParam(args, "file_path");
          const deck = optionalStringParam(args, "deck");
          const { file, data, text } = readExposedSkillFile(
            skillName,
            filePath,
            { allowlist, deck, includeCore }
          );
          return ok({
            skill_name: skillName,
            path: file.path,
            size: file.size,
            sha256: file.sha256,
            mimeType: file.mimeType,
            binary: file.binary,
            ...(text !== undefined
              ? { text }
              : { base64: Buffer.from(data).toString("base64") }),
          });
        }
        case "get_deck_manifest": {
          const deck = requireStringParam(args, "deck");
          const manifest = buildDeckManifest(deck, { allowlist, includeCore });
          return ok(manifest as unknown as Record<string, unknown>);
        }
        default:
          throw new JsonRpcError(-32602, `Unknown tool: ${toolName}`);
      }
    } catch (error) {
      if (error instanceof JsonRpcError) throw error;
      if (
        error instanceof NotFoundError ||
        error instanceof ValueError ||
        error instanceof UnknownDeckError
      ) {
        return fail(error.message);
      }
      throw error;
    }
  }

  function dispatchJsonRpc(req: JsonRpcRequest): {
    result: unknown;
    protocolVersion?: McpProtocolVersion;
  } {
    const params = isRecord(req.params) ? req.params : {};

    switch (req.method) {
      case "initialize": {
        const protocolVersion = negotiateProtocolVersion(
          params.protocolVersion
        );
        const base = {
          protocolVersion,
          capabilities: buildCapabilities(),
          serverInfo: { name: serverName, version: serverVersion },
        };
        const result =
          protocolVersion === "2026-07-28"
            ? {
                ...base,
                resultType: "complete",
                ttlMs: DEFAULT_TTL_MS,
                cacheScope: "private",
              }
            : base;
        return { result, protocolVersion };
      }

      case "server/discover": {
        const protocolVersion = negotiateProtocolVersion(
          params.protocolVersion ?? LATEST_PROTOCOL_VERSION
        );
        return {
          protocolVersion,
          result: {
            protocolVersion,
            capabilities: buildCapabilities(),
            serverInfo: { name: serverName, version: serverVersion },
            resultType: "complete",
            ttlMs: DEFAULT_TTL_MS,
            cacheScope: "private",
          },
        };
      }

      case "ping":
        return { result: {} };

      case "tools/list":
        return { result: { tools: MCP_TOOLS } };

      case "tools/call": {
        const name = requireStringParam(params, "name");
        const rawArgs = params.arguments;
        if (rawArgs !== undefined && !isRecord(rawArgs)) {
          throw new JsonRpcError(-32602, "Tool arguments must be an object");
        }
        return { result: callTool(name, rawArgs ?? {}) };
      }

      // ---- SEP-2640: io.modelcontextprotocol/skills ----

      case "skills/list": {
        const deck = optionalStringParam(params, "deck");
        try {
          const exposed = listExposedSkills({ allowlist, deck, includeCore });
          const skills = exposed.map(({ deck: d, entry }) => ({
            uri: `skill://${d}/${entry.name}/SKILL.md`,
            name: entry.name,
            description: entry.description,
            frontmatter: entry.frontmatter,
            resources: formatSep2640Resources(d, entry),
          }));
          return {
            result: {
              skills,
              ttlMs: DEFAULT_TTL_MS,
              cacheScope: "private",
            },
          };
        } catch (error) {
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

      case "skills/get": {
        const uri = requireStringParam(params, "uri");
        const { deck, name, subPath } = parseSkillUri(uri, allowlist);
        if (subPath !== "" && subPath !== "SKILL.md") {
          throw new JsonRpcError(
            -32602,
            `skills/get URI must target a skill or SKILL.md: ${uri}`
          );
        }
        try {
          const { entry, content } = readExposedSkill(name, {
            allowlist,
            deck,
            includeCore,
          });
          return {
            result: {
              uri: `skill://${deck}/${entry.name}/SKILL.md`,
              name: entry.name,
              description: entry.description,
              frontmatter: entry.frontmatter,
              content,
              resources: formatSep2640Resources(deck, entry),
            },
          };
        } catch (error) {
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

      case "resources/read": {
        const uri = requireStringParam(params, "uri");
        const { deck, name, subPath } = parseSkillUri(uri, allowlist);
        if (!subPath) {
          throw new JsonRpcError(
            -32602,
            `resources/read URI must include a file path: ${uri}`
          );
        }
        try {
          const { file, data, text } = readExposedSkillFile(name, subPath, {
            allowlist,
            deck,
            includeCore,
          });
          return {
            result: {
              contents: [
                text !== undefined
                  ? { uri, mimeType: file.mimeType, text }
                  : {
                      uri,
                      mimeType: file.mimeType,
                      blob: Buffer.from(data).toString("base64"),
                    },
              ],
            },
          };
        } catch (error) {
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

      case "resources/directory/read": {
        const uri = requireStringParam(params, "uri");
        const { deck, name, subPath } = parseSkillUri(uri, allowlist);
        try {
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
          return {
            result: directoryEntriesForSkill(deck, found.entry, subPath),
          };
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
        return { result: { resources } };
      }

      case "resources/subscribe":
      case "resources/unsubscribe":
        throw new JsonRpcError(-32601, `Method not found: ${req.method}`);

      default:
        throw new JsonRpcError(-32601, `Method not found: ${req.method}`);
    }
  }

  app.post("/mcp", async (c) => {
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      return c.json(
        {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error" },
        },
        400
      );
    }

    if (
      !isRecord(payload) ||
      payload.jsonrpc !== "2.0" ||
      typeof payload.method !== "string"
    ) {
      const id =
        isRecord(payload) &&
        (typeof payload.id === "string" || typeof payload.id === "number")
          ? payload.id
          : null;
      return c.json(
        {
          jsonrpc: "2.0",
          id,
          error: { code: -32600, message: "Invalid Request" },
        },
        400
      );
    }

    // Notification（`id` なし）は HTTP 202 Accepted
    if (!("id" in payload) || payload.id === undefined) {
      return c.body(null, 202);
    }

    const id = payload.id as JsonRpcId;
    const req: JsonRpcRequest = {
      jsonrpc: "2.0",
      id,
      method: payload.method,
      params: isRecord(payload.params) ? payload.params : undefined,
    };

    try {
      const { result, protocolVersion } = dispatchJsonRpc(req);
      if (protocolVersion) {
        c.header("MCP-Protocol-Version", protocolVersion);
      }
      return c.json({ jsonrpc: "2.0", id, result }, 200);
    } catch (error) {
      if (error instanceof JsonRpcError) {
        return c.json(
          {
            jsonrpc: "2.0",
            id,
            error: {
              code: error.code,
              message: error.message,
              ...(error.data !== undefined ? { data: error.data } : {}),
            },
          },
          200
        );
      }
      return c.json(
        {
          jsonrpc: "2.0",
          id,
          error: { code: -32603, message: "Internal error" },
        },
        200
      );
    }
  });

  app.get("/mcp", (c) => {
    c.header("Allow", "POST");
    return c.json({ error: "Method Not Allowed" }, 405);
  });

  // ---- Read-Only REST API（Muse VM 同期 / Bundle 配信） ----

  app.get("/v1/decks", (c) => {
    return c.json({ decks: listAvailableDecks(allowlist) });
  });

  app.get("/v1/decks/:deck/manifest", (c) => {
    const deck = c.req.param("deck");
    try {
      const manifest = buildDeckManifest(deck, { allowlist, includeCore });
      const etag = `"${manifest.revision}"`;
      c.header("ETag", etag);
      if (etagMatches(c.req.header("if-none-match"), manifest.revision)) {
        return c.body(null, 304);
      }
      return c.json(manifest);
    } catch (error) {
      return handleDomainRestError(c, error);
    }
  });

  app.get("/v1/skills", (c) => {
    const deck = c.req.query("deck") || undefined;
    const query = c.req.query("q") || undefined;
    try {
      const exposed = listExposedSkills({
        allowlist,
        deck,
        query,
        includeCore,
      });
      return c.json({
        skills: exposed.map(({ deck: d, entry }) => ({
          name: entry.name,
          deck: d,
          description: entry.description,
          treeHash: entry.treeHash,
          totalBytes: entry.totalBytes,
          fileCount: entry.fileCount,
        })),
      });
    } catch (error) {
      return handleDomainRestError(c, error);
    }
  });

  app.get("/v1/skills/:name", (c) => {
    const name = c.req.param("name");
    const deck = c.req.query("deck") || undefined;
    try {
      const {
        deck: foundDeck,
        entry,
        content,
      } = readExposedSkill(name, {
        allowlist,
        deck,
        includeCore,
      });
      return c.json({
        name: entry.name,
        deck: foundDeck,
        description: entry.description,
        treeHash: entry.treeHash,
        totalBytes: entry.totalBytes,
        fileCount: entry.fileCount,
        frontmatter: entry.frontmatter,
        content,
        files: entry.files,
      });
    } catch (error) {
      return handleDomainRestError(c, error);
    }
  });

  app.get("/v1/skills/:name/files/*", (c) => {
    const name = c.req.param("name");
    const deck = c.req.query("deck") || undefined;
    const rawPathname = new URL(c.req.url).pathname;
    const prefixMatch = /^\/v1\/skills\/[^/]+\/files\/(.*)$/.exec(rawPathname);
    const rawFilePath = prefixMatch?.[1] ?? "";
    let filePath: string;
    try {
      filePath = decodeURIComponent(rawFilePath);
    } catch {
      return c.json({ error: "Invalid file path encoding" }, 400);
    }
    try {
      const { file, data } = readExposedSkillFile(name, filePath, {
        allowlist,
        deck,
        includeCore,
      });
      return new Response(new Uint8Array(data), {
        status: 200,
        headers: {
          "Content-Type": file.mimeType,
          "Content-Length": String(file.size),
          ETag: `"${file.sha256}"`,
          "X-Content-SHA256": file.sha256,
        },
      });
    } catch (error) {
      return handleDomainRestError(c, error);
    }
  });

  app.get("/v1/blobs/:sha256", (c) => {
    const sha256 = c.req.param("sha256");
    try {
      const blob = resolveExposedBlob(sha256, { allowlist, includeCore });
      const etag = `"${blob.sha256}"`;
      const cacheControl = "private, max-age=31536000, immutable";
      if (etagMatches(c.req.header("if-none-match"), blob.sha256)) {
        return new Response(null, {
          status: 304,
          headers: {
            ETag: etag,
            "Cache-Control": cacheControl,
          },
        });
      }
      return new Response(new Uint8Array(blob.data), {
        status: 200,
        headers: {
          "Content-Type": blob.mimeType,
          "Content-Length": String(blob.size),
          ETag: etag,
          "Cache-Control": cacheControl,
        },
      });
    } catch (error) {
      return handleDomainRestError(c, error);
    }
  });

  return app;
}
