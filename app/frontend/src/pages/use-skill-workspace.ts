import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useBlocker } from "@tanstack/react-router";
import type {
  SkillCodexState,
  SkillRef,
  SkillVersion,
  SkillView,
} from "@shared/skill-workspace-types";
import {
  skillWorkspaceApi as api,
  type SkillAction,
} from "@/api/skill-workspace";
import { runCodex, type CodexRun } from "@/api/skill-codex-agui";
import { useConfirm } from "@/components/dialog";
import {
  applyCodexEvent,
  editorAfterAction,
  shouldAttachCodex,
  isActive,
  isForkableSkill,
  modeAfterAction,
  skillQueryKeys,
  workspaceLocks,
  shouldReviewDiff,
  type CodexOperation,
  type Localize,
  type Editor,
  type ViewMode,
} from "./skill-workspace-model";

function useWorkspaceRequests(
  ref: SkillRef,
  version: SkillVersion,
  file: string,
  unsaved: boolean,
  onActionSuccess: (result: SkillView, action: SkillAction) => void,
  onCodexStart: () => void
) {
  const qc = useQueryClient();
  const { name, source, skillPath } = ref;
  const keys = useMemo(
    () => skillQueryKeys({ name, source, skillPath }),
    [name, source, skillPath]
  );
  const key = keys.view;
  const codexKey = keys.codex;

  const view = useQuery({
    queryKey: [...key, version, file],
    queryFn: ({ signal }) => api.view(ref, version, file, signal),
    retry: false,
    refetchOnWindowFocus: !unsaved,
    refetchInterval: () => (isActive(qc.getQueryData(codexKey)) ? 1500 : false),
  });
  const data = view.data;
  const hasWork = !!data?.workspace;
  const editable = isForkableSkill(data, source);
  const codex = useWorkspaceCodex(ref, codexKey, hasWork && editable);
  const active = isActive(codex.data);
  const stream = useCodexStream(ref, codexKey, codex.data, () => {
    void codex.refetch();
  });

  const previousActive = useRef(active);
  useEffect(() => {
    if (previousActive.current && !active) {
      void qc.invalidateQueries({ queryKey: key });
    }
    previousActive.current = active;
  }, [active, qc, key]);
  const { action, codexAction, busy } = useWorkspaceMutations(
    ref,
    key,
    codexKey,
    onActionSuccess,
    onCodexStart,
    stream.run
  );
  const locks = workspaceLocks({
    active,
    busy,
    hasWork,
    codexLoading: codex.isFetching && !codex.data,
    codexFetching: codex.isFetching,
    streaming: stream.streaming,
    editable,
    unsaved,
  });
  return {
    view,
    codex,
    action,
    codexAction,
    streamError: stream.error,
    reconnect: stream.reconnect,
    hasWork,
    editable,
    active,
    busy,
    ...locks,
  };
}

export function useUnsavedEditor(
  unsaved: boolean,
  onDiscard: () => void,
  l: Localize
) {
  const confirm = useConfirm();
  useBlocker({
    disabled: !unsaved,
    enableBeforeUnload: unsaved,
    shouldBlockFn: async () =>
      !(await confirm({
        title: l("未保存の編集を破棄しますか？", "Discard unsaved edits?"),
        body: l(
          "このファイルの編集はまだ保存されていません。",
          "Your edits to this file have not been saved."
        ),
        confirmLabel: l("破棄して移動", "Discard and leave"),
        tone: "danger",
      })),
  });

  async function leaveEditor() {
    if (
      unsaved &&
      !(await confirm({
        title: l("未保存の編集を破棄しますか？", "Discard unsaved edits?"),
        confirmLabel: l("破棄", "Discard"),
        tone: "danger",
      }))
    )
      return false;
    onDiscard();
    return true;
  }

  return leaveEditor;
}

function useWorkspaceMutations(
  ref: SkillRef,
  key: string[],
  codexKey: string[],
  onActionSuccess: (result: SkillView, action: SkillAction) => void,
  onCodexStart: () => void,
  run: (run: CodexRun) => Promise<void>
) {
  const qc = useQueryClient();
  const action = useMutation({
    mutationFn: ({
      action,
      fields,
    }: {
      action: SkillAction;
      fields?: {
        path?: string;
        content?: string;
        revision?: string;
        choice?: "work" | "upstream";
      };
    }) => api.action(action, ref, fields),
    onSuccess: (result, variables) => {
      qc.setQueryData([...key, result.version, result.selectedFile], result);
      void qc.invalidateQueries({ queryKey: key });
      onActionSuccess(result, variables.action);
      if (variables.action === "apply") void qc.invalidateQueries();
      if (variables.action === "discard")
        qc.removeQueries({ queryKey: codexKey });
    },
    onError: () => {
      void qc.invalidateQueries({ queryKey: key });
    },
  });
  const codexAction = useMutation({
    mutationFn: async (operation: CodexOperation) => {
      if (operation.action === "interrupt") {
        qc.setQueryData(codexKey, await api.interrupt(ref));
        return;
      }
      // The run streams until Codex settles; the mutation only hands it off.
      void run(
        operation.action === "start"
          ? { kind: "start", prompt: operation.prompt }
          : {
              kind: "resume",
              resume: [
                {
                  interruptId: String(operation.id),
                  status: "resolved",
                  payload: { decision: operation.decision },
                },
              ],
            }
      );
      if (operation.action === "start") onCodexStart();
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: key });
    },
  });
  const busy = action.isPending || codexAction.isPending;
  return { action, codexAction, busy };
}

function useWorkspaceCodex(
  ref: SkillRef,
  codexKey: string[],
  hasEditableWork: boolean
) {
  const qc = useQueryClient();
  // 状態の取得だけではApp Serverを起動しない。再開時にも実行中の作業を保護する。
  const codex = useQuery({
    queryKey: codexKey,
    queryFn: ({ signal }) => api.codex(ref, signal),
    enabled: hasEditableWork || isActive(qc.getQueryData(codexKey)),
    retry: false,
  });

  return codex;
}

function starting(current: SkillCodexState | undefined) {
  return current && { ...current, status: "starting" as const };
}

function asError(failure: unknown) {
  return failure instanceof Error ? failure : new Error(String(failure));
}

/**
 * Streams Codex runs over AG-UI. A run ends when Codex settles or waits for
 * approval; an active session found on load (tab reopen) is attached again.
 */
function useCodexStream(
  ref: SkillRef,
  codexKey: string[],
  state: SkillCodexState | undefined,
  refetch: () => void
) {
  const qc = useQueryClient();
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const inFlight = useRef(false);
  const settled = useRef(false);
  const connection = useRef<AbortController | null>(null);
  const threadId = state?.threadId;
  const run = useCallback(
    async (request: CodexRun) => {
      if (inFlight.current) return;
      inFlight.current = true;
      settled.current = false;
      setStreaming(true);
      setError(null);
      connection.current = new AbortController();
      if (request.kind === "start")
        qc.setQueryData<SkillCodexState>(codexKey, starting);
      try {
        await runCodex(
          ref,
          threadId,
          request,
          (event) => {
            qc.setQueryData<SkillCodexState>(codexKey, (current) =>
              applyCodexEvent(current, event)
            );
          },
          connection.current.signal
        );
      } catch (failure) {
        setError(asError(failure));
      } finally {
        settled.current = true;
        inFlight.current = false;
        setStreaming(false);
        refetch();
      }
    },
    [ref.name, ref.source, ref.skillPath, threadId, codexKey]
  );
  useEffect(() => {
    const attach = shouldAttachCodex(state, {
      inFlight: inFlight.current,
      settled: settled.current,
      failed: !!error,
    });
    if (attach) void run({ kind: "attach" });
  }, [state?.status, streaming, error]);
  // Leaving the workspace drops the stream; Codex keeps running server-side.
  useEffect(() => () => connection.current?.abort(), []);
  const reconnect = () => {
    settled.current = false;
    setError(null);
    refetch();
  };
  return { run, streaming, error, reconnect };
}

export function useWorkspaceSession(
  reference: SkillRef,
  initialPrompt: string
) {
  const { name, source, skillPath } = reference;
  const ref: SkillRef = {
    name,
    ...(source ? { source } : {}),
    ...(skillPath ? { skillPath } : {}),
  };
  const [version, setVersion] = useState<SkillVersion>("source");
  const [file, setFile] = useState("SKILL.md");
  const [mode, setMode] = useState<ViewMode>("markdown");
  const [editor, setEditor] = useState<Editor | null>(null);
  const [chat, setChat] = useState(true);
  const [prompt, setPrompt] = useState(initialPrompt);
  const [validated, setValidated] = useState("");
  const [reviewed, setReviewed] = useState("");
  const unsaved = !!editor && editor.content !== editor.original;

  const {
    view,
    codex,
    action,
    codexAction,
    streamError,
    reconnect,
    hasWork,
    editable,
    active,
    busy,
    locked,
    workDisabled,
    reconnectDisabled,
    upstreamDisabled,
    changesDisabled,
  } = useWorkspaceRequests(
    ref,
    version,
    file,
    unsaved,
    (result, operation) => {
      if (operation === "validate") setValidated(result.revision);
      if (["validate", "check-upstream"].includes(operation)) return;
      setVersion(result.version);
      setFile(result.selectedFile);
      setValidated("");
      setReviewed("");
      if (editorAfterAction(operation, editor, result)) {
        // 保存中に打った文字を落とさないよう、応答時点の編集内容に基準だけ重ねる。
        setEditor((current) => editorAfterAction(operation, current, result));
        return;
      }
      setEditor(null);
      setMode(modeAfterAction(operation));
    },
    () => {
      setPrompt("");
      setEditor(null);
      setVersion("work");
      setMode("diff");
      setValidated("");
      setReviewed("");
    }
  );
  const data = view.data;
  useReviewedRevision(mode, data, active, setReviewed);

  return {
    version,
    setVersion,
    file,
    setFile,
    mode,
    setMode,
    editor,
    setEditor,
    chat,
    setChat,
    prompt,
    setPrompt,
    validated,
    reviewed,
    unsaved,
    view,
    codex,
    action,
    codexAction,
    streamError,
    reconnect,
    hasWork,
    editable,
    active,
    busy,
    locked,
    workDisabled,
    reconnectDisabled,
    upstreamDisabled,
    changesDisabled,
  };
}

function useReviewedRevision(
  mode: ViewMode,
  data: SkillView | undefined,
  active: boolean,
  setReviewed: (revision: string) => void
) {
  useEffect(() => {
    if (!data) return;
    if (shouldReviewDiff(mode, data.version, active))
      setReviewed(data.revision);
  }, [mode, data?.version, data?.revision, active]);
}
