import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { SkillRow } from "@shared/api-types";
import type { ProjectSkill, ProjectStatus } from "@shared/project-types";
import { api } from "@/api/client";
import {
  matchesNordicSkill,
  NordicSkillList,
  useNordicSkillInspector,
} from "@/components/nordic-skill-list";
import { useOptionalConfirm } from "@/components/dialog";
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

function projectSkillSubtitle(skill?: ProjectSkill, catalogRow?: SkillRow) {
  return skill?.locations[0] || catalogRow?.source || catalogRow?.category;
}

type SkillActions = {
  onPreview: (name: string) => void;
  onImport: (name: string) => void;
  onRemove: (name: string) => void;
};

function ProjectSkillActions({
  skill,
  busy,
  onPreview,
  onImport,
  onRemove,
}: SkillActions & { skill: ProjectSkill; busy: boolean }) {
  const { settings } = useUiSettings();
  const ja = settings.locale === "ja";
  const actions = [
    {
      label: ja ? "更新差分・管理に追加" : "Review update / adopt",
      icon: "M4 6h16M4 12h16m-4-3v6M4 18h9",
      disabled: !skill.available || !skill.locations.length,
      run: onPreview,
    },
    ...(!skill.inventory
      ? [
          {
            label: ja ? "Draft に取り込む" : "Import as Draft",
            icon: "M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4",
            disabled: !skill.importable,
            run: onImport,
          },
        ]
      : []),
    {
      label: ja ? "削除" : "Remove",
      icon: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v7m4-7v7",
      disabled: !skill.locations.length,
      run: onRemove,
    },
  ];
  return (
    <div className="flex items-center gap-0.5">
      {actions.map(({ label, icon, disabled, run }) => (
        <Button
          key={label}
          type="button"
          aria-label={ja ? `${skill.name}: ${label}` : `${label} ${skill.name}`}
          title={label}
          className="nordic-project-skill-action"
          disabled={busy || disabled}
          onClick={() => run(skill.name)}
        >
          <svg
            aria-hidden="true"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d={icon} />
          </svg>
        </Button>
      ))}
    </div>
  );
}

function ProjectSkillDetails({
  row,
}: {
  row: {
    name: string;
    displayName?: string;
    description: string;
    skill?: ProjectSkill;
  };
}) {
  const { settings } = useUiSettings();
  const ja = settings.locale === "ja";
  return (
    <>
      <p className="projects-eyebrow">{ja ? "スキル詳細" : "Skill details"}</p>
      <header>
        <h2>{row.displayName || row.name}</h2>
      </header>
      {row.description ? (
        <p className="nordic-skill-full-description">{row.description}</p>
      ) : null}
      {row.skill ? (
        <section>
          <h3>{ja ? "配置場所" : "Locations"}</h3>
          {row.skill.locations.map((location) => (
            <div key={location} className="break-all">
              <small>{location}</small>
            </div>
          ))}
          {row.skill.sourceVersion ? (
            <small className="break-all">{row.skill.sourceVersion}</small>
          ) : null}
          {row.skill.globalActive ? (
            <p>
              {ja
                ? "グローバルとプロジェクトの両方に存在。Claude Code は personal が優先。Codex は両方を表示する場合があります。"
                : "Both global and project. Claude Code: personal wins. Codex may list both."}
            </p>
          ) : null}
          <Message text={row.skill.importError} />
        </section>
      ) : null}
    </>
  );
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

async function confirmProjectRemoval(
  confirm: ReturnType<typeof useOptionalConfirm>,
  remove: string[],
  l: (ja: string, en: string) => string
): Promise<boolean> {
  if (!remove.length) return true;
  const title = l(
    `${remove.join("、")} を削除しますか？`,
    `Remove ${remove.join(", ")}?`
  );
  const body = l(
    "コミットすると全員のリポジトリから削除されます。",
    "Once committed, this removes these skills for everyone using this repository."
  );
  if (confirm) {
    return confirm({
      title,
      body,
      confirmLabel: l("削除", "Remove"),
      tone: "danger",
    });
  }
  return window.confirm(`${title} ${body}`);
}

function buildProjectSkillRows(
  inventory: string[],
  statusSkills: ProjectStatus["skills"],
  catalogRows: SkillRow[] = []
) {
  const metadata = new Map(catalogRows.map((row) => [row.name, row]));
  const projectSkills = new Map(statusSkills.map((row) => [row.name, row]));
  return [...new Set([...inventory, ...projectSkills.keys()])]
    .sort()
    .map((name) => {
      const skill = projectSkills.get(name);
      const catalogRow = metadata.get(name);
      const installed = Boolean(
        skill?.locations.length && skill.state !== "missing"
      );
      return {
        ...catalogRow,
        name,
        displayName: skill?.displayName,
        subtitle: projectSkillSubtitle(skill, catalogRow),
        description: skill?.description || catalogRow?.description || "",
        installed,
        skill,
        editable: canEditProjectSkill(installed, skill),
      };
    });
}

function derivePickerState(
  rows: ReturnType<typeof buildProjectSkillRows>,
  selection: Map<string, boolean>,
  installedOnly: boolean,
  search: string,
  selectedName?: string
) {
  const changed = rows.filter(
    (row) =>
      row.editable &&
      selection.has(row.name) &&
      selection.get(row.name) !== row.installed
  );
  const add = changed.filter((row) => !row.installed).map((row) => row.name);
  const remove = changed.filter((row) => row.installed).map((row) => row.name);
  const filtered = rows.filter(
    (row) =>
      (!installedOnly || row.installed) &&
      matchesNordicSkill(row, search.trim())
  );
  const selected =
    rows.find((row) => row.name === selectedName) ||
    filtered.find((row) => row.installed) ||
    filtered[0];
  return { changed, add, remove, filtered, selected };
}

export function ProjectSkillPicker({
  status,
  inventory,
  busy,
  onApply,
  ...actions
}: {
  status: ProjectStatus;
  inventory: string[];
  busy: boolean;
  onApply: (selection: ProjectSkillSelection) => Promise<Map<string, string>>;
} & SkillActions) {
  const t = useT();
  const confirm = useOptionalConfirm();
  const { settings } = useUiSettings();
  const l = (ja: string, en: string) => (settings.locale === "ja" ? ja : en);
  const [search, setSearch] = useState("");
  const { selectedName, inspectorRef, selectSkill } = useNordicSkillInspector();
  const [installedOnly, setInstalledOnly] = useState(false);
  const [selection, setSelection] = useState<Map<string, boolean>>(new Map());
  const [failures, setFailures] = useState<Map<string, string>>(new Map());
  const catalog = useQuery({
    queryKey: ["global", true],
    queryFn: () => api.global(true),
  });
  const rows = buildProjectSkillRows(
    inventory,
    status.skills,
    catalog.data?.rows
  );
  const { changed, add, remove, filtered, selected } = derivePickerState(
    rows,
    selection,
    installedOnly,
    search,
    selectedName
  );
  const heading = l("プロジェクトのスキル", "Project skills");

  async function applySelection() {
    if (busy || changed.length === 0) return;
    if (!(await confirmProjectRemoval(confirm, remove, l))) return;
    const failed = await onApply({ project: status.project.name, add, remove });
    setFailures(failed);
    setSelection(new Map());
  }

  return (
    <section
      className="projects-skill-picker mb-6 min-w-0 bg-[var(--surface)]"
      aria-label={heading}
    >
      <div className="projects-skill-toolbar">
        <h3 className="mr-auto text-sm font-semibold">{heading}</h3>
        <label className="flex items-center gap-1.5 text-xs">
          <input
            type="checkbox"
            checked={installedOnly}
            onChange={(event) => setInstalledOnly(event.target.checked)}
          />
          {l("追加済みのみ", "Installed only")}
        </label>
        <input
          type="search"
          aria-label={l("プロジェクトのスキルを検索", "Search project skills")}
          placeholder={t("filter.placeholder")}
          className="h-9 w-full min-w-0 rounded-[var(--radius-sm)] border border-[var(--color-rule)] px-2.5 text-sm sm:w-56"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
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
      <div className="nordic-project-skill-body">
        <div className="projects-skill-list">
          {filtered.length ? (
            <NordicSkillList
              rows={filtered}
              label={heading}
              skillLabel={l("スキル", "Skill")}
              selected={selected?.name}
              onSelect={selectSkill}
              columns={[
                {
                  label: l("追加済み", "Included"),
                  width: 94,
                  cellClassName: "nordic-project-skill-included",
                  render: (row) => (
                    <div className="flex flex-col items-start gap-1">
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
                      {row.skill ? (
                        <span className="nordic-project-skill-badge">
                          {t(`project.state.${row.skill.state}`)}
                        </span>
                      ) : null}
                      {row.skill?.globalActive ? (
                        <span
                          className="nordic-project-skill-badge"
                          title={l("グローバルで有効", "Active globally")}
                        >
                          {l("グローバル", "Global")}
                        </span>
                      ) : null}
                    </div>
                  ),
                },
                {
                  label: l("操作", "Actions"),
                  width: 156,
                  cellClassName: "nordic-project-skill-operations",
                  render: (row) =>
                    row.skill ? (
                      <ProjectSkillActions
                        skill={row.skill}
                        busy={busy}
                        {...actions}
                      />
                    ) : null,
                },
              ]}
            />
          ) : (
            <p className="nordic-empty">
              {l("一致するスキルがありません", "No matching skills")}
            </p>
          )}
        </div>
        <aside
          ref={inspectorRef}
          className="nordic-skill-inspector nordic-project-skill-inspector refined-detail-panel"
          tabIndex={-1}
          aria-label={l("スキル詳細", "Skill details")}
        >
          {selected ? (
            <ProjectSkillDetails row={selected} />
          ) : (
            <p>{l("スキルを選択", "Select a skill")}</p>
          )}
          <section
            className="projects-selection-review"
            aria-label={l("変更内容", "Project changes")}
          >
            <h3>{l("変更内容", "Project changes")}</h3>
            <p role="status" aria-live="polite">
              {busy
                ? l("処理中…", "Working…")
                : l(
                    `追加 ${add.length} · 削除 ${remove.length}`,
                    `${add.length} add · ${remove.length} remove`
                  )}
            </p>
            {changed.length ? (
              <ul>
                {changed.map((row) => (
                  <li key={row.name}>
                    <span aria-hidden="true">{row.installed ? "−" : "+"}</span>{" "}
                    <span className="sr-only">
                      {row.installed
                        ? l("削除", "Remove")
                        : l("追加", "Add")}{" "}
                    </span>
                    {row.displayName || row.name}
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
          <div className="projects-selection-apply">
            <Button
              variant="primary"
              disabled={busy || changed.length === 0}
              onClick={() => void applySelection()}
            >
              {l("変更を適用", "Apply changes")}
            </Button>
            <p>
              {l(
                "このプロジェクトだけを変更します。グローバルのスキルは変わりません。",
                "Only this project changes. Your global skills stay unchanged."
              )}
            </p>
          </div>
        </aside>
      </div>
    </section>
  );
}
