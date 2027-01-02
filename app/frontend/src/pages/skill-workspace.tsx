import { Link } from "@tanstack/react-router";
import { useState } from "react";
import type { Translator } from "@/api/messages";
import { codeLanguage } from "@/components/code-language";
import type { SkillRef, SkillView } from "@shared/skill-workspace-types";
import { Message, WorkbenchShell, Button } from "@/components/ui";
import { useT, useUiSettings } from "@/settings/react";
import {
  FileList,
  ContentViewer,
  FileContent,
} from "@/components/skill-workspace-content";
import {
  CodexConversation,
  UpstreamTracking,
  WorkspaceIssues,
  ValidationControls,
  ApplyWorkButton,
  WorkspaceToolbar,
  ViewStatus,
  WorkspaceNotices,
  skillVersionLabels,
} from "@/components/skill-workspace-controls";
import { useWorkspaceSession, useUnsavedEditor } from "./use-skill-workspace";
import {
  editorDisabled,
  validationState,
  type Localize,
} from "./skill-workspace-model";

export function SkillWorkspacePage({
  name,
  source,
  skillPath,
  draft,
  prompt: initialPrompt = "",
}: SkillRef & { prompt?: string }) {
  const t = useT();
  const { settings } = useUiSettings();
  const l = (ja: string, en: string) => (settings.locale === "ja" ? ja : en);
  const ref = { name, source, skillPath, draft };
  const session = useWorkspaceSession(ref, initialPrompt);
  const [editorPreview, setEditorPreview] = useState(false);
  const {
    setMode,
    setEditor,
    chat,
    setChat,
    prompt,
    setPrompt,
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
    upstreamDisabled,
    workDisabled,
    reconnectDisabled,
    setVersion,
    setFile,
  } = session;
  const data = view.data;
  const canEdit = editable || hasWork;
  const showDrawer = chat && (canEdit || active);
  const leaveEditor = useUnsavedEditor(unsaved, () => setEditor(null), l);

  const heading = workspaceHeading(data, source, l, t);
  const navigation = workspaceNavigation(t, source);
  function renderSidebar() {
    return (
      <>
        <Link className="workspace-back" to={navigation.to}>
          ‹ {navigation.label}
        </Link>
        <h2 className="workspace-skill-name">{name}</h2>
        <small className="workspace-source">{source || data?.kind}</small>
        {data ? (
          <FileList
            files={data.files}
            selectedFile={data.selectedFile}
            busy={busy}
            l={l}
            onSelect={async (path) => {
              if (await leaveEditor()) {
                session.setFile(path);
                if (session.mode === "editor") setMode("source");
              }
            }}
          />
        ) : null}
        {renderSidebarSummary()}
      </>
    );
  }

  function renderActions() {
    return (
      <>
        {renderModeTabs()}
        {renderSaveButton()}
        {renderApplyButton()}
        <WorkspaceToolbar
          source={source}
          editable={editable}
          hasWork={hasWork}
          forkDisabled={upstreamDisabled}
          active={active}
          busy={busy}
          chat={chat}
          onFork={() => {
            if (hasWork) {
              setVersion("work");
              setFile("SKILL.md");
              setMode("source");
            } else action.mutate({ action: "fork" });
          }}
          onChat={() => setChat(!chat)}
          l={l}
        />
      </>
    );
  }

  function renderDrawer() {
    if (!showDrawer) return undefined;
    const actionError = (codexAction.error as Error | null) || streamError;
    return (
      <CodexConversation
        state={codex.data}
        queryError={codex.error as Error | null}
        actionError={actionError}
        fetching={codex.isFetching}
        busy={busy}
        workDisabled={workDisabled}
        reconnectDisabled={reconnectDisabled}
        prompt={prompt}
        onPromptChange={setPrompt}
        onClose={() => setChat(false)}
        onAction={codexAction.mutate}
        onReconnect={reconnect}
        l={l}
      />
    );
  }

  function renderEditorButton() {
    return (
      <Button
        aria-pressed={session.mode === "editor" && !editorPreview}
        disabled={!data || busy}
        onClick={async () => {
          if (session.mode === "editor" && session.editor) {
            setEditorPreview(false);
            return;
          }
          if (!(await leaveEditor())) return;
          beginEditor();
        }}
      >
        {t("workspace.editor")}
      </Button>
    );
  }

  function renderDiffButton() {
    return (
      <Button
        aria-pressed={session.mode === "diff"}
        disabled={busy}
        onClick={async () => {
          if (await leaveEditor()) setMode("diff");
        }}
      >
        {t("workspace.diff")}
      </Button>
    );
  }

  function renderPreviewButton() {
    return (
      <Button
        aria-pressed={
          session.mode === "markdown" ||
          (session.mode === "editor" && editorPreview)
        }
        disabled={previewDisabled()}
        onClick={async () => {
          if (session.mode === "editor" && session.editor) {
            setEditorPreview(true);
            return;
          }
          if (await leaveEditor()) setMode("markdown");
        }}
      >
        {t("workspace.preview")}
      </Button>
    );
  }

  function renderModeTabs() {
    return (
      <div
        className="workspace-mode-tabs"
        role="group"
        aria-label={l("表示方法", "Display mode")}
      >
        {renderEditorButton()}
        {renderDiffButton()}
        {renderPreviewButton()}
      </div>
    );
  }

  function renderSaveButton() {
    return (
      <Button
        disabled={!session.editor || !unsaved || session.locked}
        onClick={() => {
          if (session.editor)
            action.mutate({
              action: "save",
              fields: {
                path: session.editor.path,
                content: session.editor.content,
                revision: session.editor.revision,
              },
            });
        }}
      >
        {l("保存", "Save")}
      </Button>
    );
  }

  function renderApplyButton() {
    return hasWork && editable ? (
      <ApplyWorkButton
        l={l}
        disabled={
          !data ||
          !validationState(data, {
            locked: session.locked,
            unsaved,
            fetching: view.isFetching,
            validated: session.validated,
            reviewed: session.reviewed,
          }).canApply
        }
        onApply={() =>
          action.mutate({
            action: "apply",
            fields: { revision: data?.revision },
          })
        }
      />
    ) : null;
  }

  function renderSidebarSummary() {
    return (
      <div className="workspace-sidebar-footer">
        {data ? (
          <>
            <p>{t("workspace.files", { count: data.files.length })}</p>
            <p>{t("workspace.conflicts", { count: conflictCount() })}</p>
            <p>{saveStatus()}</p>
          </>
        ) : null}
      </div>
    );
  }

  function beginEditor() {
    if (!data) return;
    if (editorDisabled(data, editable, session.locked)) {
      setMode("source");
      return;
    }
    const content = data.content ?? "";
    setEditorPreview(false);
    setMode("editor");
    setEditor({
      path: data.selectedFile,
      content,
      original: content,
      revision: data.revision,
    });
  }
  function hasLivePreview() {
    return (
      session.editor !== null &&
      codeLanguage(session.editor.path) === "markdown"
    );
  }
  function previewDisabled() {
    return busy || (!data?.html && !hasLivePreview());
  }
  function conflictCount() {
    return data?.workspace?.conflicts.length ?? 0;
  }
  function saveStatus() {
    return data?.workspace?.dirty
      ? l("未適用の変更あり", "Unapplied changes")
      : l("保存済み", "Saved");
  }

  return (
    <WorkbenchShell
      title={workspaceTitle(name, data)}
      workspace
      sidebar={renderSidebar()}
      actions={renderActions()}
      current={navigation.current}
      overline={heading.overline}
      sub={heading.sub}
      fillEmptyDrawer
      drawer={renderDrawer()}
    >
      <WorkspaceViewStatus session={session} leaveEditor={leaveEditor} l={l} />
      <WorkspaceBody
        session={session}
        canEdit={canEdit}
        leaveEditor={leaveEditor}
        editorPreview={editorPreview}
        l={l}
      />
    </WorkbenchShell>
  );
}

function workspaceTitle(name: string, data?: SkillView) {
  return `${name}/${data?.selectedFile ?? "SKILL.md"}`;
}
function workspaceNavigation(t: Translator, source?: string) {
  return source
    ? {
        to: "/external-sources" as const,
        current: "external-sources",
        label: t("sources.title"),
      }
    : { to: "/global" as const, current: "global", label: t("global.title") };
}

function WorkspaceUpstream({
  show,
  upstream,
  disabled,
  hasWork,
  onCheck,
  onMerge,
  l,
}: {
  show: boolean;
  upstream: SkillView["upstream"];
  disabled: boolean;
  hasWork: boolean;
  onCheck: () => void;
  onMerge: () => void;
  l: Localize;
}) {
  if (!show) return null;
  return (
    <UpstreamTracking
      upstream={upstream}
      disabled={disabled}
      hasWork={hasWork}
      onCheck={onCheck}
      onMerge={onMerge}
      l={l}
    />
  );
}

function WorkspaceBody({
  session,
  canEdit,
  editorPreview,
  leaveEditor,
  l,
}: {
  session: ReturnType<typeof useWorkspaceSession>;
  canEdit: boolean;
  editorPreview: boolean;
  leaveEditor: () => Promise<boolean>;
  l: Localize;
}) {
  const {
    mode,
    setMode,
    editor,
    setEditor,
    unsaved,
    view,
    action,
    hasWork,
    editable,
    active,
    busy,
    locked,
    upstreamDisabled,
    changesDisabled,
    validated,
    reviewed,
    setFile,
    setVersion,
  } = session;
  const data = view.data;
  const versions = skillVersionLabels(l);
  if (!data) return null;
  return (
    <>
      <WorkspaceNotices
        editable={editable}
        active={false}
        unsaved={false}
        l={l}
      />
      <WorkspaceUpstream
        show={canEdit}
        upstream={data.upstream}
        disabled={upstreamDisabled}
        hasWork={hasWork}
        onCheck={() => action.mutate({ action: "check-upstream" })}
        onMerge={() => action.mutate({ action: "merge-upstream" })}
        l={l}
      />
      <WorkspaceNotices
        editable={true}
        active={active}
        unsaved={unsaved}
        l={l}
      />
      <WorkspaceIssues
        workspace={data.workspace}
        changesDisabled={changesDisabled}
        version={data.version}
        onReconcile={() =>
          action.mutate({
            action: "reconcile-source",
            fields: { revision: data.revision },
          })
        }
        onResolve={(path, choice) =>
          action.mutate({
            action: "resolve-conflict",
            fields: { path, choice, revision: data.revision },
          })
        }
        l={l}
      />
      <div className="workspace-content">
        <ContentViewer
          data={data}
          mode={mode}
          versions={versions}
          busy={busy}
          editable={editable}
          locked={locked}
          l={l}
          onVersionChange={async (next) => {
            if (await leaveEditor()) {
              setVersion(next);
              setFile("SKILL.md");
              if (mode === "editor") setMode("source");
            }
          }}
          onModeChange={async (next) => {
            if (await leaveEditor()) setMode(next);
          }}
          onEdit={() => {
            setMode("editor");
            if (!editor)
              setEditor({
                path: data.selectedFile,
                content: data.content ?? "",
                original: data.content ?? "",
                revision: data.revision,
              });
          }}
        >
          <FileContent
            editorPreview={editorPreview}
            data={data}
            mode={mode}
            editor={editor}
            locked={locked}
            unsaved={unsaved}
            onChange={setEditor}
            l={l}
            onSave={(editor) =>
              action.mutate({
                action: "save",
                fields: {
                  path: editor.path,
                  content: editor.content,
                  revision: editor.revision,
                },
              })
            }
          />
        </ContentViewer>
      </div>
      {hasWork && editable ? (
        <ValidationControls
          data={data}
          locked={locked}
          unsaved={unsaved}
          fetching={view.isFetching}
          validated={validated}
          reviewed={reviewed}
          l={l}
          onValidate={() => action.mutate({ action: "validate" })}
          onReview={() => {
            setVersion("work");
            setMode("diff");
          }}
          onDiscard={() => action.mutate({ action: "discard" })}
        />
      ) : null}
    </>
  );
}

function workspaceHeading(
  data: SkillView | undefined,
  source: string | undefined,
  l: Localize,
  t: Translator
) {
  if (!data)
    return { overline: t("workspace.overline", { kind: "…" }), sub: undefined };
  const versions = skillVersionLabels(l);
  const kind = t(`workspace.kind.${data.kind}`);
  return {
    overline: t("workspace.overline", { kind }),
    sub: `${versions[data.version]} · ${source ?? kind}`,
  };
}

function WorkspaceViewStatus({
  session,
  leaveEditor,
  l,
}: {
  session: ReturnType<typeof useWorkspaceSession>;
  leaveEditor: () => Promise<boolean>;
  l: Localize;
}) {
  const { action, view, setVersion, setFile, setMode } = session;
  const data = view.data;
  return (
    <>
      <Message text={[action.error?.message, data?.message].find(Boolean)} />
      <ViewStatus
        pending={view.isPending}
        error={view.isError ? (view.error as Error) : null}
        onRetry={() => void view.refetch()}
        onReturnSource={async () => {
          if (await leaveEditor()) {
            setVersion("source");
            setFile("SKILL.md");
            setMode("source");
          }
        }}
        l={l}
      />
    </>
  );
}
