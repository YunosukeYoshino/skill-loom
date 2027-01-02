import type {
  ApiMessage,
  ApiNotice,
  ExternalPreviewPayload,
  InstalledExternal,
} from "@shared/api-types";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { ApiError, api } from "@/api/client";
import { errMessage, renderApiMessage } from "@/api/messages";
import { Button, Message } from "@/components/ui";
import { useT, useUiSettings } from "@/settings/react";

type ExternalInstallRequest = { skills: string[]; replace?: string[] };

type ExternalImport = {
  added: string[];
  commitNote: string;
  notices: ApiNotice[];
};

declare module "@tanstack/history" {
  interface HistoryState {
    externalImport?: ExternalImport;
  }
}

function externalImport(message: ApiMessage, added: string[]): ExternalImport {
  const notices = [message]
    .flat()
    .filter((notice) => typeof notice !== "string");
  const installed = notices.find(({ code }) => code === "api.installedGlobal");
  return {
    added,
    commitNote: String(installed?.params?.commitNote ?? ""),
    notices: notices.filter((notice) => notice !== installed),
  };
}

export function useExternalInstall({
  source,
  deck,
  history,
  preview = { source, rows: [] },
}: {
  source: string;
  deck: string;
  history: "push" | "replace";
  preview?: Pick<ExternalPreviewPayload, "source" | "rows">;
}) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const router = useRouter();
  const refreshInventory = () => {
    for (const queryKey of [
      ["workbench"],
      ["global"],
      ["external-sources"],
      ["external-source"],
      ["source-pins"],
    ])
      void qc.invalidateQueries({ queryKey });
    void qc.invalidateQueries({
      queryKey: ["external-preview"],
      refetchType: "none",
    });
  };
  return useMutation({
    mutationFn: ({ skills, replace }: ExternalInstallRequest) =>
      api.installExternal(source, skills, deck, replace),
    onMutate: () => ({
      startedAt: router.latestLocation.href,
      installed: new Set(
        preview.rows
          .filter((row) => row.state !== "missing")
          .map((row) => row.name)
      ),
    }),
    onSuccess: (data, { skills, replace = [] }, { startedAt, installed }) => {
      refreshInventory();
      if (deck) qc.setQueryData(["project-deck", deck, true], data);
      if (router.latestLocation.href !== startedAt) return;
      if (deck) {
        void navigate({
          to: "/project-decks/$deckName",
          params: { deckName: deck },
          search: { catalog: true },
        });
        return;
      }
      void navigate({
        to: "/external-sources/$source",
        params: { source: preview.source },
        state: {
          externalImport: externalImport(
            data.message,
            skills.filter(
              (name) => replace.includes(name) || !installed.has(name)
            )
          ),
        },
        replace: history === "replace",
      });
    },
    onError: refreshInventory,
  });
}

type ExternalInstall = ReturnType<typeof useExternalInstall>;

export function ImportedNotice({
  imported,
  installed,
}: {
  imported: ExternalImport;
  installed: InstalledExternal[];
}) {
  const t = useT();
  const present = installed
    .map((skill) => skill.name)
    .filter((name) => imported.added.includes(name));
  if (imported.added.length && !present.length) return null;
  const summary = present.length
    ? t("api.installedExternal", {
        names: present.join(", "),
        commitNote: imported.commitNote,
      })
    : t("install.nothingNew") + imported.commitNote;
  return (
    <Message
      text={[summary, renderApiMessage(t, imported.notices)]
        .filter(Boolean)
        .join(" / ")}
    />
  );
}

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
      <summary className="w-fit cursor-pointer py-2.5">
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
