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
const BLOB_CACHE_CONTROL = "private, no-store";
const ACTIVE_BROWSER_MIME_TYPES = new Set([
  "text/html",
  "image/svg+xml",
  "application/xhtml+xml",
]);

const RESULT_TYPE_METHODS = new Set([
  "tools/list",
  "tools/call",
  "skills/list",
  "skills/get",
  "resources/read",
  "resources/directory/read",
  "resources/list",
]);

export type TokenVerificationResult = {
  valid: boolean;
  scopes?: string[];
  subject?: string;
};

export type McpServerOptions = {
  allowedDecks: readonly string[];
  includeCore?: boolean;
  publicResourceUrl?: string;
  authorizationServers?: readonly string[];
  bearerToken?: string;
  verifyToken?: (
    token: string,
    expectedResource: string
  ) => Promise<TokenVerificationResult>;
  allowedOrigins?: readonly string[];
  allowAnonymous?: boolean;
  serverName?: string;
  serverVersion?: string;
};

type ResolvedMcpConfig = {
  allowlist: ReadonlySet<string>;
  includeCore: boolean;
  serverName: string;
  serverVersion: string;
  authorizationServers: string[];
  bearerToken?: string;
  verifyToken?: McpServerOptions["verifyToken"];
  allowAnonymous: boolean;
  publicResourceUrl?: string;
  allowedOrigins?: readonly string[];
};

type JsonRpcId = string | number | null;

type JsonRpcRequest = {
  jsonrpc: "2.0";
  id?: JsonRpcId;
  method: string;
  params?: Record<string, unknown>;
};

type ToolHandler = (
  args: Record<string, unknown>,
  config: ResolvedMcpConfig
) => Record<string, unknown>;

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

function protectedResourceMetadataUrl(resourceUrl: string): string {
  const parsed = new URL(resourceUrl);
  const path = parsed.pathname.replace(/\/+$/, "");
  return path
    ? `${parsed.origin}/.well-known/oauth-protected-resource${path}`
    : `${parsed.origin}/.well-known/oauth-protected-resource`;
}

function wwwAuthenticateHeader(resourceUrl: string): string {
  const metadataUrl = protectedResourceMetadataUrl(resourceUrl);
  return `Bearer realm="skill-loom", resource_metadata="${metadataUrl}", scope="${REQUIRED_SCOPE}"`;
}

function safeDownloadContentType(mimeType: string): string {
  return ACTIVE_BROWSER_MIME_TYPES.has(mimeType.toLowerCase())
    ? "application/octet-stream"
    : mimeType;
}

function buildDownloadHeaders(
  mimeType: string,
  size: number,
  sha256: string,
  extra?: Record<string, string>
): Record<string, string> {
  return {
    "Content-Type": safeDownloadContentType(mimeType),
    "Content-Length": String(size),
    ETag: `"${sha256}"`,
    "Cache-Control": BLOB_CACHE_CONTROL,
    "Content-Disposition": "attachment",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "sandbox",
    ...extra,
  };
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

function resolveMcpConfig(options: McpServerOptions): ResolvedMcpConfig {
  const bearerToken = options.bearerToken?.trim() || undefined;
  const verifyToken = options.verifyToken;
  const allowAnonymous = options.allowAnonymous === true;
  if (allowAnonymous && (bearerToken || verifyToken)) {
    throw new ValueError(
      "allowAnonymous cannot be enabled together with bearerToken or verifyToken"
    );
  }
  return {
    allowlist: new Set(
      options.allowedDecks.map((d) => d.trim()).filter((d) => d.length > 0)
    ),
    includeCore: options.includeCore === true,
    serverName: options.serverName ?? "skill-loom-mcp",
    serverVersion: options.serverVersion ?? "0.1.0",
    authorizationServers: [...(options.authorizationServers ?? [])],
    bearerToken,
    verifyToken,
    allowAnonymous,
    publicResourceUrl: options.publicResourceUrl?.trim() || undefined,
    allowedOrigins: options.allowedOrigins,
  };
}

async function verifyOAuthToken(
  verifyToken: NonNullable<McpServerOptions["verifyToken"]>,
  token: string,
  resourceUrl: string
): Promise<boolean> {
  try {
    const verified = await verifyToken(token, resourceUrl);
    return verified.valid && verified.scopes?.includes(REQUIRED_SCOPE) === true;
  } catch {
    return false;
  }
}

async function isRequestAuthorized(
  token: string | undefined,
  resourceUrl: string,
  config: ResolvedMcpConfig
): Promise<boolean> {
  const hasAuth = Boolean(config.bearerToken || config.verifyToken);
  if (!token || !hasAuth) return config.allowAnonymous;
  if (config.bearerToken && timingSafeTokenEquals(token, config.bearerToken)) {
    return true;
  }
  return config.verifyToken
    ? verifyOAuthToken(config.verifyToken, token, resourceUrl)
    : false;
}

function createAuthMiddleware(config: ResolvedMcpConfig): MiddlewareHandler {
  return async (c, next) => {
    if (
      !isOriginAllowed(
        c.req.header("origin"),
        c.req.url,
        config.publicResourceUrl,
        config.allowedOrigins
      )
    ) {
      return c.json({ error: "Origin not allowed" }, 403);
    }

    const resourceUrl = resolveResourceUrl(config.publicResourceUrl, c.req.url);
    const token = parseBearerToken(c.req.header("authorization"));
    if (await isRequestAuthorized(token, resourceUrl, config)) {
      await next();
      return;
    }

    c.header("WWW-Authenticate", wwwAuthenticateHeader(resourceUrl));
    return c.json({ error: "Unauthorized" }, 401);
  };
}

function parseSearchLimit(rawLimit: unknown): number {
  if (rawLimit === undefined) return DEFAULT_SEARCH_LIMIT;
  if (
    typeof rawLimit !== "number" ||
    !Number.isInteger(rawLimit) ||
    rawLimit < 1 ||
    rawLimit > MAX_SEARCH_LIMIT
  ) {
    throw new ValueError(
      `limit must be an integer between 1 and ${MAX_SEARCH_LIMIT}`
    );
  }
  return rawLimit;
}

function parseSearchOffset(rawCursor: unknown): number {
  if (rawCursor === undefined) return 0;
  if (typeof rawCursor !== "string" || !/^\d+$/.test(rawCursor)) {
    throw new ValueError("Invalid cursor");
  }
  return Number.parseInt(rawCursor, 10);
}

const TOOL_HANDLERS: Readonly<Record<string, ToolHandler>> = {
  list_decks: (_args, config) => ({
    decks: listAvailableDecks(config.allowlist),
  }),

  search_skills: (args, config) => {
    const deck = optionalStringParam(args, "deck");
    const query = optionalStringParam(args, "query");
    const limit = parseSearchLimit(args.limit);
    const offset = parseSearchOffset(args.cursor);

    const all = listExposedSkills({
      allowlist: config.allowlist,
      deck,
      query,
      includeCore: config.includeCore,
    });
    const skills = all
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
    return {
      skills,
      total: all.length,
      ...(nextCursor !== undefined ? { nextCursor } : {}),
    };
  },

  get_skill: (args, config) => {
    const skillName = requireStringParam(args, "skill_name");
    const deck = optionalStringParam(args, "deck");
    const {
      deck: foundDeck,
      entry,
      content,
    } = readExposedSkill(skillName, {
      allowlist: config.allowlist,
      deck,
      includeCore: config.includeCore,
    });
    return {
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
    };
  },

  read_skill_file: (args, config) => {
    const skillName = requireStringParam(args, "skill_name");
    const filePath = requireStringParam(args, "file_path");
    const deck = optionalStringParam(args, "deck");
    const { file, data, text } = readExposedSkillFile(skillName, filePath, {
      allowlist: config.allowlist,
      deck,
      includeCore: config.includeCore,
    });
    return {
      skill_name: skillName,
      path: file.path,
      size: file.size,
      sha256: file.sha256,
      mimeType: file.mimeType,
      binary: file.binary,
      ...(text !== undefined
        ? { text }
        : { base64: Buffer.from(data).toString("base64") }),
    };
  },

  get_deck_manifest: (args, config) => {
    const deck = requireStringParam(args, "deck");
    return buildDeckManifest(deck, {
      allowlist: config.allowlist,
      includeCore: config.includeCore,
    }) as unknown as Record<string, unknown>;
  },
};

function callTool(
  toolName: string,
  args: Record<string, unknown>,
  config: ResolvedMcpConfig
) {
  const handler = Object.hasOwn(TOOL_HANDLERS, toolName)
    ? TOOL_HANDLERS[toolName]
    : undefined;
  if (!handler) {
    throw new JsonRpcError(-32602, `Unknown tool: ${toolName}`);
  }
  try {
    const structured = handler(args, config);
    return {
      content: [
        { type: "text" as const, text: JSON.stringify(structured, null, 2) },
      ],
      structuredContent: structured,
    };
  } catch (error) {
    if (error instanceof JsonRpcError) throw error;
    if (
      error instanceof NotFoundError ||
      error instanceof ValueError ||
      error instanceof UnknownDeckError
    ) {
      return {
        content: [{ type: "text" as const, text: error.message }],
        isError: true,
      };
    }
    throw error;
  }
}

function handleInitialize(
  params: Record<string, unknown>,
  config: ResolvedMcpConfig
): { result: unknown; protocolVersion: McpProtocolVersion } {
  const protocolVersion = negotiateProtocolVersion(params.protocolVersion);
  const base = {
    protocolVersion,
    capabilities: buildCapabilities(),
    serverInfo: { name: config.serverName, version: config.serverVersion },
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

function handleServerDiscover(
  params: Record<string, unknown>,
  config: ResolvedMcpConfig
): { result: unknown; protocolVersion: McpProtocolVersion } {
  const protocolVersion = negotiateProtocolVersion(
    params.protocolVersion ?? LATEST_PROTOCOL_VERSION
  );
  return {
    protocolVersion,
    result: {
      protocolVersion,
      capabilities: buildCapabilities(),
      serverInfo: { name: config.serverName, version: config.serverVersion },
      resultType: "complete",
      ttlMs: DEFAULT_TTL_MS,
      cacheScope: "private",
    },
  };
}

function handleToolsCall(
  params: Record<string, unknown>,
  config: ResolvedMcpConfig
) {
  const name = requireStringParam(params, "name");
  const rawArgs = params.arguments;
  if (rawArgs !== undefined && !isRecord(rawArgs)) {
    throw new JsonRpcError(-32602, "Tool arguments must be an object");
  }
  return callTool(name, rawArgs ?? {}, config);
}

function withProtocolResultType(
  method: string,
  result: unknown,
  protocolVersion: McpProtocolVersion
): unknown {
  if (
    protocolVersion !== "2026-07-28" ||
    !RESULT_TYPE_METHODS.has(method) ||
    !isRecord(result)
  ) {
    return result;
  }
  return { ...result, resultType: "complete" };
}

function dispatchJsonRpc(
  req: JsonRpcRequest,
  headerProtocolVersion: string | undefined,
  config: ResolvedMcpConfig
): { result: unknown; protocolVersion?: McpProtocolVersion } {
  const params = isRecord(req.params) ? req.params : {};

  if (req.method === "initialize") return handleInitialize(params, config);
  if (req.method === "server/discover")
    return handleServerDiscover(params, config);
  if (req.method === "ping") return { result: {} };

  const activeVersion = negotiateProtocolVersion(headerProtocolVersion);

  if (req.method === "tools/list") {
    return {
      result: withProtocolResultType(
        req.method,
        { tools: MCP_TOOLS },
        activeVersion
      ),
    };
  }
  if (req.method === "tools/call") {
    return {
      result: withProtocolResultType(
        req.method,
        handleToolsCall(params, config),
        activeVersion
      ),
    };
  }

  const sep = dispatchSep2640Method(req.method, params, {
    allowlist: config.allowlist,
    includeCore: config.includeCore,
    ttlMs: DEFAULT_TTL_MS,
  });
  if (sep.handled) {
    return {
      result: withProtocolResultType(req.method, sep.result, activeVersion),
    };
  }
  throw new JsonRpcError(-32601, `Method not found: ${req.method}`);
}

type ParsedMcpEnvelope =
  | { kind: "error"; response: Response }
  | { kind: "notification" }
  | { kind: "request"; id: JsonRpcId; req: JsonRpcRequest };

function extractInvalidRequestId(payload: unknown): string | number | null {
  if (!isRecord(payload)) return null;
  return typeof payload.id === "string" || typeof payload.id === "number"
    ? payload.id
    : null;
}

function isValidJsonRpcEnvelope(
  payload: unknown
): payload is Record<string, unknown> & { jsonrpc: "2.0"; method: string } {
  return (
    isRecord(payload) &&
    payload.jsonrpc === "2.0" &&
    typeof payload.method === "string"
  );
}

async function parseMcpEnvelope(c: Context): Promise<ParsedMcpEnvelope> {
  let payload: unknown;
  try {
    payload = await c.req.json();
  } catch {
    return {
      kind: "error",
      response: c.json(
        {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error" },
        },
        400
      ),
    };
  }

  if (!isValidJsonRpcEnvelope(payload)) {
    return {
      kind: "error",
      response: c.json(
        {
          jsonrpc: "2.0",
          id: extractInvalidRequestId(payload),
          error: { code: -32600, message: "Invalid Request" },
        },
        400
      ),
    };
  }

  if (!("id" in payload) || payload.id === undefined) {
    return { kind: "notification" };
  }

  const id = payload.id as JsonRpcId;
  return {
    kind: "request",
    id,
    req: {
      jsonrpc: "2.0",
      id,
      method: payload.method,
      params: isRecord(payload.params) ? payload.params : undefined,
    },
  };
}

function formatJsonRpcErrorResponse(
  c: Context,
  id: JsonRpcId,
  error: unknown
): Response {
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

async function handleMcpPost(
  c: Context,
  config: ResolvedMcpConfig
): Promise<Response> {
  const envelope = await parseMcpEnvelope(c);
  if (envelope.kind === "error") return envelope.response;
  if (envelope.kind === "notification") return c.body(null, 202);

  try {
    const { result, protocolVersion } = dispatchJsonRpc(
      envelope.req,
      c.req.header("mcp-protocol-version"),
      config
    );
    if (protocolVersion) c.header("MCP-Protocol-Version", protocolVersion);
    return c.json({ jsonrpc: "2.0", id: envelope.id, result }, 200);
  } catch (error) {
    return formatJsonRpcErrorResponse(c, envelope.id, error);
  }
}

function registerMetadataRoutes(app: Hono, config: ResolvedMcpConfig): void {
  const protectedResourceHandler = (c: Context) => {
    const resource = resolveResourceUrl(config.publicResourceUrl, c.req.url);
    return c.json({
      resource,
      authorization_servers: config.authorizationServers,
      scopes_supported: [REQUIRED_SCOPE],
      bearer_methods_supported: ["header"],
    });
  };
  app.get("/.well-known/oauth-protected-resource", protectedResourceHandler);
  app.get("/.well-known/oauth-protected-resource/*", protectedResourceHandler);
  app.get("/health", (c) => c.json({ ok: true, mode: "read-only" }));
}

function registerRestRoutes(app: Hono, config: ResolvedMcpConfig): void {
  const { allowlist, includeCore } = config;

  app.get("/v1/decks", (c) => c.json({ decks: listAvailableDecks(allowlist) }));

  app.get("/v1/decks/:deck/manifest", (c) => {
    try {
      const manifest = buildDeckManifest(c.req.param("deck"), {
        allowlist,
        includeCore,
      });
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
        headers: buildDownloadHeaders(file.mimeType, file.size, file.sha256, {
          "X-Content-SHA256": file.sha256,
        }),
      });
    } catch (error) {
      return handleDomainRestError(c, error);
    }
  });

  app.get("/v1/blobs/:sha256", (c) => {
    try {
      const blob = resolveExposedBlob(c.req.param("sha256"), {
        allowlist,
        includeCore,
      });
      const etag = `"${blob.sha256}"`;
      if (etagMatches(c.req.header("if-none-match"), blob.sha256)) {
        return new Response(null, {
          status: 304,
          headers: { ETag: etag, "Cache-Control": BLOB_CACHE_CONTROL },
        });
      }
      return new Response(new Uint8Array(blob.data), {
        status: 200,
        headers: buildDownloadHeaders(blob.mimeType, blob.size, blob.sha256),
      });
    } catch (error) {
      return handleDomainRestError(c, error);
    }
  });
}

export function createMcpApp(options: McpServerOptions): Hono {
  const config = resolveMcpConfig(options);
  const app = new Hono();

  registerMetadataRoutes(app, config);

  const authMiddleware = createAuthMiddleware(config);
  app.use("/mcp", authMiddleware);
  app.use("/v1/*", authMiddleware);

  app.post("/mcp", (c) => handleMcpPost(c, config));
  app.get("/mcp", (c) => {
    c.header("Allow", "POST");
    return c.json({ error: "Method Not Allowed" }, 405);
  });

  registerRestRoutes(app, config);
  return app;
}
