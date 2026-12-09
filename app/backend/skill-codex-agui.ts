import {
  EventType,
  type BaseEvent,
  type Interrupt,
  type Message,
  type RunAgentInput,
} from "@ag-ui/core";
import type { SkillCodexState } from "../shared/skill-workspace-types";
import { ValueError } from "./domain/errors";
import type {
  SkillCodexEvent,
  SkillCodexSession,
} from "./infrastructure/skill-codex";

type Decision = "accept" | "decline";
type CodexRunSession = Pick<
  SkillCodexSession,
  "state" | "subscribe" | "approve"
>;
/** What a run asks of Codex before it streams the session. */
export type CodexRunRequest =
  | { kind: "attach" }
  | { kind: "start"; prompt: string }
  | { kind: "resume"; decisions: Decisions };
type Decisions = Array<{ id: string; decision: Decision }>;

export const approvalInterruptReason = "skill_loom.codex_approval";

function messageId(index: number): string {
  return `codex-${index}`;
}

export function parseCodexRun(body: unknown): {
  input: RunAgentInput;
  request: CodexRunRequest;
} {
  const input = runInput(body);
  if (input.resume?.length) {
    const decisions = input.resume.map((entry) => {
      const decision =
        entry.status === "cancelled" ? "decline" : entry.payload?.decision;
      if (decision !== "accept" && decision !== "decline")
        throw new ValueError("Invalid approval decision");
      return { id: entry.interruptId, decision: decision as Decision };
    });
    return { input, request: { kind: "resume", decisions } };
  }
  const last = input.messages.at(-1);
  if (last?.role !== "user") return { input, request: { kind: "attach" } };
  const prompt = typeof last.content === "string" ? last.content : "";
  if (!prompt.trim() || prompt.length > 100_000)
    throw new ValueError("A prompt up to 100,000 characters is required");
  return { input, request: { kind: "start", prompt } };
}

type Json = Record<string, unknown>;
const record = (value: unknown): value is Json =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const validMessage = (value: unknown) =>
  record(value) &&
  typeof value.id === "string" &&
  typeof value.role === "string";
const validResume = (value: unknown) =>
  record(value) &&
  typeof value.interruptId === "string" &&
  ["resolved", "cancelled"].includes(value.status as string);
const list = (value: unknown, valid: (item: unknown) => boolean) =>
  Array.isArray(value) && value.every(valid);
const runInputChecks: Array<(body: Json) => boolean> = [
  (body) => typeof body.threadId === "string",
  (body) => typeof body.runId === "string",
  (body) => list(body.messages, validMessage),
  (body) => body.resume === undefined || list(body.resume, validResume),
];

function runInput(body: unknown): RunAgentInput {
  if (!record(body) || !runInputChecks.every((check) => check(body)))
    throw new ValueError("Invalid AG-UI run input");
  return { tools: [], context: [], ...body } as unknown as RunAgentInput;
}

function messages(state: SkillCodexState): Message[] {
  return state.messages.map(({ role, text }, index) => ({
    id: messageId(index),
    role,
    content: text,
  }));
}

function interrupts(state: SkillCodexState): Interrupt[] {
  return state.approvals.map((approval) => ({
    id: String(approval.id),
    reason: approvalInterruptReason,
    message: approval.title,
    metadata: { detail: approval.detail },
    responseSchema: {
      type: "object",
      required: ["decision"],
      properties: { decision: { enum: ["accept", "decline"] } },
    },
  }));
}

function approvalId(state: SkillCodexState, id: string): string | number {
  return (
    state.approvals.find((approval) => String(approval.id) === id)?.id ?? id
  );
}

/**
 * Streams one AG-UI run over a Codex session. The session keeps owning the
 * conversation and approvals; a run ends when Codex settles (idle/failed) or
 * waits for approval, which becomes an AG-UI interrupt resumed by the next run.
 */
export function streamCodexRun(
  session: CodexRunSession,
  input: RunAgentInput,
  request: CodexRunRequest,
  start: (prompt: string) => Promise<unknown>,
  signal: AbortSignal
): Response {
  const encoder = new TextEncoder();
  const { threadId, runId } = input;
  let unsubscribe = () => {};
  let finished = false;
  // Resume answers every interrupt before the run may end on the next one.
  let answering = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const open = new Set<number>();
      let sent = messages(session.state());
      let status = "";
      const send = (event: BaseEvent) => {
        if (!finished)
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify(event)}\n\n`)
          );
      };
      const close = () => {
        if (finished) return;
        finished = true;
        unsubscribe();
        controller.close();
      };
      const closeMessage = (index: number) => {
        if (!open.delete(index)) return;
        send({
          type: EventType.TEXT_MESSAGE_END,
          messageId: messageId(index),
        } as BaseEvent);
      };
      const syncMessages = (state: SkillCodexState) => {
        const current = messages(state);
        if (JSON.stringify(current) === JSON.stringify(sent)) return;
        sent = current;
        send({
          type: EventType.MESSAGES_SNAPSHOT,
          messages: current,
        } as BaseEvent);
      };
      const settle = () => {
        const state = session.state();
        if (state.status !== status) {
          status = state.status;
          send({
            type: EventType.STATE_SNAPSHOT,
            snapshot: { status: state.status, threadId: state.threadId },
          } as BaseEvent);
        }
        if (["running", "starting"].includes(state.status)) {
          if (!open.size) syncMessages(state);
          return;
        }
        for (const index of [...open]) closeMessage(index);
        syncMessages(state);
        if (state.status === "failed")
          send({
            type: EventType.RUN_ERROR,
            message: state.error ?? "Codex turn failed",
          } as BaseEvent);
        else
          send({
            type: EventType.RUN_FINISHED,
            threadId,
            runId,
            ...(state.status === "approval"
              ? {
                  outcome: { type: "interrupt", interrupts: interrupts(state) },
                }
              : { outcome: { type: "success" } }),
          } as BaseEvent);
        close();
      };
      const receive = (event: SkillCodexEvent) => {
        if (finished) return;
        if (event.type === "assistantDelta") {
          const id = messageId(event.index);
          if (!open.has(event.index)) {
            const before = messages(session.state()).slice(0, event.index);
            if (
              JSON.stringify(before) !==
              JSON.stringify(sent.slice(0, event.index))
            ) {
              sent = before;
              send({
                type: EventType.MESSAGES_SNAPSHOT,
                messages: before,
              } as BaseEvent);
            }
            open.add(event.index);
            sent = [
              ...sent.slice(0, event.index),
              sent[event.index] ?? { id, role: "assistant", content: "" },
            ];
            send({
              type: EventType.TEXT_MESSAGE_START,
              messageId: id,
              role: "assistant",
            } as BaseEvent);
          }
          const message = sent[event.index]!;
          sent[event.index] = {
            ...message,
            content: `${message.content ?? ""}${event.delta}`,
          } as Message;
          send({
            type: EventType.TEXT_MESSAGE_CONTENT,
            messageId: id,
            delta: event.delta,
          } as BaseEvent);
        } else if (event.type === "assistantCompleted")
          closeMessage(event.index);
        else if (!answering) settle();
      };
      const answer = async (decisions: Decisions) => {
        answering = true;
        try {
          for (const { id, decision } of decisions)
            await session.approve(approvalId(session.state(), id), decision);
        } finally {
          answering = false;
        }
      };
      signal.addEventListener("abort", close);
      unsubscribe = session.subscribe(receive);
      send({ type: EventType.RUN_STARTED, threadId, runId } as BaseEvent);
      send({ type: EventType.MESSAGES_SNAPSHOT, messages: sent } as BaseEvent);
      void (async () => {
        try {
          if (request.kind === "start") await start(request.prompt);
          if (request.kind === "resume") await answer(request.decisions);
        } catch (error) {
          send({
            type: EventType.RUN_ERROR,
            message: error instanceof Error ? error.message : String(error),
          } as BaseEvent);
          close();
          return;
        }
        settle();
      })();
    },
    cancel() {
      finished = true;
      unsubscribe();
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}
