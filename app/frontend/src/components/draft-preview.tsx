import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { SkillRow } from "@shared/api-types";
import { skillWorkspaceApi } from "@/api/skill-workspace";
import { useUiSettings } from "@/settings/react";
import { SafeMarkdown } from "./skill-workspace-content";

interface DraftPreviewProps {
  row: SkillRow;
}

export const DraftPreview = ({ row }: DraftPreviewProps) => {
  const { settings } = useUiSettings();
  const localize = (ja: string, en: string) =>
    settings.locale === "ja" ? ja : en;
  const preview = useQuery({
    queryKey: ["draft-preview", row.name, row.source],
    queryFn: ({ signal }) =>
      skillWorkspaceApi.view({ name: row.name }, "source", "SKILL.md", signal),
    retry: false,
  });

  return (
    <section
      className="draft-preview"
      aria-label={localize("下書きの内容", "Draft contents")}
    >
      <header className="draft-preview-header">
        <span className="draft-preview-path">{row.source}/SKILL.md</span>
        <Link
          to="/skills/$name"
          params={{ name: row.name }}
          search={{
            source: undefined,
            skillPath: undefined,
            prompt: undefined,
          }}
          className="refined-button refined-button-secondary"
        >
          {localize("ワークスペースを開く", "Open workspace")}
        </Link>
      </header>
      <div className="draft-preview-content" aria-busy={preview.isPending}>
        {preview.isPending ? (
          <p role="status">{localize("読み込み中…", "Loading draft…")}</p>
        ) : null}
        {preview.isError ? (
          <p role="alert">
            {localize(
              "内容を読み込めません。ワークスペースで確認してください。",
              "Could not load the draft. Open its workspace to review it."
            )}
          </p>
        ) : null}
        {preview.data?.html ? (
          <SafeMarkdown
            html={preview.data.html}
            failure={localize(
              "Markdownを表示できません。ワークスペースで確認してください。",
              "Cannot display Markdown. Open the workspace to review it."
            )}
          />
        ) : preview.data ? (
          <pre>{preview.data.content}</pre>
        ) : null}
        {preview.data?.truncated ? (
          <p>
            {localize(
              "プレビューは一部のみ表示しています。",
              "This preview is truncated."
            )}
          </p>
        ) : null}
      </div>
    </section>
  );
};
