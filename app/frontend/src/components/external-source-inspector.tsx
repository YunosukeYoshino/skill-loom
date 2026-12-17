import { Link } from "@tanstack/react-router";
import type { ExternalSourcesPayload } from "@shared/api-types";
import { useT } from "@/settings/react";
import { githubRepoUrl } from "@/pages/github-repo-url";

interface ExternalSourceInspectorProps {
  source: ExternalSourcesPayload["sources"][number];
  status: string;
}

export const ExternalSourceInspector = ({
  source,
  status,
}: ExternalSourceInspectorProps) => {
  const t = useT();
  const sourceUrl = githubRepoUrl(source.source);
  return (
    <section
      className="refined-detail-panel external-source-inspector"
      aria-label={source.source}
    >
      <p className="external-eyebrow">{t("sources.repository")}</p>
      <h2>{source.source}</h2>
      <p className="external-source-description">{source.skills.join(", ")}</p>
      <dl>
        <div>
          <dt>{t("sources.skills")}</dt>
          <dd>{source.skills.length}</dd>
        </div>
        <div>
          <dt>{t("sources.status")}</dt>
          <dd>{status}</dd>
        </div>
      </dl>
      {sourceUrl ? (
        <a
          href={sourceUrl}
          target="_blank"
          rel="noreferrer"
          className="refined-button refined-button-secondary"
        >
          GitHub ↗
        </a>
      ) : null}
      <Link
        to="/external-sources/$source"
        params={{ source: source.source }}
        className="refined-button refined-button-primary"
      >
        {t("sources.browse", { count: source.skills.length })}
      </Link>
    </section>
  );
};
