import type { NodeSyncEvent } from "../shared/remote-types";
import {
  applyNodeSync,
  type ApplyNodeSyncOptions,
  type ApplyNodeSyncResult,
  type FetchLike,
} from "./connectClient";
import { ValueError } from "./domain/errors";
import { assertNodeId } from "./domain/nodes";

export type WatchSyncTrigger =
  | "startup"
  | "sse"
  | "reconnect"
  | "interval"
  | "retry";

export type WatchEvent =
  | {
      type: "connected";
      nodeId: string;
      attempt: number;
      timestamp: string;
    }
  | {
      type: "sync-complete";
      nodeId: string;
      trigger: WatchSyncTrigger;
      result: ApplyNodeSyncResult;
      timestamp: string;
    }
  | {
      type: "sync-error";
      nodeId: string;
      trigger: WatchSyncTrigger;
      error: string;
      timestamp: string;
    }
  | {
      type: "disconnected";
      nodeId: string;
      reason: string;
      retryInMs: number;
      timestamp: string;
    }
  | {
      type: "stopped";
      nodeId: string;
      timestamp: string;
    };

export type WatchNodeOptions = {
  hubUrl: string;
  nodeId: string;
  targetDir: string;
  token?: string;
  force?: boolean;
  dryRun?: boolean;
  fallbackIntervalMs?: number;
  backoffBaseMs?: number;
  backoffMaxMs?: number;
  maxReconnects?: number;
  signal?: AbortSignal;
  fetchImpl?: FetchLike;
  syncFn?: (options: ApplyNodeSyncOptions) => Promise<ApplyNodeSyncResult>;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  onEvent?: (event: WatchEvent) => void;
};

type SseFrame = {
  eventType: string;
  data: string;
};

type SseSessionResult = {
  connected: boolean;
  reason: string;
};

const DEFAULT_FALLBACK_INTERVAL_MS = 300_000;
const DEFAULT_BACKOFF_BASE_MS = 1_000;
const DEFAULT_BACKOFF_MAX_MS = 30_000;
const MAX_SSE_BUFFER_BYTES = 1024 * 1024;
const SYNC_TRIGGER_EVENTS: ReadonlySet<string> = new Set([
  "deck-updated",
  "node-registered",
]);

function nowIso(): string {
  return new Date().toISOString();
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function computeBackoffMs(
  failures: number,
  baseMs: number,
  maxMs: number
): number {
  const exponent = Math.max(0, failures - 1);
  return Math.min(maxMs, baseMs * 2 ** Math.min(exponent, 20));
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function parseSseFieldValue(line: string, prefixLength: number): string {
  const raw = line.slice(prefixLength);
  return raw.startsWith(" ") ? raw.slice(1) : raw;
}

export function createSseParser(onFrame: (frame: SseFrame) => void) {
  let remainder = "";
  let eventType = "message";
  let dataLines: string[] = [];
  let bufferedBytes = 0;

  const flushFrame = () => {
    if (dataLines.length === 0) {
      eventType = "message";
      return;
    }
    const frame: SseFrame = {
      eventType,
      data: dataLines.join("\n"),
    };
    eventType = "message";
    dataLines = [];
    bufferedBytes = 0;
    onFrame(frame);
  };

  const processLine = (rawLine: string) => {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (line === "") {
      flushFrame();
      return;
    }
    if (line.startsWith(":")) return;
    if (line.startsWith("event:")) {
      eventType = parseSseFieldValue(line, "event:".length) || "message";
      return;
    }
    if (line.startsWith("data:")) {
      const value = parseSseFieldValue(line, "data:".length);
      bufferedBytes += value.length + 1;
      if (bufferedBytes > MAX_SSE_BUFFER_BYTES) {
        throw new ValueError("SSE event payload exceeded size limit");
      }
      dataLines.push(value);
    }
  };

  return {
    push(chunk: string): void {
      remainder += chunk;
      if (remainder.length > MAX_SSE_BUFFER_BYTES) {
        throw new ValueError("SSE stream line buffer exceeded size limit");
      }
      let newlineIndex = remainder.indexOf("\n");
      while (newlineIndex !== -1) {
        processLine(remainder.slice(0, newlineIndex));
        remainder = remainder.slice(newlineIndex + 1);
        newlineIndex = remainder.indexOf("\n");
      }
    },
    finish(): void {
      if (remainder.length > 0) {
        processLine(remainder);
        remainder = "";
      }
      flushFrame();
    },
  };
}

export function parseNodeSyncEvent(data: string): NodeSyncEvent | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  const record = parsed as Record<string, unknown>;
  if (typeof record.type !== "string" || typeof record.timestamp !== "string") {
    return null;
  }
  if (record.nodeId !== undefined && typeof record.nodeId !== "string") {
    return null;
  }
  return record as NodeSyncEvent;
}

export function shouldTriggerSync(
  event: NodeSyncEvent,
  nodeId: string
): boolean {
  if (event.nodeId !== undefined && event.nodeId !== nodeId) return false;
  return SYNC_TRIGGER_EVENTS.has(event.type);
}

function createSyncCoordinator(params: {
  syncOptions: ApplyNodeSyncOptions;
  syncFn: (options: ApplyNodeSyncOptions) => Promise<ApplyNodeSyncResult>;
  backoffBaseMs: number;
  backoffMaxMs: number;
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  signal?: AbortSignal;
  emit: (event: WatchEvent) => void;
}) {
  let activeRun: Promise<void> | null = null;
  let pendingTrigger: WatchSyncTrigger | null = null;
  let consecutiveSyncErrors = 0;
  let retryController: AbortController | null = null;

  const cancelRetry = () => {
    retryController?.abort();
    retryController = null;
  };

  const scheduleRetry = () => {
    if (params.signal?.aborted) return;
    cancelRetry();
    consecutiveSyncErrors += 1;
    const delayMs = computeBackoffMs(
      consecutiveSyncErrors,
      params.backoffBaseMs,
      params.backoffMaxMs
    );
    const controller = new AbortController();
    retryController = controller;
    const waitSignal = params.signal
      ? AbortSignal.any([params.signal, controller.signal])
      : controller.signal;
    void params.sleep(delayMs, waitSignal).then(() => {
      if (retryController === controller) retryController = null;
      if (!waitSignal.aborted) void requestSync("retry");
    });
  };

  const runOnce = async (trigger: WatchSyncTrigger): Promise<void> => {
    cancelRetry();
    try {
      const result = await params.syncFn(params.syncOptions);
      consecutiveSyncErrors = 0;
      params.emit({
        type: "sync-complete",
        nodeId: params.syncOptions.nodeId,
        trigger,
        result,
        timestamp: nowIso(),
      });
    } catch (error) {
      params.emit({
        type: "sync-error",
        nodeId: params.syncOptions.nodeId,
        trigger,
        error: errorMessage(error),
        timestamp: nowIso(),
      });
      scheduleRetry();
    }
  };

  const runLoop = async (initialTrigger: WatchSyncTrigger): Promise<void> => {
    let nextTrigger: WatchSyncTrigger | null = initialTrigger;
    while (nextTrigger !== null && !params.signal?.aborted) {
      const trigger = nextTrigger;
      nextTrigger = null;
      await runOnce(trigger);
      if (pendingTrigger !== null && !params.signal?.aborted) {
        nextTrigger = pendingTrigger;
        pendingTrigger = null;
      }
    }
  };

  const startRun = (trigger: WatchSyncTrigger): Promise<void> => {
    const run = runLoop(trigger).finally(() => {
      activeRun = null;
      const next = pendingTrigger;
      pendingTrigger = null;
      return next !== null && !params.signal?.aborted
        ? startRun(next)
        : undefined;
    });
    activeRun = run;
    return run;
  };

  const requestSync = (trigger: WatchSyncTrigger): Promise<void> => {
    if (params.signal?.aborted) return Promise.resolve();
    cancelRetry();
    if (activeRun !== null) {
      pendingTrigger = trigger;
      return activeRun;
    }
    return startRun(trigger);
  };

  return {
    requestSync,
    dispose(): void {
      cancelRetry();
    },
    drain(): Promise<void> {
      return activeRun ?? Promise.resolve();
    },
  };
}

function buildSseRequest(
  baseUrl: string,
  nodeId: string,
  token: string | undefined,
  signal: AbortSignal | undefined
): Request {
  const headers = new Headers({ Accept: "text/event-stream" });
  if (token) headers.set("Authorization", `Bearer ${token}`);
  return new Request(
    `${baseUrl}/api/nodes/${encodeURIComponent(nodeId)}/events`,
    {
      method: "GET",
      headers,
      signal,
    }
  );
}

async function readSseBody(
  body: ReadableStream<Uint8Array>,
  onEvent: (event: NodeSyncEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const parser = createSseParser((frame) => {
    const event = parseNodeSyncEvent(frame.data);
    if (event) onEvent(event);
  });

  const onAbort = () => {
    void reader.cancel().catch(() => undefined);
  };
  if (signal?.aborted) {
    onAbort();
    reader.releaseLock();
    return;
  }
  signal?.addEventListener("abort", onAbort, { once: true });

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parser.push(decoder.decode(value, { stream: true }));
    }
    const tail = decoder.decode();
    if (tail) parser.push(tail);
    parser.finish();
  } finally {
    signal?.removeEventListener("abort", onAbort);
    try {
      await reader.cancel();
    } catch {
      // Ignore cancel errors on already-closed streams.
    }
    reader.releaseLock();
  }
}

async function consumeSseSession(params: {
  baseUrl: string;
  nodeId: string;
  token?: string;
  fetchFn: FetchLike;
  signal?: AbortSignal;
  onConnected: () => void;
  onSyncEvent: (event: NodeSyncEvent) => void;
}): Promise<SseSessionResult> {
  let response: Response;
  try {
    response = await params.fetchFn(
      buildSseRequest(
        params.baseUrl,
        params.nodeId,
        params.token,
        params.signal
      )
    );
  } catch (error) {
    return { connected: false, reason: errorMessage(error) };
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    return { connected: false, reason: `HTTP ${response.status}` };
  }
  if (
    !contentType.toLowerCase().includes("text/event-stream") ||
    !response.body
  ) {
    await response.body?.cancel().catch(() => undefined);
    return {
      connected: false,
      reason: `Unexpected SSE content-type: ${contentType || "(missing)"}`,
    };
  }

  params.onConnected();
  try {
    await readSseBody(response.body, params.onSyncEvent, params.signal);
    return { connected: true, reason: "SSE stream closed by server" };
  } catch (error) {
    return { connected: true, reason: errorMessage(error) };
  }
}

function startFallbackTimer(
  intervalMs: number,
  onTick: () => void
): ReturnType<typeof setInterval> | undefined {
  if (intervalMs <= 0) return undefined;
  const timer = setInterval(onTick, intervalMs);
  if (typeof timer.unref === "function") timer.unref();
  return timer;
}

export async function watchNode(options: WatchNodeOptions): Promise<void> {
  assertNodeId(options.nodeId);
  const baseUrl = options.hubUrl.replace(/\/+$/, "");
  const fetchFn: FetchLike = options.fetchImpl ?? fetch;
  const syncFn = options.syncFn ?? applyNodeSync;
  const sleep = options.sleep ?? abortableSleep;
  const backoffBaseMs = options.backoffBaseMs ?? DEFAULT_BACKOFF_BASE_MS;
  const backoffMaxMs = options.backoffMaxMs ?? DEFAULT_BACKOFF_MAX_MS;
  const fallbackIntervalMs =
    options.fallbackIntervalMs ?? DEFAULT_FALLBACK_INTERVAL_MS;
  const emit = (event: WatchEvent) => options.onEvent?.(event);

  const coordinator = createSyncCoordinator({
    syncOptions: {
      hubUrl: baseUrl,
      nodeId: options.nodeId,
      targetDir: options.targetDir,
      token: options.token,
      force: options.force,
      dryRun: options.dryRun,
      signal: options.signal,
      fetchImpl: fetchFn,
    },
    syncFn,
    backoffBaseMs,
    backoffMaxMs,
    sleep,
    signal: options.signal,
    emit,
  });

  const fallbackTimer = startFallbackTimer(fallbackIntervalMs, () => {
    void coordinator.requestSync("interval");
  });

  let attempt = 0;
  let consecutiveFailures = 0;
  let reconnectCount = 0;

  try {
    await coordinator.requestSync("startup");

    while (!options.signal?.aborted) {
      attempt += 1;
      const currentAttempt = attempt;
      const session = await consumeSseSession({
        baseUrl,
        nodeId: options.nodeId,
        token: options.token,
        fetchFn,
        signal: options.signal,
        onConnected: () => {
          emit({
            type: "connected",
            nodeId: options.nodeId,
            attempt: currentAttempt,
            timestamp: nowIso(),
          });
          void coordinator.requestSync("reconnect");
        },
        onSyncEvent: (event) => {
          consecutiveFailures = 0;
          if (shouldTriggerSync(event, options.nodeId)) {
            void coordinator.requestSync("sse");
          }
        },
      });

      if (options.signal?.aborted) break;
      if (
        options.maxReconnects !== undefined &&
        reconnectCount >= options.maxReconnects
      ) {
        break;
      }

      reconnectCount += 1;
      consecutiveFailures += 1;
      const retryInMs = computeBackoffMs(
        consecutiveFailures,
        backoffBaseMs,
        backoffMaxMs
      );
      emit({
        type: "disconnected",
        nodeId: options.nodeId,
        reason: session.reason,
        retryInMs,
        timestamp: nowIso(),
      });
      await sleep(retryInMs, options.signal);
    }
  } finally {
    if (fallbackTimer !== undefined) clearInterval(fallbackTimer);
    coordinator.dispose();
    await coordinator.drain();
    emit({
      type: "stopped",
      nodeId: options.nodeId,
      timestamp: nowIso(),
    });
  }
}
