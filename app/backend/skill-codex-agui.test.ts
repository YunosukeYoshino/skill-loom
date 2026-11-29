import { expect, test } from "bun:test";
import type { SkillCodexState } from "../shared/skill-workspace-types";
import type { SkillCodexEvent } from "./infrastructure/skill-codex";
import {
  approvalInterruptReason,
  parseCodexRun,
  streamCodexRun,
} from "./skill-codex-agui";

class FakeSession {
  current: SkillCodexState = { status: "idle", messages: [], approvals: [] };
  listeners = new Set<(event: SkillCodexEvent) => void>();
  approved: Array<[string | number, string]> = [];
  state() {
    return structuredClone(this.current);
  }
  subscribe(listener: (event: SkillCodexEvent) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  emit(event: SkillCodexEvent = { type: "changed" }) {
    for (const listener of this.listeners) listener(event);
  }
  async approve(id: string | number, decision: "accept" | "decline") {
    this.approved.push([id, decision]);
    this.current.approvals = this.current.approvals.filter((a) => a.id !== id);
    this.current.status = "running";
    this.emit();
    return this.state();
  }
}

const input = (extra: Record<string, unknown> = {}) => ({
  threadId: "t",
  runId: "r",
  messages: [],
  tools: [],
  context: [],
  ...extra,
});

async function events(response: Response) {
  const text = await response.text();
  return text
    .split("\n\n")
    .filter(Boolean)
    .map((chunk) => JSON.parse(chunk.replace(/^data: /, "")));
}

function run(session: FakeSession, body: unknown, start = async () => {}) {
  const { input, request } = parseCodexRun(body);
  return streamCodexRun(
    session,
    input,
    request,
    start,
    new AbortController().signal
  );
}

test("a prompt run streams assistant text and finishes when Codex settles", async () => {
  const session = new FakeSession();
  const response = run(
    session,
    input({ messages: [{ id: "u", role: "user", content: "edit" }] }),
    async () => {
      session.current.status = "running";
      session.current.messages.push({ role: "user", text: "edit" });
      session.emit();
      session.current.messages.push({ role: "assistant", text: "Hello " });
      session.emit({ type: "assistantDelta", index: 1, delta: "Hello " });
      session.current.messages[1]!.text += "world";
      session.emit({ type: "assistantDelta", index: 1, delta: "world" });
      session.emit({ type: "assistantCompleted", index: 1 });
      setTimeout(() => {
        session.current.status = "idle";
        session.emit();
      });
    }
  );
  expect(response.headers.get("content-type")).toBe("text/event-stream");
  const types = (await events(response)).map((e) =>
    e.type === "TEXT_MESSAGE_CONTENT" ? `${e.type}:${e.delta}` : e.type
  );
  expect(types).toEqual([
    "RUN_STARTED",
    "MESSAGES_SNAPSHOT",
    "STATE_SNAPSHOT",
    "MESSAGES_SNAPSHOT",
    "TEXT_MESSAGE_START",
    "TEXT_MESSAGE_CONTENT:Hello ",
    "TEXT_MESSAGE_CONTENT:world",
    "TEXT_MESSAGE_END",
    "STATE_SNAPSHOT",
    "RUN_FINISHED",
  ]);
});

test("an approval wait ends the run with an interrupt that the next run resumes", async () => {
  const session = new FakeSession();
  session.current = {
    status: "approval",
    messages: [],
    approvals: [{ id: 17, title: "Command execution", detail: "bun test" }],
  };
  const interrupted = (await events(run(session, input()))).at(-1);
  expect(interrupted.type).toBe("RUN_FINISHED");
  expect(interrupted.outcome.type).toBe("interrupt");
  expect(interrupted.outcome.interrupts[0]).toMatchObject({
    id: "17",
    reason: approvalInterruptReason,
    message: "Command execution",
    metadata: { detail: "bun test" },
  });

  const resumed = run(
    session,
    input({
      resume: [
        {
          interruptId: "17",
          status: "resolved",
          payload: { decision: "accept" },
        },
      ],
    })
  );
  setTimeout(() => {
    session.current.status = "idle";
    session.emit();
  }, 5);
  expect((await events(resumed)).at(-1)).toMatchObject({
    type: "RUN_FINISHED",
    outcome: { type: "success" },
  });
  expect(session.approved).toEqual([[17, "accept"]]);
});

test("a resume answers every interrupt before the run settles", async () => {
  const session = new FakeSession();
  session.current = {
    status: "approval",
    messages: [],
    approvals: [
      { id: 17, title: "a", detail: "" },
      { id: "18", title: "b", detail: "" },
    ],
  };
  const resumed = run(
    session,
    input({
      resume: [
        {
          interruptId: "17",
          status: "resolved",
          payload: { decision: "accept" },
        },
        { interruptId: "18", status: "cancelled" },
      ],
    })
  );
  setTimeout(() => {
    session.current.status = "idle";
    session.emit();
  }, 5);
  expect((await events(resumed)).at(-1)).toMatchObject({
    type: "RUN_FINISHED",
    outcome: { type: "success" },
  });
  expect(session.approved).toEqual([
    [17, "accept"],
    ["18", "decline"],
  ]);
});

test("an aborted request ends the stream and unsubscribes", async () => {
  const session = new FakeSession();
  session.current.status = "running";
  const abort = new AbortController();
  const { input: parsed, request } = parseCodexRun(input());
  const response = streamCodexRun(
    session,
    parsed,
    request,
    async () => {},
    abort.signal
  );
  setTimeout(() => abort.abort(), 5);
  expect((await events(response)).map((e) => e.type)).toEqual([
    "RUN_STARTED",
    "MESSAGES_SNAPSHOT",
    "STATE_SNAPSHOT",
  ]);
  expect(session.listeners.size).toBe(0);
});

test("a failed session or rejected start ends the run with RUN_ERROR", async () => {
  const failed = new FakeSession();
  failed.current = {
    status: "failed",
    messages: [],
    approvals: [],
    error: "boom",
  };
  expect((await events(run(failed, input()))).at(-1)).toMatchObject({
    type: "RUN_ERROR",
    message: "boom",
  });
  const busy = new FakeSession();
  const response = run(
    busy,
    input({ messages: [{ id: "u", role: "user", content: "edit" }] }),
    async () => {
      throw new Error("Stop Codex before changing this working copy");
    }
  );
  expect((await events(response)).at(-1)).toMatchObject({
    type: "RUN_ERROR",
    message: "Stop Codex before changing this working copy",
  });
});

test("run input is validated at the boundary", () => {
  expect(() => parseCodexRun({})).toThrow("Invalid AG-UI run input");
  expect(() =>
    parseCodexRun(
      input({ messages: [{ id: "u", role: "user", content: " " }] })
    )
  ).toThrow("prompt");
  expect(() =>
    parseCodexRun(
      input({ resume: [{ interruptId: "1", status: "resolved", payload: {} }] })
    )
  ).toThrow("Invalid approval decision");
  expect(
    parseCodexRun(
      input({ resume: [{ interruptId: "1", status: "cancelled" }] })
    ).request
  ).toEqual({ kind: "resume", decisions: [{ id: "1", decision: "decline" }] });
});
