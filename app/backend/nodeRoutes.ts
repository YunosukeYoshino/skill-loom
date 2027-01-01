import { timingSafeEqual } from "node:crypto";
import { Hono, type Context, type MiddlewareHandler } from "hono";
import type {
  DeckSummary,
  HubAuthMode,
  NodeRecord,
  NodeReportRequest,
  NodeSyncEvent,
  RegisterNodeRequest,
  RemoteOverviewDeck,
  RemoteOverviewResponse,
} from "../shared/remote-types";
import { loadDeck, UnknownDeckError } from "./domain/decks";
import { AlreadyExistsError, NotFoundError, ValueError } from "./domain/errors";
import {
  assignNodeDeck,
  getNode,
  getNodeDesired,
  listNodes,
  registerNode,
  reportNodeStatus,
  subscribeNodeEvents,
  unregisterNode,
} from "./domain/nodes";
import {
  buildDeckManifest,
  listAvailableDecks,
  resolveExposedBlob,
} from "./domain/skill-manifest";
import { loadMcpRuntimeConfig } from "./mcp/entry";
import { isLocalHost } from "./requestGuard";

export type NodeRoutesOptions = {
  hubToken?: string;
  allowedTailscaleUser?: string;
  includeCore?: boolean;
  trustLocalhost?: boolean;
};

const ACTIVE_BROWSER_MIME_TYPES = new Set([
  "text/html",
  "image/svg+xml",
  "application/xhtml+xml",
]);

function safeBlobContentType(mimeType: string): string {
  return ACTIVE_BROWSER_MIME_TYPES.has(mimeType.toLowerCase())
    ? "application/octet-stream"
    : mimeType;
}

function safeTokenEqual(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, "utf-8");
  const b = Buffer.from(expected, "utf-8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function matchesIfNoneMatch(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  return header.split(",").some((part) => {
    const token = part.trim();
    if (token === "*") return true;
    const normalized = token.startsWith("W/") ? token.slice(2).trim() : token;
    return normalized === etag;
  });
}

function formatSseMessage(event: NodeSyncEvent): Uint8Array {
  return new TextEncoder().encode(
    `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`
  );
}

function resolveAllowedTailscaleUser(
  options?: NodeRoutesOptions
): string | undefined {
  return options?.allowedTailscaleUser !== undefined
    ? options.allowedTailscaleUser
    : process.env.MY_SKILLS_HUB_TAILSCALE_USER;
}

function resolveExpectedHubToken(
  options?: NodeRoutesOptions
): string | undefined {
  return options?.hubToken !== undefined
    ? options.hubToken
    : process.env.MY_SKILLS_HUB_TOKEN;
}

function checkTailscaleUser(
  c: Context,
  options?: NodeRoutesOptions
): Response | undefined {
  const allowedUser = resolveAllowedTailscaleUser(options);
  if (!allowedUser) return undefined;
  const actualUser = c.req.header("Tailscale-User-Login");
  if (actualUser !== allowedUser) {
    return c.json({ message: "Forbidden: Tailscale user mismatch" }, 403);
  }
  return undefined;
}

function checkBearerToken(
  c: Context,
  options?: NodeRoutesOptions
): Response | undefined {
  const expectedToken = resolveExpectedHubToken(options);
  if (!expectedToken) return undefined;
  const match = /^Bearer\s+(.+)$/i.exec(c.req.header("Authorization") ?? "");
  if (!match || !safeTokenEqual(match[1] ?? "", expectedToken)) {
    return c.json({ message: "Unauthorized" }, 401);
  }
  return undefined;
}

function isTrustedLocalRequest(
  c: Context,
  options?: NodeRoutesOptions
): boolean {
  if (!options?.trustLocalhost) return false;
  if (
    c.req.header("x-forwarded-for") ||
    c.req.header("forwarded") ||
    c.req.header("tailscale-user-login")
  ) {
    return false;
  }
  try {
    return isLocalHost(new URL(c.req.url).hostname.toLowerCase());
  } catch {
    return false;
  }
}

function createAuthGuard(options?: NodeRoutesOptions): MiddlewareHandler {
  return async (c, next) => {
    if (isTrustedLocalRequest(c, options)) {
      await next();
      return;
    }
    const tailscaleFailure = checkTailscaleUser(c, options);
    if (tailscaleFailure) return tailscaleFailure;
    const bearerFailure = checkBearerToken(c, options);
    if (bearerFailure) return bearerFailure;
    await next();
  };
}

function createNodeEventsResponse(
  node: NodeRecord,
  signal: AbortSignal
): Response {
  let unsubscribe: (() => void) | undefined;
  let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
  let closed = false;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (heartbeatTimer !== undefined) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = undefined;
    }
    if (unsubscribe) {
      unsubscribe();
      unsubscribe = undefined;
    }
  };

  const heartbeatEvent = (): NodeSyncEvent => ({
    type: "heartbeat",
    nodeId: node.id,
    deck: node.deck,
    timestamp: new Date().toISOString(),
  });

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const safeEnqueue = (event: NodeSyncEvent) => {
        if (closed) return;
        try {
          controller.enqueue(formatSseMessage(event));
        } catch {
          cleanup();
        }
      };

      const closeAll = () => {
        if (closed) return;
        cleanup();
        try {
          controller.close();
        } catch {
          // Stream may already be closed when abort fires concurrently.
        }
      };

      safeEnqueue(heartbeatEvent());
      if (signal.aborted) {
        closeAll();
        return;
      }

      unsubscribe = subscribeNodeEvents((event) => {
        if (!event.nodeId || event.nodeId === node.id) safeEnqueue(event);
      });

      heartbeatTimer = setInterval(() => safeEnqueue(heartbeatEvent()), 30_000);
      if (typeof heartbeatTimer.unref === "function") heartbeatTimer.unref();
      signal.addEventListener("abort", closeAll, { once: true });
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}

function mapNodeRouteErrorStatus(error: Error): 400 | 404 | 409 | 500 {
  if (error instanceof ValueError) return 400;
  if (error instanceof NotFoundError || error instanceof UnknownDeckError)
    return 404;
  if (error instanceof AlreadyExistsError) return 409;
  return 500;
}

async function readJsonObjectBody(
  c: Context
): Promise<Record<string, unknown>> {
  const body = await c.req.json().catch(() => null);
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new ValueError("Expected JSON object body");
  }
  return body as Record<string, unknown>;
}

function resolveHubAuthMode(options?: NodeRoutesOptions): HubAuthMode {
  const hasTs = Boolean(resolveAllowedTailscaleUser(options));
  const hasBearer = Boolean(resolveExpectedHubToken(options));
  if (hasTs && hasBearer) return "tailscale-and-bearer";
  if (hasTs) return "tailscale-id";
  if (hasBearer) return "bearer";
  return "local-only";
}

function loadOverviewDeck(
  deck: DeckSummary,
  includeCore?: boolean
): RemoteOverviewDeck {
  let skills: string[] = [];
  try {
    const [, rawSkills] = loadDeck(
      deck.name,
      new Set(),
      deck.kind === "project"
    );
    skills = [...rawSkills];
  } catch {
    // Keep empty skills list if deck cannot be read.
  }

  let revision: string | undefined;
  try {
    revision = buildDeckManifest(deck.name, { includeCore }).revision;
  } catch {
    // Keep overview resilient when one deck references a missing skill.
  }

  return {
    ...deck,
    skills,
    ...(revision ? { revision } : {}),
  };
}

function loadCoreSkillNames(): string[] {
  try {
    const [, coreSkills] = loadDeck("core", new Set(), false);
    return [...coreSkills];
  } catch {
    return [];
  }
}

function buildRemoteOverview(
  options?: NodeRoutesOptions
): RemoteOverviewResponse {
  const mcpConfig = loadMcpRuntimeConfig();
  return {
    hubAuthMode: resolveHubAuthMode(options),
    decks: listAvailableDecks().map((deck) =>
      loadOverviewDeck(deck, options?.includeCore)
    ),
    coreSkills: loadCoreSkillNames(),
    mcp: {
      port: mcpConfig.port,
      authMode: mcpConfig.authMode,
      ...(mcpConfig.options.publicResourceUrl
        ? { publicResourceUrl: mcpConfig.options.publicResourceUrl }
        : {}),
      allowedDecks: [...mcpConfig.options.allowedDecks],
      includeCore: Boolean(mcpConfig.options.includeCore),
    },
  };
}

export function createNodeRoutes(options?: NodeRoutesOptions) {
  const app = new Hono();

  app.onError((error, c) =>
    c.json({ message: error.message }, mapNodeRouteErrorStatus(error))
  );

  const authGuard = createAuthGuard(options);
  app.use("/nodes", authGuard);
  app.use("/nodes/*", authGuard);
  app.use("/blobs/*", authGuard);
  app.use("/remote-overview", authGuard);

  app.get("/remote-overview", (c) => c.json(buildRemoteOverview(options)));

  app.post("/nodes/register", async (c) => {
    const body = await readJsonObjectBody(c);
    return c.json(registerNode(body as RegisterNodeRequest), 201);
  });

  app.get("/nodes", (c) => c.json({ nodes: listNodes() }));
  app.get("/nodes/:id", (c) => c.json(getNode(c.req.param("id"))));
  app.delete("/nodes/:id", (c) => {
    const id = c.req.param("id");
    unregisterNode(id);
    return c.json({ removed: id });
  });

  app.put("/nodes/:id/deck", async (c) => {
    const id = c.req.param("id");
    const body = await c.req.json().catch(() => null);
    if (typeof body?.deck !== "string") {
      throw new ValueError("Expected deck string");
    }
    return c.json(assignNodeDeck(id, body.deck));
  });

  app.get("/nodes/:id/desired", (c) => {
    const desired = getNodeDesired(c.req.param("id"), {
      includeCore: options?.includeCore,
    });
    const etag = `"${desired.revision}"`;
    if (matchesIfNoneMatch(c.req.header("If-None-Match"), etag)) {
      return new Response(null, { status: 304, headers: { ETag: etag } });
    }
    c.header("ETag", etag);
    return c.json(desired, 200);
  });

  app.get("/nodes/:id/events", (c) =>
    createNodeEventsResponse(getNode(c.req.param("id")), c.req.raw.signal)
  );

  app.post("/nodes/:id/report", async (c) => {
    const body = await readJsonObjectBody(c);
    return c.json(
      reportNodeStatus(c.req.param("id"), body as NodeReportRequest)
    );
  });

  app.get("/blobs/:sha256", (c) => {
    const blob = resolveExposedBlob(c.req.param("sha256"), {
      includeCore: options?.includeCore,
    });
    return new Response(new Uint8Array(blob.data), {
      status: 200,
      headers: {
        "Content-Type": safeBlobContentType(blob.mimeType),
        ETag: `"${blob.sha256}"`,
        "Cache-Control": "private, no-store",
        "Content-Disposition": "attachment",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox",
      },
    });
  });

  return app;
}
