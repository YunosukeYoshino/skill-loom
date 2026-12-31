import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import type { ApplyNodeSyncResult, FetchLike } from "./connectClient";
import {
  createSseParser,
  parseNodeSyncEvent,
  shouldTriggerSync,
  watchNode,
  type WatchEvent,
} from "./connectWatch";
import { ValueError } from "./domain/errors";
import { getNode, publishNodeEvent, registerNode } from "./domain/nodes";
import { createNodeRoutes } from "./nodeRoutes";

function sseResponseFromChunks(
  chunks: string[],
  options?: { keepOpenUntilAbort?: AbortSignal }
): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      if (!options?.keepOpenUntilAbort) {
        controller.close();
        return;
      }
      const close = () => {
        try {
          controller.close();
        } catch {
          // Stream may already be closed.
        }
      };
      if (options.keepOpenUntilAbort.aborted) close();
      else
        options.keepOpenUntilAbort.addEventListener("abort", close, {
          once: true,
        });
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "Content-Type": "text/event-stream; charset=utf-8" },
  });
}

function fakeSyncResult(revision: string): ApplyNodeSyncResult {
  return {
    plan: {
      nodeId: "front-pc",
      revision,
      toInstall: [],
      toUpdate: [],
      toRemove: [],
      drifted: [],
      unchanged: ["alpha"],
    },
    applied: false,
    reportSent: true,
  };
}

describe("connectWatch SSE parser & filter", () => {
  it("parses fragmented chunks, CRLF, comments, and multi-line data", () => {
    const frames: Array<{ eventType: string; data: string }> = [];
    const parser = createSseParser((frame) => frames.push(frame));

    parser.push(": keep-alive comment\r\n");
    parser.push('event: deck-updated\r\ndata: {"type":"deck-');
    parser.push(
      'updated","nodeId":"front-pc","timestamp":"2026-01-01T00:00:00Z"}\r\n\r\n'
    );
    parser.push("data: line1\ndata: line2\n\n");
    parser.finish();

    expect(frames).toHaveLength(2);
    expect(frames[0]!.eventType).toBe("deck-updated");
    expect(parseNodeSyncEvent(frames[0]!.data)?.type).toBe("deck-updated");
    expect(frames[1]!.data).toBe("line1\nline2");
    expect(parseNodeSyncEvent("not-json")).toBeNull();
  });

  it("rejects SSE frames exceeding the buffer size cap including repeated empty data lines", () => {
    const parser = createSseParser(() => undefined);
    const oversized = "x".repeat(1024 * 1024 + 16);
    expect(() => parser.push(oversized)).toThrow(ValueError);

    const emptyDataParser = createSseParser(() => undefined);
    const chunk = "data:\n".repeat(8192);
    expect(() => {
      for (let i = 0; i < 129; i += 1) {
        emptyDataParser.push(chunk);
      }
    }).toThrow(ValueError);
  });

  it("triggers sync only for deck-updated and node-registered matching the node or broadcast", () => {
    const ts = "2026-01-01T00:00:00Z";
    expect(
      shouldTriggerSync(
        { type: "deck-updated", nodeId: "front-pc", timestamp: ts },
        "front-pc"
      )
    ).toBe(true);
    expect(
      shouldTriggerSync(
        { type: "deck-updated", deck: "laptop", timestamp: ts },
        "front-pc"
      )
    ).toBe(true);
    expect(
      shouldTriggerSync(
        { type: "node-registered", nodeId: "front-pc", timestamp: ts },
        "front-pc"
      )
    ).toBe(true);
    expect(
      shouldTriggerSync(
        { type: "deck-updated", nodeId: "other-pc", timestamp: ts },
        "front-pc"
      )
    ).toBe(false);
    expect(
      shouldTriggerSync(
        { type: "heartbeat", nodeId: "front-pc", timestamp: ts },
        "front-pc"
      )
    ).toBe(false);
    expect(
      shouldTriggerSync(
        { type: "node-reported", nodeId: "front-pc", timestamp: ts },
        "front-pc"
      )
    ).toBe(false);
  });
});

describe("watchNode integration & resilience", () => {
  let catalogRoot: string;
  let nodesRoot: string;
  let targetDir: string;
  let trashRoot: string;
  let prevCatalogDir: string | undefined;
  let prevExplicit: string | undefined;
  let prevNodesDir: string | undefined;
  let prevToken: string | undefined;
  let prevTsUser: string | undefined;
  let prevTrashBin: string | undefined;

  const HUB_URL = "http://hub.internal";

  beforeEach(() => {
    catalogRoot = mkdtempSync(join(tmpdir(), "skill-loom-watch-catalog-"));
    nodesRoot = mkdtempSync(join(tmpdir(), "skill-loom-watch-nodes-"));
    targetDir = mkdtempSync(join(tmpdir(), "skill-loom-watch-target-"));
    trashRoot = mkdtempSync(join(tmpdir(), "skill-loom-watch-trash-"));

    prevCatalogDir = process.env.MY_SKILLS_CATALOG_DIR;
    prevExplicit = process.env.MY_SKILLS_CATALOG_EXPLICIT;
    prevNodesDir = process.env.MY_SKILLS_NODES_DIR;
    prevToken = process.env.MY_SKILLS_HUB_TOKEN;
    prevTsUser = process.env.MY_SKILLS_HUB_TAILSCALE_USER;
    prevTrashBin = process.env.MY_SKILLS_TRASH_BIN;

    const trashStubPath = join(trashRoot, "trash-stub");
    const trashedDir = join(trashRoot, "items");
    mkdirSync(trashedDir, { recursive: true });
    writeFileSync(
      trashStubPath,
      `#!/usr/bin/env bash\nset -euo pipefail\nfor path in "$@"; do mv -- "$path" "${trashedDir}/$(basename "$path")"; done\n`
    );
    chmodSync(trashStubPath, 0o755);

    process.env.MY_SKILLS_CATALOG_DIR = catalogRoot;
    process.env.MY_SKILLS_CATALOG_EXPLICIT = "1";
    process.env.MY_SKILLS_NODES_DIR = nodesRoot;
    process.env.MY_SKILLS_TRASH_BIN = trashStubPath;
    delete process.env.MY_SKILLS_HUB_TOKEN;
    delete process.env.MY_SKILLS_HUB_TAILSCALE_USER;

    mkdirSync(join(catalogRoot, "skills/core/alpha"), { recursive: true });
    mkdirSync(join(catalogRoot, "skills/core/beta"), { recursive: true });
    mkdirSync(join(catalogRoot, "project-decks"), { recursive: true });
    mkdirSync(join(catalogRoot, "shared-decks"), { recursive: true });

    writeFileSync(
      join(catalogRoot, "skills/core/alpha/SKILL.md"),
      "---\nname: alpha\ndescription: Alpha skill\n---\n# Alpha\n"
    );
    writeFileSync(
      join(catalogRoot, "skills/core/beta/SKILL.md"),
      "---\nname: beta\ndescription: Beta skill\n---\n# Beta\n"
    );
    writeFileSync(
      join(catalogRoot, "skills.lock.json"),
      JSON.stringify(
        {
          version: 1,
          custom: {
            repo: "example/catalog",
            skills: {
              alpha: { repoPath: "skills/core/alpha", category: "core" },
              beta: { repoPath: "skills/core/beta", category: "core" },
            },
          },
          external: {},
          vendor: {},
        },
        null,
        2
      )
    );
    writeFileSync(
      join(catalogRoot, "project-decks/workstation.json"),
      JSON.stringify({ name: "workstation", skills: ["alpha"] })
    );
    writeFileSync(
      join(catalogRoot, "project-decks/server-bot.json"),
      JSON.stringify({ name: "server-bot", skills: ["beta"] })
    );

    registerNode({
      id: "front-pc",
      name: "Front PC",
      kind: "local-machine",
      deck: "workstation",
    });
  });

  afterEach(() => {
    if (prevCatalogDir === undefined) delete process.env.MY_SKILLS_CATALOG_DIR;
    else process.env.MY_SKILLS_CATALOG_DIR = prevCatalogDir;
    if (prevExplicit === undefined)
      delete process.env.MY_SKILLS_CATALOG_EXPLICIT;
    else process.env.MY_SKILLS_CATALOG_EXPLICIT = prevExplicit;
    if (prevNodesDir === undefined) delete process.env.MY_SKILLS_NODES_DIR;
    else process.env.MY_SKILLS_NODES_DIR = prevNodesDir;
    if (prevToken === undefined) delete process.env.MY_SKILLS_HUB_TOKEN;
    else process.env.MY_SKILLS_HUB_TOKEN = prevToken;
    if (prevTsUser === undefined)
      delete process.env.MY_SKILLS_HUB_TAILSCALE_USER;
    else process.env.MY_SKILLS_HUB_TAILSCALE_USER = prevTsUser;
    if (prevTrashBin === undefined) delete process.env.MY_SKILLS_TRASH_BIN;
    else process.env.MY_SKILLS_TRASH_BIN = prevTrashBin;

    rmSync(catalogRoot, { recursive: true, force: true });
    rmSync(nodesRoot, { recursive: true, force: true });
    rmSync(targetDir, { recursive: true, force: true });
    rmSync(trashRoot, { recursive: true, force: true });
  });

  it("reconciles on startup and auto-applies deck switch pushed over Hub SSE", async () => {
    const app = new Hono();
    app.route("/api", createNodeRoutes({ hubToken: "watch-secret" }));

    const controller = new AbortController();
    const events: WatchEvent[] = [];

    let resolveConnected!: () => void;
    const connectedReady = new Promise<void>((r) => {
      resolveConnected = r;
    });

    let resolveSseSync!: () => void;
    const sseSyncDone = new Promise<void>((r) => {
      resolveSseSync = r;
    });

    const watchPromise = watchNode({
      hubUrl: HUB_URL,
      nodeId: "front-pc",
      targetDir,
      token: "watch-secret",
      fallbackIntervalMs: 0,
      signal: controller.signal,
      fetchImpl: app.fetch,
      onEvent: (event) => {
        events.push(event);
        if (event.type === "connected") resolveConnected();
        if (event.type === "sync-complete" && event.trigger === "sse") {
          resolveSseSync();
        }
      },
    });

    await connectedReady;
    expect(existsSync(join(targetDir, "alpha/SKILL.md"))).toBe(true);
    expect(existsSync(join(targetDir, "beta/SKILL.md"))).toBe(false);

    const switchRes = await app.request("/api/nodes/front-pc/deck", {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer watch-secret",
      },
      body: JSON.stringify({ deck: "server-bot" }),
    });
    expect(switchRes.status).toBe(200);

    await sseSyncDone;
    controller.abort();
    await watchPromise;

    expect(existsSync(join(targetDir, "alpha"))).toBe(false);
    expect(readFileSync(join(targetDir, "beta/SKILL.md"), "utf-8")).toContain(
      "# Beta"
    );
    expect(getNode("front-pc").appliedSkills).toEqual(["beta"]);

    const triggers = events
      .filter((e) => e.type === "sync-complete")
      .map((e) => e.trigger);
    expect(triggers).toEqual(["startup", "reconnect", "sse"]);
    expect(events.at(-1)?.type).toBe("stopped");
  });

  it("applies exponential backoff on failures, resets after valid SSE event, and triggers reconnect catch-up sync", async () => {
    const events: WatchEvent[] = [];
    let fetchCalls = 0;

    const flakyFetch: FetchLike = async (req: Request) => {
      fetchCalls += 1;
      expect(req.headers.get("Authorization")).toBe("Bearer tok");
      if (fetchCalls <= 2) {
        return new Response("Service Unavailable", { status: 503 });
      }
      if (fetchCalls === 3) {
        return sseResponseFromChunks([
          `event: heartbeat\ndata: ${JSON.stringify({ type: "heartbeat", nodeId: "front-pc", timestamp: "2026-01-01T00:00:00Z" })}\n\n`,
        ]);
      }
      return new Response("Unexpected HTML", {
        status: 200,
        headers: { "Content-Type": "text/html" },
      });
    };

    const sseSleeps: number[] = [];
    let syncCalls = 0;
    await watchNode({
      hubUrl: HUB_URL,
      nodeId: "front-pc",
      targetDir,
      token: "tok",
      fallbackIntervalMs: 0,
      backoffBaseMs: 100,
      backoffMaxMs: 500,
      maxReconnects: 3,
      fetchImpl: flakyFetch,
      sleep: async (ms, signal) => {
        if (signal?.aborted) return;
        sseSleeps.push(ms);
      },
      syncFn: async () => {
        syncCalls += 1;
        if (syncCalls === 1) throw new Error("transient startup failure");
        return fakeSyncResult("rev-reconnect");
      },
      onEvent: (event) => events.push(event),
    });

    expect(
      events.filter((e) => e.type === "disconnected").map((e) => e.retryInMs)
    ).toEqual([100, 200, 100]);
    expect(sseSleeps.length).toBeGreaterThanOrEqual(3);
    expect(
      events.some((e) => e.type === "sync-error" && e.trigger === "startup")
    ).toBe(true);
    expect(
      events.some(
        (e) => e.type === "sync-complete" && e.trigger === "reconnect"
      )
    ).toBe(true);
    expect(events.at(-1)?.type).toBe("stopped");
  });

  it("serializes and coalesces bursty SSE events into one trailing sync without overlap", async () => {
    const controller = new AbortController();
    let inFlight = 0;
    let maxConcurrent = 0;
    let syncCount = 0;
    let releaseSseSync!: () => void;
    let sseSyncStarted!: () => void;
    const sseStartedPromise = new Promise<void>((r) => {
      sseSyncStarted = r;
    });

    const ssePayload = [1, 2, 3]
      .map(
        (n) =>
          `event: deck-updated\ndata: ${JSON.stringify({
            type: "deck-updated",
            nodeId: "front-pc",
            revision: `rev-${n}`,
            timestamp: "2026-01-01T00:00:00Z",
          })}\n\n`
      )
      .join("");

    let resolveTrailing!: () => void;
    const trailingDone = new Promise<void>((r) => {
      resolveTrailing = r;
    });

    const watchPromise = watchNode({
      hubUrl: HUB_URL,
      nodeId: "front-pc",
      targetDir,
      fallbackIntervalMs: 0,
      signal: controller.signal,
      fetchImpl: async (req: Request) =>
        sseResponseFromChunks([ssePayload], { keepOpenUntilAbort: req.signal }),
      syncFn: async () => {
        syncCount += 1;
        inFlight += 1;
        maxConcurrent = Math.max(maxConcurrent, inFlight);
        try {
          if (syncCount === 2) {
            sseSyncStarted();
            await new Promise<void>((r) => {
              releaseSseSync = r;
            });
          }
          return fakeSyncResult(`rev-${syncCount}`);
        } finally {
          inFlight -= 1;
        }
      },
      onEvent: (event) => {
        if (event.type === "sync-complete" && syncCount === 3) {
          resolveTrailing();
        }
      },
    });

    await sseStartedPromise;
    await new Promise((r) => setTimeout(r, 10));
    releaseSseSync();
    await trailingDone;

    controller.abort();
    await watchPromise;

    expect(maxConcurrent).toBe(1);
    expect(syncCount).toBe(3);
  });

  it("triggers periodic fallback sync when fallbackIntervalMs is positive and cleans up on abort", async () => {
    const app = new Hono();
    app.route("/api", createNodeRoutes());
    const controller = new AbortController();
    const triggers: string[] = [];

    let resolveInterval!: () => void;
    const intervalDone = new Promise<void>((r) => {
      resolveInterval = r;
    });

    const watchPromise = watchNode({
      hubUrl: HUB_URL,
      nodeId: "front-pc",
      targetDir,
      fallbackIntervalMs: 25,
      signal: controller.signal,
      fetchImpl: app.fetch,
      syncFn: async () => fakeSyncResult("rev-interval"),
      onEvent: (event) => {
        if (event.type === "sync-complete") {
          triggers.push(event.trigger);
          if (event.trigger === "interval") resolveInterval();
        }
      },
    });

    await intervalDone;
    controller.abort();
    await watchPromise;

    expect(triggers).toContain("startup");
    expect(triggers).toContain("interval");
  });

  it("reacts to broadcast deck-updated events without nodeId", async () => {
    const app = new Hono();
    app.route("/api", createNodeRoutes());
    const controller = new AbortController();

    let resolveConnected!: () => void;
    const connectedReady = new Promise<void>((r) => {
      resolveConnected = r;
    });
    let resolveBroadcastSync!: () => void;
    const broadcastSyncDone = new Promise<void>((r) => {
      resolveBroadcastSync = r;
    });

    const watchPromise = watchNode({
      hubUrl: HUB_URL,
      nodeId: "front-pc",
      targetDir,
      fallbackIntervalMs: 0,
      signal: controller.signal,
      fetchImpl: app.fetch,
      syncFn: async () => fakeSyncResult("rev-broadcast"),
      onEvent: (event) => {
        if (event.type === "connected") resolveConnected();
        if (event.type === "sync-complete" && event.trigger === "sse") {
          resolveBroadcastSync();
        }
      },
    });

    await connectedReady;
    publishNodeEvent({
      type: "deck-updated",
      deck: "workstation",
      timestamp: new Date().toISOString(),
    });

    await broadcastSyncDone;
    controller.abort();
    await watchPromise;
  });

  it("recovers on first SSE connect when startup sync failed and cancels streams that ignore Request.signal", async () => {
    const controller = new AbortController();
    const triggers: string[] = [];
    let syncCalls = 0;

    let resolveRecovered!: () => void;
    const recoveredReady = new Promise<void>((r) => {
      resolveRecovered = r;
    });

    const streamIgnoringRequestSignal: FetchLike = async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(streamController) {
            streamController.enqueue(
              new TextEncoder().encode(
                `event: heartbeat\ndata: ${JSON.stringify({
                  type: "heartbeat",
                  nodeId: "front-pc",
                  timestamp: "2026-01-01T00:00:00Z",
                })}\n\n`
              )
            );
          },
        }),
        {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        }
      );

    const watchPromise = watchNode({
      hubUrl: HUB_URL,
      nodeId: "front-pc",
      targetDir,
      fallbackIntervalMs: 0,
      signal: controller.signal,
      fetchImpl: streamIgnoringRequestSignal,
      syncFn: async () => {
        syncCalls += 1;
        if (syncCalls === 1) throw new Error("hub offline during startup");
        return fakeSyncResult("rev-recovered");
      },
      onEvent: (event) => {
        if (event.type === "sync-complete") {
          triggers.push(event.trigger);
          resolveRecovered();
        }
      },
    });

    await recoveredReady;
    controller.abort();
    await watchPromise;

    expect(triggers).toEqual(["reconnect"]);
  });

  it("retries failed SSE sync with bounded backoff and aborts hanging sync HTTP requests on stop", async () => {
    const controller = new AbortController();
    const triggers: string[] = [];
    let syncAttempts = 0;
    let resolveRetried!: () => void;
    const retriedReady = new Promise<void>((r) => {
      resolveRetried = r;
    });

    const watchPromise = watchNode({
      hubUrl: HUB_URL,
      nodeId: "front-pc",
      targetDir,
      fallbackIntervalMs: 0,
      backoffBaseMs: 5,
      backoffMaxMs: 20,
      signal: controller.signal,
      fetchImpl: async (req: Request) =>
        sseResponseFromChunks(
          [
            `event: deck-updated\ndata: ${JSON.stringify({
              type: "deck-updated",
              nodeId: "front-pc",
              timestamp: "2026-01-01T00:00:00Z",
            })}\n\n`,
          ],
          { keepOpenUntilAbort: req.signal }
        ),
      syncFn: async (opts) => {
        expect(opts.signal).toBe(controller.signal);
        syncAttempts += 1;
        if (syncAttempts === 2 || syncAttempts === 3) {
          throw new Error("transient sse sync failure");
        }
        return fakeSyncResult(`rev-${syncAttempts}`);
      },
      onEvent: (event) => {
        if (event.type === "sync-complete") {
          triggers.push(event.trigger);
          if (event.trigger === "retry") resolveRetried();
        }
      },
    });

    await retriedReady;
    controller.abort();
    await watchPromise;

    expect(triggers).toContain("retry");

    const stopController = new AbortController();
    let sawAbortableDesired = false;
    const hangingFetch: FetchLike = (req: Request) =>
      new Promise<Response>((_resolve, reject) => {
        sawAbortableDesired = true;
        req.signal.addEventListener(
          "abort",
          () => reject(new Error("aborted")),
          { once: true }
        );
      });

    const stopWatch = watchNode({
      hubUrl: HUB_URL,
      nodeId: "front-pc",
      targetDir,
      fallbackIntervalMs: 0,
      signal: stopController.signal,
      fetchImpl: hangingFetch,
    });
    await new Promise((r) => setTimeout(r, 15));
    stopController.abort();
    await stopWatch;
    expect(sawAbortableDesired).toBe(true);
  });
});
