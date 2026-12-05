import { describe, expect, test } from "bun:test";
import type { SkillView } from "../../../shared/skill-workspace-types";
import {
  applyCodexEvent,
  shouldAttachCodex,
  isForkableSkill,
  validationState,
  upstreamState,
  editorDisabled,
  workspaceLocks,
  shouldReviewDiff,
  codexFailure,
  editorAfterAction,
  modeAfterAction,
  splitsEditor,
} from "./skill-workspace-model";

const view: SkillView = {
  ref: { name: "example", source: "owner/repo" },
  kind: "external",
  version: "work",
  versions: ["source", "work"],
  files: [],
  selectedFile: "SKILL.md",
  content: "# Example",
  html: "<h1>Example</h1>",
  binary: false,
  truncated: false,
  revision: "reviewed",
  workspace: { dirty: true, conflicts: [], issues: [], baseChanged: false },
  diff: "+Example",
  upstream: { state: "unchecked", behind: null },
};

test("only an idle working-copy diff counts as reviewed", () => {
  expect(shouldReviewDiff("diff", "work", false)).toBe(true);
  expect(shouldReviewDiff("source", "work", false)).toBe(false);
  expect(shouldReviewDiff("diff", "source", false)).toBe(false);
  expect(shouldReviewDiff("diff", "work", true)).toBe(false);
});

test("Codex failure presentation preserves message priority and empty-message errors", () => {
  const state = {
    status: "failed" as const,
    error: "session",
    messages: [],
    approvals: [],
  };
  expect(codexFailure(state, new Error("query"), new Error("action"))).toEqual({
    error: "session",
    failed: true,
  });
  expect(
    codexFailure(undefined, new Error("query"), new Error("action"))
  ).toEqual({ error: "query", failed: true });
  expect(codexFailure(undefined, new Error(""), new Error("action"))).toEqual({
    error: "action",
    failed: true,
  });
  expect(codexFailure(undefined, new Error(""), null)).toEqual({
    error: undefined,
    failed: true,
  });
  expect(codexFailure(undefined, null, null)).toEqual({
    error: undefined,
    failed: false,
  });
});

describe("workspace operation policy", () => {
  const ready = {
    locked: false,
    unsaved: false,
    fetching: false,
    validated: "reviewed",
    reviewed: "reviewed",
  };
  test("apply requires the current saved, reviewed and validated working tree", () => {
    expect(validationState(view, ready)).toEqual({
      canApply: true,
      validated: true,
      reviewed: true,
    });
    for (const key of ["locked", "unsaved", "fetching"] as const) {
      expect(validationState(view, { ...ready, [key]: true }).canApply).toBe(
        false
      );
    }
    expect(
      validationState(view, { ...ready, validated: "older" }).canApply
    ).toBe(false);
    expect(
      validationState(view, { ...ready, reviewed: "older" }).canApply
    ).toBe(false);
    expect(
      validationState({ ...view, version: "source" }, ready).canApply
    ).toBe(false);
  });
  test("conflicts, validation issues and changed sources keep apply blocked", () => {
    for (const workspace of [
      { ...view.workspace!, conflicts: ["SKILL.md"] },
      { ...view.workspace!, issues: ["invalid YAML"] },
      { ...view.workspace!, baseChanged: true },
    ]) {
      expect(validationState({ ...view, workspace }, ready).canApply).toBe(
        false
      );
    }
    expect(
      validationState(
        { ...view, workspace: { ...view.workspace!, baseChanged: true } },
        ready
      ).validated
    ).toBe(true);
  });
  test("only complete text in a working copy is editable", () => {
    expect(editorDisabled(view, true, false)).toBe(false);
    for (const modified of [
      { ...view, binary: true },
      { ...view, truncated: true },
      { ...view, content: null },
      { ...view, workspace: undefined },
      { ...view, version: "source" as const },
    ])
      expect(editorDisabled(modified, true, false)).toBe(true);
    expect(editorDisabled(view, false, false)).toBe(true);
    expect(editorDisabled(view, true, true)).toBe(true);
  });
  test("authored and sourceless untracked skills stay view-only", () => {
    expect(isForkableSkill(undefined)).toBe(false);
    for (const kind of ["custom", "draft"] as const)
      expect(isForkableSkill({ ...view, kind })).toBe(false);
    for (const kind of ["external", "vendor"] as const)
      expect(isForkableSkill({ ...view, kind })).toBe(true);
    const untracked = {
      ...view,
      kind: "untracked" as const,
      ref: { name: "example" },
    };
    expect(isForkableSkill(untracked)).toBe(false);
    expect(isForkableSkill(untracked, "owner/repo")).toBe(true);
    expect(isForkableSkill({ ...untracked, ref: view.ref })).toBe(true);
  });
  test("loading Codex locks existing work, while an unsaved edit only blocks operations", () => {
    const idle = {
      active: false,
      busy: false,
      hasWork: true,
      codexLoading: false,
      codexFetching: false,
      editable: true,
      unsaved: false,
    };
    expect(workspaceLocks(idle)).toEqual({
      locked: false,
      upstreamDisabled: false,
      workDisabled: false,
      changesDisabled: false,
      reconnectDisabled: false,
    });
    for (const key of ["active", "busy", "codexLoading"] as const)
      expect(workspaceLocks({ ...idle, [key]: true }).locked).toBe(true);
    expect(workspaceLocks({ ...idle, unsaved: true })).toEqual({
      locked: false,
      upstreamDisabled: true,
      workDisabled: true,
      changesDisabled: true,
      reconnectDisabled: false,
    });
    expect(
      workspaceLocks({ ...idle, hasWork: false, codexLoading: true }).locked
    ).toBe(false);
    for (const state of [
      { ...idle, busy: true },
      { ...idle, codexFetching: true },
      { ...idle, hasWork: false },
    ])
      expect(workspaceLocks(state).reconnectDisabled).toBe(true);
    expect(workspaceLocks({ ...idle, editable: false }).upstreamDisabled).toBe(
      true
    );
  });
});

test("upstream errors never display a known lag, and merges require an available latest version", () => {
  const baseline = { commit: "base", date: "today" };
  const latest = { commit: "latest", date: "today" };
  for (const state of [
    "unchecked",
    "missing",
    "unavailable",
    "review",
    "unknown",
  ] as const) {
    expect(
      upstreamState({ state, baseline, latest, behind: 0 }, false, true).behind
    ).toBe(null);
  }
  const behind = { state: "behind" as const, baseline, latest, behind: 2 };
  expect(upstreamState(behind, false, true)).toEqual({
    blocked: false,
    behind: 2,
    mergeDisabled: false,
  });
  expect(
    upstreamState({ ...behind, state: "current", behind: 0 }, false, true)
      .mergeDisabled
  ).toBe(true);
  expect(
    upstreamState({ ...behind, baseline: undefined }, false, true).behind
  ).toBe(null);
  expect(
    upstreamState({ ...behind, latest: undefined }, false, true).mergeDisabled
  ).toBe(true);
  expect(upstreamState(behind, true, true).mergeDisabled).toBe(true);
  expect(upstreamState(behind, false, false).mergeDisabled).toBe(true);
});

test("保存後は同じファイルの編集を続け、保存した内容と版を基準にする", () => {
  const editor = {
    path: "SKILL.md",
    content: "# Edited",
    original: "# Example",
    revision: "before",
  };
  const saved = { ...view, content: "# Edited", revision: "after" };
  expect(editorAfterAction("save", editor, saved)).toEqual({
    path: "SKILL.md",
    content: "# Edited",
    original: "# Edited",
    revision: "after",
  });
  expect(editorAfterAction("discard", editor, saved)).toBeNull();
  expect(editorAfterAction("save", null, saved)).toBeNull();
  expect(
    editorAfterAction("save", editor, { ...saved, selectedFile: "other.md" })
  ).toBeNull();
  expect(
    editorAfterAction("save", editor, { ...saved, truncated: true })
  ).toBeNull();
  expect(
    editorAfterAction("save", editor, { ...saved, content: null })
  ).toBeNull();
});

test("上流や元の版を取り込んだ後は差分を、それ以外はソースを表示する", () => {
  expect(modeAfterAction("merge-upstream")).toBe("diff");
  expect(modeAfterAction("reconcile-source")).toBe("diff");
  expect(modeAfterAction("save")).toBe("source");
});

test("Markdown を編集している間だけエディタとプレビューを並べる", () => {
  const editor = { path: "SKILL.md", content: "", original: "", revision: "" };
  expect(splitsEditor("editor", editor)).toBe(true);
  expect(splitsEditor("source", editor)).toBe(false);
  expect(splitsEditor("editor", null)).toBe(false);
  expect(splitsEditor("editor", { ...editor, path: "scripts/run.sh" })).toBe(
    false
  );
});

describe("applyCodexEvent", () => {
  const empty = { status: "idle" as const, messages: [], approvals: [] };
  test("streams assistant text into the snapshot", () => {
    let state = applyCodexEvent(empty, {
      type: "MESSAGES_SNAPSHOT",
      messages: [{ role: "user", content: "edit" }],
    });
    state = applyCodexEvent(state, {
      type: "STATE_SNAPSHOT",
      snapshot: { status: "running", threadId: "thread-1" },
    });
    state = applyCodexEvent(state, {
      type: "TEXT_MESSAGE_START",
      messageId: "codex-1",
    });
    state = applyCodexEvent(state, {
      type: "TEXT_MESSAGE_CONTENT",
      messageId: "codex-1",
      delta: "Hello ",
    });
    state = applyCodexEvent(state, {
      type: "TEXT_MESSAGE_CONTENT",
      messageId: "codex-1",
      delta: "world",
    });
    expect(state).toEqual({
      status: "running",
      threadId: "thread-1",
      approvals: [],
      messages: [
        { role: "user", text: "edit" },
        { role: "assistant", text: "Hello world" },
      ],
    });
    expect(applyCodexEvent(state, { type: "RUN_FINISHED" }).status).toBe(
      "idle"
    );
  });
  test("an interrupt outcome becomes pending approvals", () => {
    const state = applyCodexEvent(empty, {
      type: "RUN_FINISHED",
      outcome: {
        type: "interrupt",
        interrupts: [
          { id: "17", message: "Run", metadata: { detail: "bun test" } },
        ],
      },
    });
    expect(state.status).toBe("approval");
    expect(state.approvals).toEqual([
      { id: "17", title: "Run", detail: "bun test" },
    ]);
  });
});

test("an active session is attached unless its last run settled on approval or failure", () => {
  const state = (status: "running" | "approval" | "idle") => ({
    status,
    messages: [],
    approvals: [],
  });
  const run = { inFlight: false, settled: false, failed: false };
  expect(shouldAttachCodex(state("running"), run)).toBe(true);
  expect(shouldAttachCodex(state("approval"), run)).toBe(true);
  expect(shouldAttachCodex(state("idle"), run)).toBe(false);
  expect(shouldAttachCodex(state("running"), { ...run, inFlight: true })).toBe(
    false
  );
  expect(shouldAttachCodex(state("approval"), { ...run, settled: true })).toBe(
    false
  );
  expect(shouldAttachCodex(state("running"), { ...run, settled: true })).toBe(
    true
  );
  expect(
    shouldAttachCodex(state("running"), { ...run, settled: true, failed: true })
  ).toBe(false);
});

test("a non-approval state snapshot clears answered approvals", () => {
  const answered = applyCodexEvent(
    {
      status: "approval",
      messages: [],
      approvals: [{ id: "17", title: "", detail: "" }],
    },
    { type: "STATE_SNAPSHOT", snapshot: { status: "running" } }
  );
  expect(answered).toMatchObject({ status: "running", approvals: [] });
});
