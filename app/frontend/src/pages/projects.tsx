import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";
import type { Translator } from "@/api/messages";
import { Button, Message, WorkbenchShell } from "@/components/ui";
import { useT, useUiSettings } from "@/settings/react";
import type { ProjectPreview } from "@shared/project-types";

const projectReasonKeys = {
  "unsafe project skill": "project.reason.unsafe",
  drifted: "project.state.drifted",
  "unmanaged conflict": "project.reason.conflict",
  unavailable: "project.state.unavailable",
  unchanged: "project.reason.unchanged",
} as const;

const registrationField =
  "min-h-10 w-full rounded-[var(--radius-sm)] border border-[var(--color-rule)] bg-[var(--color-paper-2)] px-3 text-sm";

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
  const [skill, setSkill] = useState("");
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
      setSelected(p.name);
      setName("");
      setPath("");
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
  const preview = useMutation({
    mutationFn: (skill: string) => api.projectSkillPreview(selected, skill),
    onSuccess: setReview,
  });
  const unregister = useMutation({
    mutationFn: () => api.unregisterProject(selected),
    onSuccess: () => {
      setSelected("");
      setReview(null);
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
  const error =
    registration.error ||
    change.error ||
    preview.error ||
    importSkill.error ||
    unregister.error ||
    list.error ||
    status.error;
  const busy =
    change.isPending ||
    registration.isPending ||
    preview.isPending ||
    importSkill.isPending;
  return (
    <WorkbenchShell
      title={l("プロジェクト", "Projects")}
      current="projects"
      decks={list.data?.decks ?? []}
    >
      <p className="mb-4 text-sm">
        {l(
          "リポジトリのスキルを閲覧・管理します。グローバルの状態は変更しません。",
          "Browse and manage repository skills without changing global state."
        )}
      </p>
      <Message text={error instanceof Error ? error.message : ""} />
      <Message text={imported} />
      <form
        aria-labelledby="register-project-heading"
        className="mb-4 grid max-w-2xl gap-4 rounded-[var(--radius-lg)] border border-[var(--color-rule)] bg-[var(--surface)] p-4 shadow-[var(--shadow-lift)] sm:p-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (folderPicker.isPending) return;
          registration.mutate();
        }}
      >
        <h2 id="register-project-heading" className="text-base font-semibold">
          {l("プロジェクトを追加", "Add a project")}
        </h2>
        <div className="grid min-w-0 gap-1.5">
          <label htmlFor="project-folder-path" className="text-sm font-medium">
            {l("フォルダの絶対パス", "Absolute folder path")}
          </label>
          <div className="flex min-h-10 min-w-0 rounded-[var(--radius-sm)] border border-[var(--color-rule)] bg-[var(--color-paper-2)] focus-within:border-[var(--color-rule-strong)]">
            <input
              id="project-folder-path"
              placeholder="/path/to/repository"
              value={path}
              title={path || undefined}
              onChange={(e) => setPath(e.target.value)}
              required
              className="min-w-0 flex-1 px-3 font-[family-name:var(--font-mono)]! text-sm placeholder:text-[var(--color-ink-2)]"
            />
            <button
              type="button"
              className="inline-flex min-w-28 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-r-[var(--radius-sm)] border-l border-[var(--color-rule)] bg-[var(--surface)] px-3 text-sm font-medium hover:bg-[var(--color-paper-3)] disabled:cursor-not-allowed disabled:opacity-60"
              disabled={folderPicker.isPending || registration.isPending}
              onClick={() => folderPicker.mutate()}
            >
              <svg
                aria-hidden="true"
                className="size-4 shrink-0"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 10h18" />
              </svg>
              {folderPicker.isPending
                ? l("選択中…", "Choosing…")
                : l("参照…", "Browse…")}
            </button>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
          <label className="grid gap-1.5 text-sm font-medium">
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
          <label className="grid gap-1.5 text-sm font-medium">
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
            variant="primary"
            className="h-10 min-w-24 justify-center"
            disabled={busy || folderPicker.isPending}
          >
            {l("登録", "Register")}
          </Button>
        </div>
        <Message text={folderPicker.error?.message} />
      </form>
      <div className="mb-5 flex flex-wrap gap-2 empty:hidden">
        {list.data?.projects.map((p) => (
          <Button
            key={p.name}
            onClick={() => {
              setSelected(p.name);
              setReview(null);
              setImported("");
              change.reset();
            }}
            aria-pressed={selected === p.name}
          >
            {p.name}
          </Button>
        ))}
      </div>
      {list.isPending ? (
        <p>{l("読み込み中…", "Loading…")}</p>
      ) : !list.data?.projects.length ? (
        <p className="max-w-2xl rounded-[var(--radius-lg)] border border-dashed border-[var(--color-rule)] bg-[var(--color-paper-2)] px-4 py-5 text-center text-sm text-[var(--color-ink-2)]">
          {l("プロジェクトはまだありません。", "No projects yet.")}
        </p>
      ) : null}
      {selected && status.isPending ? (
        <p>{l("読み込み中…", "Loading…")}</p>
      ) : null}
      {status.data ? (
        <section>
          <h2 className="text-lg font-semibold">{status.data.project.name}</h2>
          <p className="mb-3 break-all text-sm">{status.data.project.path}</p>
          <Button
            disabled={busy || unregister.isPending}
            onClick={() => unregister.mutate()}
          >
            {l("登録解除（ファイルは保持）", "Unregister (keep files)")}
          </Button>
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
              <form
                className="mb-4 flex flex-wrap gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  change.mutate({ action: "install", skill });
                }}
              >
                <select
                  aria-label={l("Inventory スキル", "Inventory skill")}
                  value={skill}
                  onChange={(e) => setSkill(e.target.value)}
                  required
                  className="rounded border p-2"
                >
                  <option value="">
                    {l("スキルを選択", "Select a skill")}
                  </option>
                  {list.data?.inventory.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
                <Button type="submit" disabled={busy || !skill}>
                  {l("インストール", "Install")}
                </Button>
              </form>
              <div className="overflow-x-auto">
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
                                  busy || !s.available || !s.locations.length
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
              {!status.data.skills.length ? (
                <p>{l("スキルはありません。", "No project skills.")}</p>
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
