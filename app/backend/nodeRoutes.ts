import { timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import type {
  NodeReportRequest,
  NodeSyncEvent,
  RegisterNodeRequest,
} from "../shared/remote-types";
import { UnknownDeckError } from "./domain/decks";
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
import { resolveExposedBlob } from "./domain/skill-manifest";

export type NodeRoutesOptions = {
  hubToken?: string;
  allowedTailscaleUser?: string;
  includeCore?: boolean;
};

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
  const encoder = new TextEncoder();
  return encoder.encode(
    `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`
  );
}

export function createNodeRoutes(options?: NodeRoutesOptions) {
  const app = new Hono();

  app.onError((error, c) => {
    const status =
      error instanceof ValueError
        ? 400
        : error instanceof NotFoundError || error instanceof UnknownDeckError
          ? 404
          : error instanceof AlreadyExistsError
            ? 409
            : 500;
    return c.json({ message: error.message }, status);
  });

  const authGuard = async (
    c: Parameters<Parameters<Hono["use"]>[1]>[0],
    next: Parameters<Parameters<Hono["use"]>[1]>[1]
  ) => {
    const allowedUser =
      options?.allowedTailscaleUser !== undefined
        ? options.allowedTailscaleUser
        : process.env.MY_SKILLS_HUB_TAILSCALE_USER;
    if (allowedUser) {
      const actualUser = c.req.header("Tailscale-User-Login");
      if (!actualUser || actualUser !== allowedUser) {
        return c.json({ message: "Forbidden: Tailscale user mismatch" }, 403);
      }
    }

    const expectedToken =
      options?.hubToken !== undefined
        ? options.hubToken
        : process.env.MY_SKILLS_HUB_TOKEN;
    if (expectedToken) {
      const authHeader = c.req.header("Authorization");
      const match = /^Bearer\s+(.+)$/i.exec(authHeader ?? "");
      if (!match || !safeTokenEqual(match[1] ?? "", expectedToken)) {
        return c.json({ message: "Unauthorized" }, 401);
      }
    }

    await next();
  };

  app.use("/nodes", authGuard);
  app.use("/nodes/*", authGuard);
  app.use("/blobs/*", authGuard);

  app.post("/nodes/register", async (c) => {
    const body = await c.req.json().catch(() => null);
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      throw new ValueError("Expected JSON object body");
    }
    const node = registerNode(body as RegisterNodeRequest);
    return c.json(node, 201);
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
    const id = c.req.param("id");
    const desired = getNodeDesired(id, { includeCore: options?.includeCore });
    const etag = `"${desired.revision}"`;
    if (matchesIfNoneMatch(c.req.header("If-None-Match"), etag)) {
      return new Response(null, {
        status: 304,
        headers: { ETag: etag },
      });
    }
    c.header("ETag", etag);
    return c.json(desired, 200);
  });

  app.get("/nodes/:id/events", (c) => {
    const node = getNode(c.req.param("id"));
    const signal = c.req.raw.signal;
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
            // 既にクローズ済み
          }
        };

        // 初回接続確認の heartbeat イベントを即時送信
        safeEnqueue({
          type: "heartbeat",
          nodeId: node.id,
          deck: node.deck,
          timestamp: new Date().toISOString(),
        });

        if (signal.aborted) {
          closeAll();
          return;
        }

        unsubscribe = subscribeNodeEvents((event) => {
          if (!event.nodeId || event.nodeId === node.id) {
            safeEnqueue(event);
          }
        });

        heartbeatTimer = setInterval(() => {
          safeEnqueue({
            type: "heartbeat",
            nodeId: node.id,
            deck: node.deck,
            timestamp: new Date().toISOString(),
          });
        }, 30_000);
        if (typeof heartbeatTimer.unref === "function") {
          heartbeatTimer.unref();
        }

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
  });

  app.post("/nodes/:id/report", async (c) => {
    const id = c.req.param("id");
    const body = await c.req.json().catch(() => null);
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      throw new ValueError("Expected JSON object body");
    }
    return c.json(reportNodeStatus(id, body as NodeReportRequest));
  });

  app.get("/blobs/:sha256", (c) => {
    const sha256 = c.req.param("sha256");
    const blob = resolveExposedBlob(sha256, {
      includeCore: options?.includeCore,
    });
    return new Response(new Uint8Array(blob.data), {
      status: 200,
      headers: {
        "Content-Type": blob.mimeType,
        ETag: `"${blob.sha256}"`,
        "Cache-Control": "private, max-age=31536000, immutable",
      },
    });
  });

  return app;
}
