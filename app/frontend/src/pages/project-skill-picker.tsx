import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ProjectSkill, ProjectStatus } from "@shared/project-types";
import { api } from "@/api/client";
import {
  matchesNordicSkill,
  NordicSkillList,
} from "@/components/nordic-skill-list";
import { Button, Message } from "@/components/ui";
import { useT, useUiSettings } from "@/settings/react";

export type ProjectSkillSelection = {
  project: string;
  add: string[];
  remove: string[];
};

function canEditProjectSkill(installed: boolean, skill?: ProjectSkill) {
  if (installed) return skill?.state === "managed";
  return skill?.available !== false && skill?.state !== "conflict";
}

export async function applyProjectSkillSelection(
  selection: ProjectSkillSelection,
  apply: (
    project: string,
    skill: string,
    action: "install" | "remove"
  ) => Promise<unknown>
) {
  const failures = new Map<string, string>();
  for (const [action, names] of [
    ["install", selection.add],
    ["remove", selection.remove],
  ] as const) {
    for (const name of names) {
      try {
        await apply(selection.project, name, action);
      } catch (error) {
        failures.set(
          name,
          error instanceof Error ? error.message : String(error)
        );
      }
    }
  }
  return failures;
}

export function ProjectSkillPicker({
  status,
  inventory,
  busy,
  onApply,
}: {
  status: ProjectStatus;
  inventory: string[];
  busy: boolean;
  onApply: (selection: ProjectSkillSelection) => Promise<Map<string, string>>;
}) {
  const t = useT();
  const { settings } = useUiSettings();
  const l = (ja: string, en: string) => (settings.locale === "ja" ? ja : en);
  const [search, setSearch] = useState("");
  const [selection, setSelection] = useState<Map<string, boolean>>(new Map());
  const [failures, setFailures] = useState<Map<string, string>>(new Map());
  const catalog = useQuery({
    queryKey: ["global", true],
    queryFn: () => api.global(true),
  });
  const metadata = new Map(catalog.data?.rows.map((row) => [row.name, row]));
  const projectSkills = new Map(status.skills.map((row) => [row.name, row]));
  const rows = [...new Set([...inventory, ...projectSkills.keys()])]
    .sort()
    .map((name) => {
      const skill = projectSkills.get(name);
      const catalogRow = metadata.get(name);
      const installed = Boolean(skill?.locations.length);
      return {
        ...catalogRow,
        name,
        displayName: skill?.displayName,
        description: skill?.description || catalogRow?.description || "",
        installed,
        state: skill?.state,
        editable: canEditProjectSkill(installed, skill),
      };
    });
  const changed = rows.filter(
    (row) =>
      row.editable &&
      selection.has(row.name) &&
      selection.get(row.name) !== row.installed
  );
  const add = changed.filter((row) => !row.installed).map((row) => row.name);
  const remove = changed.filter((row) => row.installed).map((row) => row.name);
  const filtered = rows.filter((row) => matchesNordicSkill(row, search.trim()));
  const heading = l("プロジェクトのスキル", "Project skills");

  async function applySelection() {
    if (busy || changed.length === 0) return;
    if (
      remove.length &&
      !window.confirm(
        l(
          `${remove.join("、")} を削除しますか？コミットすると全員のリポジトリから削除されます。`,
          `Remove ${remove.join(", ")}? Once committed, this removes these skills for everyone using this repository.`
        )
      )
    )
      return;
    const failed = await onApply({ project: status.project.name, add, remove });
    setFailures(failed);
    setSelection(new Map());
  }

  return (
    <section
      className="mb-6 min-w-0 rounded-[var(--radius-lg)] border border-[var(--color-rule)] bg-[var(--surface)]"
      aria-label={heading}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-[var(--color-rule)] p-3">
        <h3 className="mr-auto text-sm font-semibold">{heading}</h3>
        <input
          type="search"
          aria-label={l("プロジェクトのスキルを検索", "Search project skills")}
          placeholder={t("filter.placeholder")}
          className="h-9 w-full min-w-0 rounded-[var(--radius-sm)] border border-[var(--color-rule)] px-2.5 text-sm sm:w-56"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <Button
          variant="primary"
          disabled={busy || changed.length === 0}
          onClick={() => void applySelection()}
        >
          {l("変更を適用", "Apply changes")}
        </Button>
        <span role="status" className="text-xs text-[var(--color-ink-2)]">
          {busy
            ? l("処理中…", "Working…")
            : l(
                `追加 ${add.length} · 削除 ${remove.length}`,
                `${add.length} add · ${remove.length} remove`
              )}
        </span>
      </div>
      {failures.size ? (
        <div className="px-3">
          <Message
            text={[...failures]
              .map(([name, error]) => `${name}: ${error}`)
              .join(" · ")}
          />
        </div>
      ) : null}
      {filtered.length ? (
        <div className="max-h-[55vh] overflow-auto">
          <NordicSkillList
            rows={filtered}
            label={heading}
            skillLabel={l("スキル", "Skill")}
            columns={[
              {
                label: l("追加済み", "Included"),
                width: 104,
                render: (row) => (
                  <label className="flex flex-wrap items-center gap-1.5 text-xs">
                    <input
                      type="checkbox"
                      aria-label={l(
                        `${row.name} をこのプロジェクトに含める`,
                        `Include ${row.name} in this project`
                      )}
                      checked={selection.get(row.name) ?? row.installed}
                      disabled={busy || !row.editable}
                      onChange={(event) => {
                        const checked = event.target.checked;
                        setSelection((current) =>
                          new Map(current).set(row.name, checked)
                        );
                      }}
                    />
                    {row.state &&
                    row.state !== "managed" &&
                    row.state !== "missing"
                      ? t(`project.state.${row.state}`)
                      : null}
                  </label>
                ),
              },
            ]}
          />
        </div>
      ) : (
        <p className="nordic-empty">
          {l("一致するスキルがありません", "No matching skills")}
        </p>
      )}
    </section>
  );
}
