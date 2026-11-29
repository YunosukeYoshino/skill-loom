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
  onEvent: (event: BaseEvent) => void
): Promise<void> {
  const agent = new HttpAgent({
    url: url(ref),
    threadId: threadId ?? `skill-loom:${ref.name}`,
    initialMessages:
      run.kind === "start"
        ? [{ id: crypto.randomUUID(), role: "user", content: run.prompt }]
        : [],
  });
  let failure: string | undefined;
  await agent.runAgent(run.kind === "resume" ? { resume: run.resume } : {}, {
    onEvent: ({ event }) => {
      if (event.type === "RUN_ERROR")
        failure = (event as { message?: string }).message;
      onEvent(event);
    },
    onRunFailed: ({ error }) => {
      failure ??= error.message;
    },
  });
  if (failure) throw new Error(failure);
}
