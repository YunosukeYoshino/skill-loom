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
      skillWorkspaceApi.draft(row.name, row.source, signal),
    retry: false,
  });

  return (
    <section
      className="draft-preview"
      aria-label={localize("下書きの内容", "Draft contents")}
    >
      <header className="draft-preview-header">
        <span className="draft-preview-path">{row.source}/SKILL.md</span>
        {preview.data?.workspaceAvailable ? (
          <Link
            to="/skills/$name"
            params={{ name: row.name }}
            search={{
              source: undefined,
              skillPath: undefined,
              draft: row.source,
              prompt: undefined,
            }}
            className="refined-button refined-button-secondary"
          >
            {localize("ワークスペースを開く", "Open workspace")}
          </Link>
        ) : null}
      </header>
      <div className="draft-preview-content" aria-busy={preview.isPending}>
        {preview.isPending ? (
          <p role="status">{localize("読み込み中…", "Loading draft…")}</p>
        ) : null}
        {preview.isError ? (
          <p role="alert">
            {localize(
              "下書きの内容を読み込めません。再読み込みして確認してください。",
              "Could not load the draft. Reload to try again."
            )}
          </p>
        ) : null}
        {preview.data?.html ? (
          <SafeMarkdown
            html={preview.data.html}
            failure={localize(
              "下書きのMarkdownを表示できません。",
              "Cannot display the draft Markdown."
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
