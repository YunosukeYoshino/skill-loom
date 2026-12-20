import type {
  SkillCodexState,
  SkillRef,
  SkillView,
  SkillUpstreamStatus,
} from "../../../shared/skill-workspace-types";
import { codeLanguage } from "../components/code-language";

export type Editor = {
  path: string;
  content: string;
  original: string;
  revision: string;
};
export type Localize = (ja: string, en: string) => string;
export type ViewMode = "markdown" | "source" | "diff" | "editor";
export type CodexOperation =
  | { action: "start"; prompt: string }
  | { action: "interrupt" }
  | { action: "approve"; id: string | number; decision: "accept" | "decline" };

export function isActive(state?: SkillCodexState) {
  return !!state && ["starting", "running", "approval"].includes(state.status);
}

export function isForkableSkill(data: SkillView | undefined, source?: string) {
  if (!data) return false;
  if (data.kind === "untracked") return Boolean(source || data.ref.source);
  return ["external", "vendor"].includes(data.kind);
}

export function skillQueryKeys({
  name,
  source = "",
  skillPath = "",
  draft = "",
}: SkillRef) {
  return {
    view: ["skill-workspace", name, source, skillPath, draft],
    codex: ["skill-codex", name, source, skillPath, draft],
  };
}

export function workspaceLocks(state: {
  active: boolean;
  busy: boolean;
  hasWork: boolean;
  codexLoading: boolean;
  codexFetching: boolean;
  streaming?: boolean;
  editable: boolean;
  unsaved: boolean;
}) {
  const locked =
    state.active || state.busy || (state.hasWork && state.codexLoading);
  const changesDisabled = locked || state.unsaved;
  const upstreamDisabled = !state.editable || changesDisabled;
  return {
    locked,
    changesDisabled,
    upstreamDisabled,
    workDisabled: upstreamDisabled || !state.hasWork,
    reconnectDisabled:
      state.busy || state.codexFetching || !!state.streaming || !state.hasWork,
  };
}

export function editorDisabled(
  data: SkillView,
  editable: boolean,
  locked: boolean
) {
  return (
    !editable ||
    !data.workspace ||
    data.version !== "work" ||
    data.binary ||
    data.truncated ||
    data.content === null ||
    locked
  );
}

// 保存後も同じファイルを編集し続けられるよう、保存結果を新しい基準にする。
// 保存以外の操作や、編集を続けられない結果では編集を終える。
export function editorAfterAction(
  action: string,
  editor: Editor | null,
  saved: SkillView
): Editor | null {
  if (
    action !== "save" ||
    !editor ||
    saved.selectedFile !== editor.path ||
    saved.truncated ||
    saved.content === null
  )
    return null;
  return { ...editor, original: saved.content, revision: saved.revision };
}

// 編集を終えた後の表示。上流や元の版を取り込んだ操作は差分を見せる。
export function modeAfterAction(action: string): ViewMode {
  return ["merge-upstream", "reconcile-source"].includes(action)
    ? "diff"
    : "source";
}

// Markdown の編集中だけ、エディタとプレビューを並べる幅をファイル一覧から譲る。
export function splitsEditor(mode: ViewMode, editor: Editor | null) {
  return (
    mode === "editor" && !!editor && codeLanguage(editor.path) === "markdown"
  );
}

export function validationState(
  data: SkillView,
  state: {
    locked: boolean;
    unsaved: boolean;
    fetching: boolean;
    validated: string;
    reviewed: string;
  }
) {
  const workspace = data.workspace ?? {
    issues: [],
    conflicts: [],
    baseChanged: false,
  };
  const clean = !workspace.issues.length && !workspace.conflicts.length;
  const validated = state.validated === data.revision && clean;
  const reviewed = state.reviewed === data.revision;
  const requirements = {
    unlocked: !state.locked,
    saved: !state.unsaved,
    settled: !state.fetching,
    workingCopy: data.version === "work",
    validated,
    reviewed,
    sourceUnchanged: !workspace.baseChanged,
  };
  return {
    canApply: Object.values(requirements).every(Boolean),
    validated,
    reviewed,
  };
}

export function upstreamState(
  upstream: SkillUpstreamStatus,
  disabled: boolean,
  hasWork: boolean
) {
  const blocked = ["missing", "unavailable", "review"].includes(upstream.state);
  const knownLag =
    Boolean(upstream.baseline) &&
    ["current", "behind"].includes(upstream.state) &&
    upstream.behind !== null;
  const mergeDisabled =
    disabled ||
    !hasWork ||
    blocked ||
    !upstream.latest ||
    upstream.state === "current";
  return { blocked, behind: knownLag ? upstream.behind : null, mergeDisabled };
}

export function shouldReviewDiff(
  mode: ViewMode,
  version: SkillView["version"],
  active: boolean
) {
  return mode === "diff" && version === "work" && !active;
}

export function codexFailure(
  state: SkillCodexState | undefined,
  queryError: Error | null,
  actionError: Error | null
) {
  return {
    error: state?.error || queryError?.message || actionError?.message,
    failed: !!(state?.error || queryError || actionError),
  };
}

type CodexStreamEvent = {
  type: string;
  messageId?: string;
  delta?: string;
  messages?: Array<{ role: string; content?: unknown }>;
  snapshot?: { status?: SkillCodexState["status"]; threadId?: string };
  outcome?: {
    type: string;
    interrupts?: Array<{
      id: string;
      message?: string;
      metadata?: { detail?: unknown };
    }>;
  };
};

type Interrupt = NonNullable<
  NonNullable<CodexStreamEvent["outcome"]>["interrupts"]
>[number];
type CodexRole = SkillCodexState["messages"][number]["role"];
const codexRoles: string[] = ["user", "assistant", "system"];

function messageIndex(id: string | undefined) {
  const match = /^codex-(\d+)$/.exec(id ?? "");
  return match ? Number(match[1]) : -1;
}

function snapshotMessages(messages: CodexStreamEvent["messages"] = []) {
  return messages
    .filter(({ role }) => codexRoles.includes(role))
    .map(({ role, content }) => ({
      role: role as CodexRole,
      text: typeof content === "string" ? content : "",
    }));
}

function approval(interrupt: Interrupt) {
  const detail = interrupt.metadata?.detail;
  return {
    id: interrupt.id,
    title: interrupt.message ?? "",
    detail: typeof detail === "string" ? detail : "",
  };
}

function pendingApprovals(outcome: CodexStreamEvent["outcome"]) {
  return outcome?.type === "interrupt"
    ? (outcome.interrupts ?? []).map(approval)
    : [];
}

const codexEventHandlers: Record<
  string,
  (state: SkillCodexState, event: CodexStreamEvent) => void
> = {
  MESSAGES_SNAPSHOT: (state, event) => {
    state.messages = snapshotMessages(event.messages);
  },
  TEXT_MESSAGE_START: (state, event) => {
    const index = messageIndex(event.messageId);
    if (index >= 0) state.messages[index] ??= { role: "assistant", text: "" };
  },
  TEXT_MESSAGE_CONTENT: (state, event) => {
    const index = messageIndex(event.messageId);
    const message = state.messages[index];
    if (message)
      state.messages[index] = {
        ...message,
        text: message.text + (event.delta ?? ""),
      };
  },
  STATE_SNAPSHOT: (state, event) => {
    const { status = state.status, threadId } = event.snapshot ?? {};
    state.status = status;
    if (threadId) state.threadId = threadId;
    if (status !== "failed") delete state.error;
    if (status !== "approval") state.approvals = [];
  },
  RUN_FINISHED: (state, event) => {
    state.approvals = pendingApprovals(event.outcome);
    state.status = state.approvals.length ? "approval" : "idle";
  },
};

/** Folds one AG-UI event from the Codex run into the side chat snapshot. */
export function applyCodexEvent(
  state: SkillCodexState | undefined,
  event: CodexStreamEvent
): SkillCodexState {
  const next: SkillCodexState = state
    ? { ...state, messages: [...state.messages] }
    : { status: "idle", messages: [], approvals: [] };
  codexEventHandlers[event.type]?.(next, event);
  return next;
}

/** Attach to an active session unless the last run already settled on approval or failure. */
export function shouldAttachCodex(
  state: SkillCodexState | undefined,
  run: { inFlight: boolean; settled: boolean; failed: boolean }
) {
  if (!state || !isActive(state) || run.inFlight) return false;
  return !run.settled || (state.status !== "approval" && !run.failed);
}
