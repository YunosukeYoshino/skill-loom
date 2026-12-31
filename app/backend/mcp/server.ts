/**
 * Plane 2: Read-Only Streamable HTTP MCP + SEP-2640 + Bundle REST サーバ。
 *
 * ローカル管理 UI (`app/backend/index.ts`) から完全に独立した Hono アプリとして動作し、
 * `allowedDecks`（fail-closed）と認証境界（Static Bearer / OAuth 2.1 `verifyToken`）の
 * 内側にある公開済みスキルのみを読み取り専用で配信する。
 */

import { createHash, timingSafeEqual } from "node:crypto";
import { Hono, type Context, type MiddlewareHandler } from "hono";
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
import {
  dispatchSep2640Method,
  JsonRpcError,
  optionalStringParam,
  requireStringParam,
} from "./sep2640";
import {
  DEFAULT_SEARCH_LIMIT,
  MAX_SEARCH_LIMIT,
  MCP_TOOLS,
} from "./toolDefinitions";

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
    return allowedOrigins.some(
      (allowed) => normalizeOrigin(allowed) === normalized
    );
  }

  const reqOrigin = new URL(requestUrl).origin;
  if (normalized === reqOrigin) return true;
  if (publicResourceUrl) {
    return normalizeOrigin(publicResourceUrl) === normalized;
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

function handleDomainRestError(c: Context, error: unknown): Response {
  if (error instanceof ValueError) {
    return c.json({ error: error.message }, 400);
  }
  if (error instanceof NotFoundError || error instanceof UnknownDeckError) {
    return c.json({ error: error.message }, 404);
  }
  return c.json({ error: "Internal server error" }, 500);
}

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
    if (
      !isOriginAllowed(
        c.req.header("origin"),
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
    if (!token || (!bearerToken && !verifyToken)) {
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

  // ---- Read-Only 5 Tools 実行 ----

  function callTool(toolName: string, args: Record<string, unknown>) {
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
        case "list_decks":
          return ok({ decks: listAvailableDecks(allowlist) });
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

  // ---- MCP JSON-RPC 2.0 ディスパッチ ----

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

      default: {
        const sep = dispatchSep2640Method(req.method, params, {
          allowlist,
          includeCore,
          ttlMs: DEFAULT_TTL_MS,
        });
        if (sep.handled) return { result: sep.result };
        throw new JsonRpcError(-32601, `Method not found: ${req.method}`);
      }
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
      if (protocolVersion) c.header("MCP-Protocol-Version", protocolVersion);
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

  app.get("/v1/decks", (c) => c.json({ decks: listAvailableDecks(allowlist) }));

  app.get("/v1/decks/:deck/manifest", (c) => {
    const deck = c.req.param("deck");
    try {
      const manifest = buildDeckManifest(deck, { allowlist, includeCore });
      c.header("ETag", `"${manifest.revision}"`);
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
      } = readExposedSkill(name, { allowlist, deck, includeCore });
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
    let filePath: string;
    try {
      filePath = decodeURIComponent(prefixMatch?.[1] ?? "");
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
          headers: { ETag: etag, "Cache-Control": cacheControl },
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
