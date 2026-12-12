import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";
import type { Translator } from "@/api/messages";
import { Button, Message, WorkbenchShell } from "@/components/ui";
import { useT, useUiSettings } from "@/settings/react";
import type { Project, ProjectPreview } from "@shared/project-types";
import {
  applyProjectSkillSelection,
  ProjectSkillPicker,
  type ProjectSkillSelection,
} from "./project-skill-picker";

const projectReasonKeys = {
  "unsafe project skill": "project.reason.unsafe",
  drifted: "project.state.drifted",
  "unmanaged conflict": "project.reason.conflict",
  unavailable: "project.state.unavailable",
  unchanged: "project.reason.unchanged",
} as const;

const registrationField =
  "h-9 min-w-0 w-full rounded-[var(--radius-sm)] border border-[var(--color-rule-strong)] bg-[var(--surface)] px-2.5";

function FolderIcon() {
  return (
    <svg
      aria-hidden="true"
      className="size-4 shrink-0"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 10h18" />
    </svg>
  );
}

function ProjectNavigation({
  projects,
  selected,
  busy,
  onSelect,
  onAdd,
}: {
  projects: Project[];
  selected: string;
  busy: boolean;
  onSelect: (name: string) => void;
  onAdd: () => void;
}) {
  const { settings } = useUiSettings();
  const ja = settings.locale === "ja";
  const heading = ja ? "登録済みプロジェクト" : "Registered projects";
  const addLabel = ja ? "プロジェクトを追加" : "Add a project";
  return (
    <section aria-label={heading} className="min-w-0">
      <header className="flex min-h-8 items-center justify-between gap-2 px-2 text-xs font-medium text-[var(--color-ink-2)]">
        <h2>{heading}</h2>
        <button
          type="button"
          aria-label={addLabel}
          title={addLabel}
          disabled={busy}
          onClick={onAdd}
          className="workbench-project-add cursor-pointer rounded-[var(--radius-sm)] hover:bg-[var(--color-accent-soft)] disabled:cursor-default"
        >
          <span aria-hidden="true">＋</span>
        </button>
      </header>
      <ul className="grid max-h-48 gap-0.5 overflow-y-auto px-1">
        {projects.map(({ name, path }) => (
          <li key={name} className="min-w-0">
            <button
              type="button"
              aria-current={name === selected ? "true" : undefined}
              title={path}
              disabled={busy}
              onClick={() => onSelect(name)}
              className="workbench-project-row flex w-full items-center gap-2 rounded-[var(--radius-sm)] text-left hover:bg-[var(--color-paper-2)] aria-current:bg-[var(--color-accent-soft)] aria-current:text-[var(--color-accent-text)]"
            >
              <FolderIcon />
              <span className="truncate">{name}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function projectChangeReason(
  t: Translator,
  reason?: string
): string | undefined {
  if (!reason || !Object.hasOwn(projectReasonKeys, reason)) return reason;
  return t(projectReasonKeys[reason as keyof typeof projectReasonKeys]);
}

// fallow-ignore-next-line complexity
export function ProjectsPage() {
  const t = useT();
  const qc = useQueryClient();
  const { settings } = useUiSettings();
  const l = (ja: string, en: string) => (settings.locale === "ja" ? ja : en);
  const [selected, setSelected] = useState("");
  const [name, setName] = useState("");
  const [path, setPath] = useState("");
  const [deck, setDeck] = useState("");
  const [manualPath, setManualPath] = useState(false);
  const [adding, setAdding] = useState(false);
  const [force, setForce] = useState(false);
  const [review, setReview] = useState<ProjectPreview | null>(null);
  const [imported, setImported] = useState("");
  const list = useQuery({ queryKey: ["projects"], queryFn: api.projects });
  const status = useQuery({
    queryKey: ["project", selected],
    queryFn: () => api.project(selected),
    enabled: !!selected,
  });
  const registration = useMutation({
    mutationFn: () => api.registerProject(name, path, deck || undefined),
    onSuccess: (p) => {
      selectProject(p.name);
      setName("");
      setPath("");
      setManualPath(false);
      setAdding(false);
      qc.invalidateQueries({ queryKey: ["projects"] });
    },
  });
  const folderPicker = useMutation({
    mutationFn: api.pickProjectFolder,
    onSuccess: ({ path: pickedPath }) => {
      if (pickedPath === null) return;
      setPath(pickedPath);
      setName((current) => current || (pickedPath.split("/").at(-1) ?? ""));
    },
  });
  const change = useMutation({
    mutationFn: ({
      action,
      skill,
      revision,
    }: {
      action: "install" | "update" | "remove" | "sync" | "preview";
      skill?: string;
      revision?: string;
    }) =>
      action === "sync" || action === "preview"
        ? api.syncProject(selected, force, action === "preview", revision)
        : api.projectSkill(
            selected,
            skill!,
            action,
            Boolean(revision),
            revision
          ),
    onSuccess: (data) => {
      setReview(null);
      qc.setQueryData(["project", selected], data);
    },
  });
  const skillSelection = useMutation({
    mutationFn: (selection: ProjectSkillSelection) =>
      applyProjectSkillSelection(selection, async (project, skill, action) => {
        const data = await api.projectSkill(project, skill, action);
        qc.setQueryData(["project", project], data);
      }),
    onMutate: () => setReview(null),
    onSuccess: (failures, selection) => {
      if (failures.size)
        return qc.invalidateQueries({
          queryKey: ["project", selection.project],
        });
    },
  });
  const preview = useMutation({
    mutationFn: (skill: string) => api.projectSkillPreview(selected, skill),
    onSuccess: setReview,
  });
  const unregister = useMutation({
    mutationFn: () => api.unregisterProject(selected),
    onSuccess: () => {
      selectProject("");
      qc.invalidateQueries({ queryKey: ["projects"] });
    },
  });
  const importSkill = useMutation({
    mutationFn: (skill: string) => api.importProjectSkill(selected, skill),
    onSuccess: (data) => {
      setImported(
        `${data.importedDraft.name}: ${l("Draft に取り込みました。Drafts で確認して昇格してください。", "Imported as a Draft. Review and promote it in Drafts.")}${data.message}`
      );
      qc.setQueryData(["project", selected], data);
      qc.invalidateQueries({ queryKey: ["drafts"] });
    },
  });
  function selectProject(project: string) {
    setAdding(false);
    if (project === selected) return;
    setSelected(project);
    setForce(false);
    setReview(null);
    setImported("");
    change.reset();
    preview.reset();
    importSkill.reset();
    unregister.reset();
  }
  const error =
    change.error ||
    preview.error ||
    importSkill.error ||
    unregister.error ||
    list.error ||
    status.error;
  const busy =
    change.isPending ||
    skillSelection.isPending ||
    unregister.isPending ||
    registration.isPending ||
    preview.isPending ||
    importSkill.isPending;
  const projects = list.data?.projects ?? [];
  const navigation = (
    <ProjectNavigation
      projects={projects}
      selected={selected}
      busy={busy || folderPicker.isPending}
      onSelect={selectProject}
      onAdd={() => {
        setAdding(true);
        if (!path && !folderPicker.isPending) folderPicker.mutate();
      }}
    />
  );
  return (
    <WorkbenchShell
      title={l("プロジェクト", "Projects")}
      current="projects"
      decks={list.data?.decks ?? []}
      projectNavigation={navigation}
    >
      <div className="mb-4 border-b border-[var(--color-rule)] pb-3 md:hidden">
        {navigation}
      </div>
      <Message text={error instanceof Error ? error.message : ""} />
      <Message text={imported} />
      {adding || (!list.isPending && !list.isError && !projects.length) ? (
        <form
          aria-labelledby="register-project-heading"
          className="mb-6 grid max-w-2xl gap-4 border-b border-[var(--color-rule)] pb-5"
          onSubmit={(e) => {
            e.preventDefault();
            if (!path || busy || folderPicker.isPending) return;
            registration.mutate();
          }}
        >
          <header className="flex items-center justify-between gap-2">
            <h2 id="register-project-heading" className="text-sm font-semibold">
              {l("プロジェクトを追加", "Add a project")}
            </h2>
            {adding && projects.length > 0 ? (
              <Button
                disabled={busy || folderPicker.isPending}
                onClick={() => setAdding(false)}
              >
                {l("閉じる", "Close")}
              </Button>
            ) : null}
          </header>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-3 rounded-[var(--radius-lg)] border border-[var(--color-rule)] bg-[var(--color-paper-2)] p-3">
            <span
              aria-hidden="true"
              className="grid size-10 shrink-0 place-items-center rounded-[var(--radius-md)] border border-[var(--color-rule-strong)] bg-[var(--surface)] text-[var(--color-accent-text)]"
            >
              <FolderIcon />
            </span>
            <div className="min-w-32 flex-1">
              <p className="font-semibold break-all">
                {path
                  ? (path.split("/").filter(Boolean).at(-1) ?? path)
                  : l("ローカルフォルダを追加", "Add a local folder")}
              </p>
              <p
                className={
                  path
                    ? "mt-0.5 font-mono text-xs break-all text-[var(--color-ink-2)]"
                    : "mt-0.5 text-xs text-[var(--color-ink-2)]"
                }
              >
                {path ||
                  l(
                    "スキルを管理するリポジトリを選択",
                    "Choose a repository to manage its skills"
                  )}
              </p>
            </div>
            <Button
              className={
                path
                  ? "min-h-9! justify-center"
                  : "min-h-9! justify-center border-[var(--color-rule-strong)]! bg-[var(--color-accent-soft)]! text-[var(--color-accent-text)] hover:border-[var(--color-accent)]!"
              }
              disabled={folderPicker.isPending || registration.isPending}
              onClick={() => folderPicker.mutate()}
            >
              {folderPicker.isPending
                ? l("選択中…", "Choosing…")
                : path
                  ? l("フォルダを変更…", "Change folder…")
                  : l("フォルダを選択…", "Choose folder…")}
            </Button>
          </div>
          {manualPath ? (
            <label className="grid gap-1.5 text-sm font-medium">
              {l("フォルダの絶対パス", "Absolute folder path")}
              <input
                autoFocus
                placeholder="/path/to/repository"
                value={path}
                onChange={(e) => setPath(e.target.value)}
                required
                className={`${registrationField} font-mono!`}
              />
            </label>
          ) : (
            <button
              type="button"
              className="w-fit cursor-pointer text-xs text-[var(--color-ink-2)] underline decoration-[var(--color-rule-strong)] underline-offset-3 hover:text-[var(--color-ink)]"
              onClick={() => setManualPath(true)}
            >
              {path
                ? l("パスを編集", "Edit path")
                : l("パスを手入力", "Enter path manually")}
            </button>
          )}
          {path || manualPath ? (
            <div className="grid gap-3 border-t border-[var(--color-rule)] pt-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
              <label className="grid gap-1.5 text-xs font-medium">
                {l("プロジェクト名", "Project name")}
                <input
                  placeholder="my-project"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  pattern="[a-z0-9][a-z0-9-]*"
                  className={registrationField}
                />
              </label>
              <label className="grid gap-1.5 text-xs font-medium">
                {l("デッキ（任意）", "Deck (optional)")}
                <select
                  value={deck}
                  onChange={(e) => setDeck(e.target.value)}
                  className={registrationField}
                >
                  <option value="">{l("デッキなし", "No deck")}</option>
                  {list.data?.decks.map((d) => (
                    <option key={d}>{d}</option>
                  ))}
                </select>
              </label>
              <Button
                type="submit"
                className="min-h-9! justify-center"
                disabled={busy || folderPicker.isPending}
              >
                {l("登録", "Register")}
              </Button>
            </div>
          ) : null}
          <Message text={folderPicker.error?.message} />
          <Message text={registration.error?.message} />
        </form>
      ) : null}
      {list.isPending || (selected && status.isPending) ? (
        <p>{l("読み込み中…", "Loading…")}</p>
      ) : null}
      {!selected && !list.isPending && !list.isError ? (
        <div className="grid min-h-48 content-center justify-items-center gap-2 text-center text-[var(--color-ink-2)]">
          <FolderIcon />
          <p className="font-medium">
            {projects.length
              ? l("プロジェクトを選択", "Select a project")
              : l(
                  "登録済みのプロジェクトはありません。",
                  "No projects registered."
                )}
          </p>
          {projects.length ? (
            <p className="text-xs">
              {l(
                "選んだリポジトリのスキルをここで管理します。",
                "Manage skills for the selected repository here."
              )}
            </p>
          ) : null}
        </div>
      ) : null}
      {status.data ? (
        <section>
          <header className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-[var(--color-rule)] pb-3">
            <div className="min-w-0">
              <h2 className="flex items-center gap-2 text-lg font-semibold">
                <FolderIcon />
                {status.data.project.name}
              </h2>
              <p className="break-all font-mono text-xs text-[var(--color-ink-2)]">
                {status.data.project.path}
              </p>
            </div>
            <Button
              disabled={busy || unregister.isPending}
              onClick={() => unregister.mutate()}
            >
              {l("登録解除（ファイルは保持）", "Unregister (keep files)")}
            </Button>
          </header>
          {status.data.state === "missing" ? (
            <p role="alert" className="mt-3">
              {l(
                "プロジェクトのパスが見つかりません。登録解除のみ可能です。",
                "Project directory is missing. Only unregister is available."
              )}
            </p>
          ) : (
            <>
              <p className="my-3 text-sm">
                {l(
                  "変更はリポジトリの diff に現れます。自動コミットは行いません。",
                  "Changes appear in this repository's diff. Nothing is committed automatically."
                )}
              </p>
              {status.data.dirty ? (
                <p role="alert" className="mb-3 text-sm">
                  {l(
                    "スキル関連パスに未コミットの変更があります。",
                    "Skill paths have uncommitted changes."
                  )}
                </p>
              ) : null}
              <label className="mb-3 block text-sm">
                <input
                  type="checkbox"
                  checked={force}
                  onChange={(e) => setForce(e.target.checked)}
                />{" "}
                {l(
                  "ローカル変更を上書き（force）",
                  "Overwrite local drift (force)"
                )}
              </label>
              <ProjectSkillPicker
                key={status.data.project.name}
                status={status.data}
                inventory={list.data?.inventory ?? []}
                busy={busy}
                onApply={skillSelection.mutateAsync}
              />
              {status.data.skills.length ? (
                <details className="mb-4 rounded-[var(--radius-lg)] border border-[var(--color-rule)] p-3">
                  <summary className="cursor-pointer text-sm font-medium">
                    {l(
                      "インストール済みスキルの詳細・管理",
                      "Manage installed skill details"
                    )}
                  </summary>
                  <div className="mt-2 overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr>
                          {[
                            l("スキル", "Skill"),
                            l("説明", "Description"),
                            l("状態", "Status"),
                            l("グローバル Active", "Global Active"),
                            l("操作", "Actions"),
                          ].map((h) => (
                            <th className="p-2" key={h}>
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {status.data.skills.map(
                          // fallow-ignore-next-line complexity
                          (s) => (
                            <tr key={s.name} className="border-t">
                              <td className="p-2">
                                {s.displayName}
                                <div className="text-xs">{s.name}</div>
                                <div className="text-xs">
                                  {s.locations.join(", ")}
                                </div>
                                {s.importError ? (
                                  <p className="text-xs text-red-600">
                                    {s.importError}
                                  </p>
                                ) : null}
                              </td>
                              <td className="p-2">{s.description}</td>
                              <td className="p-2">
                                {t(`project.state.${s.state}`)}
                                <div className="max-w-40 break-all text-xs">
                                  {s.sourceVersion}
                                </div>
                              </td>
                              <td className="p-2">
                                {s.globalActive ? (
                                  <span>
                                    {l(
                                      "グローバルとプロジェクトの両方に存在。Claude Code は personal が優先。Codex は両方を表示する場合があります。",
                                      "Both global and project. Claude Code: personal wins. Codex may list both."
                                    )}
                                  </span>
                                ) : (
                                  "—"
                                )}
                              </td>
                              <td className="p-2">
                                <div className="flex gap-2">
                                  <Button
                                    disabled={
                                      busy ||
                                      !s.available ||
                                      !s.locations.length
                                    }
                                    onClick={() => preview.mutate(s.name)}
                                  >
                                    {l(
                                      "更新差分・管理に追加",
                                      "Review update / adopt"
                                    )}
                                  </Button>
                                  {!s.inventory ? (
                                    <Button
                                      disabled={busy || !s.importable}
                                      onClick={() => importSkill.mutate(s.name)}
                                    >
                                      {l("Draft に取り込む", "Import as Draft")}
                                    </Button>
                                  ) : null}
                                  <Button
                                    disabled={busy || !s.locations.length}
                                    onClick={() => {
                                      if (
                                        window.confirm(
                                          l(
                                            `${s.name} を削除しますか？コミットすると全員のリポジトリから削除されます。`,
                                            `Remove ${s.name}? Once committed, this removes the skill for everyone using this repository.`
                                          )
                                        )
                                      )
                                        change.mutate({
                                          action: "remove",
                                          skill: s.name,
                                        });
                                    }}
                                  >
                                    {l("削除", "Remove")}
                                  </Button>
                                </div>
                              </td>
                            </tr>
                          )
                        )}
                      </tbody>
                    </table>
                  </div>
                </details>
              ) : null}
              {review ? (
                <section
                  className="my-4 rounded border p-3"
                  aria-label={l("更新差分", "Update diff")}
                >
                  <h3>{review.skill}</h3>
                  <pre className="max-h-96 overflow-auto text-xs whitespace-pre-wrap">
                    {review.diff}
                  </pre>
                  <p>
                    {l(
                      "確認するとローカルの内容を Inventory の内容で置き換えます。",
                      "Confirming replaces local content with the Inventory source."
                    )}
                  </p>
                  <Button
                    disabled={busy}
                    onClick={() =>
                      change.mutate({
                        action: "update",
                        skill: review.skill,
                        revision: review.revision,
                      })
                    }
                  >
                    {l("差分を確認して更新", "Confirm reviewed update")}
                  </Button>
                  <Button onClick={() => setReview(null)}>
                    {l("キャンセル", "Cancel")}
                  </Button>
                </section>
              ) : null}
              {status.data.project.deck ? (
                <section className="mt-6 border-t pt-3">
                  <h3>
                    {l("追加操作: デッキ同期", "Optional: deck sync")} ·{" "}
                    {status.data.project.deck}
                  </h3>
                  {status.data.deckError ? (
                    <p role="alert">{status.data.deckError}</p>
                  ) : null}
                  <Button
                    disabled={busy || Boolean(status.data.deckError)}
                    onClick={() => change.mutate({ action: "preview" })}
                  >
                    {l("同期プレビュー", "Preview sync")}
                  </Button>
                  <Button
                    disabled={
                      busy ||
                      Boolean(status.data.deckError) ||
                      (force &&
                        status.data.skills.some((s) => s.state === "drifted") &&
                        !status.data.review)
                    }
                    onClick={() =>
                      change.mutate({
                        action: "sync",
                        revision: status.data?.review?.revision,
                      })
                    }
                  >
                    {force
                      ? l(
                          "差分を確認して強制同期",
                          "Confirm reviewed force sync"
                        )
                      : l("デッキ同期", "Sync deck")}
                  </Button>
                </section>
              ) : null}
              {status.data.review ? (
                <pre className="max-h-96 overflow-auto text-xs whitespace-pre-wrap">
                  {status.data.review.diff}
                </pre>
              ) : null}
              {status.data.plan.length ? (
                <details className="mt-4" open>
                  <summary>{l("デッキ同期計画", "Deck sync plan")}</summary>
                  <ul>
                    {status.data.plan.map((c) => (
                      <li key={c.name}>
                        {c.name}: {t(`project.action.${c.action}`)}{" "}
                        {projectChangeReason(t, c.reason)}
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
              <p className="mt-4 text-xs">
                <a href="https://code.claude.com/docs/en/skills#run-a-same-named-skill-from-an-added-directory">
                  {t("project.claudeDocs")}
                </a>{" "}
                ·{" "}
                <a href="https://developers.openai.com/codex/skills/">
                  {t("project.codexDocs")}
                </a>
              </p>
            </>
          )}
        </section>
      ) : null}
    </WorkbenchShell>
  );
}
