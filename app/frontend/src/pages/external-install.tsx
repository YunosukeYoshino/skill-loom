import type { UseMutationResult } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ApiError } from "@/api/client";
import { errMessage } from "@/api/messages";
import { Button } from "@/components/ui";
import { useT, useUiSettings } from "@/settings/react";

export type ExternalInstallRequest = { skills: string[]; replace?: string[] };

type ExternalInstall = Pick<
  UseMutationResult<unknown, Error, ExternalInstallRequest>,
  "error" | "variables" | "mutate"
>;

const isRefusedRequest = (error: Error) =>
  error instanceof ApiError && error.status < 500;

function InstallFailureDetails({
  message,
  source,
  skills,
}: {
  message: string;
  source: string;
  skills: string[];
}) {
  const t = useT();
  const { settings } = useUiSettings();
  const ja = settings.locale === "ja";
  return (
    <details className="mt-2">
      <summary className="inline-flex min-h-10 cursor-pointer items-center">
        {t("install.failedDetails")}
      </summary>
      <p className="m-0 max-h-60 overflow-auto rounded-[var(--radius-sm)] bg-[var(--surface)] p-2 font-[family-name:var(--font-mono)] text-xs whitespace-pre-wrap break-words">
        {message}
      </p>
      <p className="my-2">
        {ja
          ? "選択したスキルを閲覧して Fork できます。エラー文は詳細画面の Codex 入力欄に引き継がれます。"
          : "Inspect a selected skill and fork it. The error is carried into the detail page’s Codex prompt."}
      </p>
      <ul className="m-0 list-none space-y-1 p-0">
        {skills.map((name) => (
          <li key={name}>
            <Link
              to="/skills/$name"
              params={{ name }}
              search={{
                source,
                skillPath: undefined,
                draft: undefined,
                prompt: message,
              }}
              className="inline-flex min-h-10 items-center break-all text-[var(--color-accent)] underline underline-offset-4"
            >
              {name} · {ja ? "閲覧して Fork" : "Inspect and fork"}
            </Link>
          </li>
        ))}
      </ul>
    </details>
  );
}

export function InstallFailure({
  install: { error, variables, mutate },
  source,
}: {
  install: ExternalInstall;
  source: string;
}) {
  const t = useT();
  if (!error || !variables) return null;
  const message = errMessage(t, error) ?? "";
  const refused = isRefusedRequest(error);
  return (
    <section
      role="alert"
      className="mb-3 rounded-[var(--radius-md)] border border-[var(--color-warn)] bg-[var(--color-warn-soft)] p-3 text-sm"
    >
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-[1_1_16rem]">
          <strong>{t("install.failed")}</strong>
          <p className="m-0 [overflow-wrap:anywhere]">
            {refused ? message : t("install.failedNext")}
          </p>
        </div>
        <Button onClick={() => mutate(variables)}>{t("common.retry")}</Button>
      </div>
      {refused ? null : (
        <InstallFailureDetails
          message={message}
          source={source}
          skills={variables.skills}
        />
      )}
    </section>
  );
}
