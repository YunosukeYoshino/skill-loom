import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ApiError, api } from "@/api/client";
import { useConfirm } from "@/components/dialog";
import { useUiSettings } from "@/settings/react";
import type { ProjectStatus } from "@shared/project-types";

async function syncAfterApproval(
  approve: (removed: string[], deck?: string) => Promise<boolean>,
  plan: () => Promise<ProjectStatus>,
  sync: (approved: string[]) => Promise<ProjectStatus | "unapproved">
): Promise<ProjectStatus | null> {
  let approved: string[] = [];
  for (;;) {
    const planned = await plan();
    const removed = planned.plan
      .filter((change) => change.action === "remove")
      .map((change) => change.name);
    if (!removed.every((name) => approved.includes(name))) {
      if (!(await approve(removed, planned.project.deck))) return null;
      approved = removed;
      continue;
    }
    const synced = await sync(approved);
    if (synced !== "unapproved") return synced;
  }
}

const unlessUnapproved = (error: Error) => {
  if (error instanceof ApiError && error.status === 409)
    return "unapproved" as const;
  throw error;
};

export function useDeckSync({
  project,
  force,
  onSynced,
}: {
  project: string;
  force: boolean;
  onSynced: () => void;
}) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { settings } = useUiSettings();
  const l = (ja: string, en: string) => (settings.locale === "ja" ? ja : en);
  return useMutation({
    mutationFn: async (revision: string | undefined) => {
      const target = project;
      const status = await syncAfterApproval(
        (removed, deck) =>
          confirm({
            title: l(
              `${target} を ${deck} に同期しますか？`,
              `Sync ${target} with ${deck}?`
            ),
            body: l(
              "デッキに無いスキルをこのプロジェクトから外します。コミットすると全員のリポジトリから削除されます。",
              "Skills that are not in the deck are removed from this project. Once committed, this removes them for everyone using this repository."
            ),
            details: [
              {
                label: l("外れるスキル", "Skills to remove"),
                value: removed.join(", "),
              },
            ],
            confirmLabel: l("外して同期", "Sync and remove"),
            tone: "danger",
          }),
        () => api.planProjectSync(target, force),
        (approved) =>
          api
            .syncProject(target, force, approved, revision)
            .catch(unlessUnapproved)
      );
      return status ? { target, status } : null;
    },
    onSuccess: (result) => {
      if (!result) return;
      onSynced();
      qc.setQueryData(["project", result.target], result.status);
    },
  });
}
