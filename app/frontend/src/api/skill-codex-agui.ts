import { HttpAgent, type BaseEvent, type ResumeEntry } from "@ag-ui/client";
import type { SkillRef } from "@shared/skill-workspace-types";

export type CodexRun =
  | { kind: "attach" }
  | { kind: "start"; prompt: string }
  | { kind: "resume"; resume: ResumeEntry[] };

function url(ref: SkillRef) {
  const params = new URLSearchParams({ name: ref.name });
  if (ref.source) params.set("source", ref.source);
  if (ref.skillPath) params.set("skillPath", ref.skillPath);
  return `/api/skill/codex/agui?${params}`;
}

/** Codex keeps the thread server-side; a run only carries the new prompt. */
export async function runCodex(
  ref: SkillRef,
  threadId: string | undefined,
  run: CodexRun,
  onEvent: (event: BaseEvent) => void,
  signal: AbortSignal
): Promise<void> {
  const agent = new HttpAgent({
    url: url(ref),
    threadId: threadId ?? `skill-loom:${ref.name}`,
    initialMessages: runMessages(run),
  });
  signal.addEventListener("abort", () => agent.abortRun());
  const failures: string[] = [];
  await agent.runAgent(runParameters(run), {
    onEvent: ({ event }) => {
      if (event.type === "RUN_ERROR")
        failures.push(String((event as { message?: string }).message));
      onEvent(event);
    },
    onRunFailed: ({ error }) => {
      failures.push(error.message);
    },
  });
  if (failures.length) throw new Error(failures[0]);
}

function runMessages(run: CodexRun) {
  return run.kind === "start"
    ? [{ id: crypto.randomUUID(), role: "user" as const, content: run.prompt }]
    : [];
}

function runParameters(run: CodexRun) {
  return run.kind === "resume" ? { resume: run.resume } : {};
}
