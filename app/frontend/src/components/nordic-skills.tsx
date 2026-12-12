import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { SkillRow, Tristate } from "@shared/api-types";
import { skillWorkspaceApi } from "@/api/skill-workspace";
import { useT, useUiSettings } from "@/settings/react";
import { useLoomFilter } from "./lists";
import { Button, Message } from "./ui";
import { useConfirm } from "./dialog";
import { HermesBulkSync, HermesInstallTarget } from "./hermes-install-target";
import { useWorkbenchMetadata } from "./workbench-metadata";

type Props = {
  rows: SkillRow[];
  archivedRows: SkillRow[];
  onApply: (states: Record<string, Tristate>) => void;
  onBulkOff?: () => void;
  hasManagedActive?: boolean;
  busy?: boolean;
};

export function NordicSkills({
  rows,
  archivedRows,
  onApply,
  onBulkOff,
  hasManagedActive,
  busy,
}: Props) {
  const t = useT();
  const { settings } = useUiSettings();
  const l = (ja: string, en: string) => (settings.locale === "ja" ? ja : en);
  const confirm = useConfirm();
  const metadata = useWorkbenchMetadata().data;
  const all = useMemo(() => [...rows, ...archivedRows], [rows, archivedRows]);
  const initial = useMemo(
    () =>
      Object.fromEntries(
        all.map((row) => [row.name, (row.selection || "off") as Tristate])
      ),
    [all]
  );
  const [changes, setChanges] = useState<Record<string, Tristate>>({});
  const [previous, setPrevious] = useState(initial);
  if (previous !== initial) {
    setPrevious(initial);
    setChanges({});
  }
  const states = { ...initial, ...changes };
  const [filter] = useLoomFilter();
  const [tab, setTab] = useState<"all" | Tristate>("all");
  const [selectedName, setSelectedName] = useState<string>();
  const filtered = filterProjectionRows(all, states, tab, filter);
  const selected = all.find((row) => row.name === selectedName) ?? filtered[0];
  const dirty = Object.keys(changes).some(
    (name) => changes[name] !== initial[name]
  );
  function renderSkillRow(row: SkillRow) {
    return (
      <tr
        key={row.name}
        data-selected={selected?.name === row.name}
        data-state={states[row.name]}
      >
        <td>
          <button
            type="button"
            className="skill-select"
            aria-pressed={selected?.name === row.name}
            onClick={() => setSelectedName(row.name)}
          >
            {row.name}
          </button>
          <p>{row.description}</p>
        </td>
        <td className="target-column mono">{targetSummary(row)}</td>
        <td>
          <div
            className="nordic-state"
            role="group"
            aria-label={`${row.name} ${l("状態", "state")}`}
          >
            {(["active", "archive", "off"] as const).map((value) => (
              <label key={value}>
                <input
                  type="radio"
                  name={`state:${row.name}`}
                  value={value}
                  checked={states[row.name] === value}
                  disabled={
                    busy || (value === "active" && row.can_activate === false)
                  }
                  onChange={() =>
                    setChanges((current) => ({
                      ...current,
                      [row.name]: value,
                    }))
                  }
                />
                {t(`tristate.${value}`)}
              </label>
            ))}
          </div>
        </td>
      </tr>
    );
  }

  function linkedTargets(row: SkillRow) {
    return metadata?.targets
      .filter((target) => target.skills.includes(row.name))
      .map((target) => target.label.replace(" Code", "").replace(" CLI", ""))
      .join(", ");
  }
  function targetSummary(row: SkillRow) {
    if (states[row.name] === "archive") return "Held";
    if (states[row.name] === "off") return "None";
    return linkedTargets(row) || "—";
  }

  const tabCounts = projectionTabCounts(all, states);

  function renderBulkOff() {
    return onBulkOff ? (
      <details className="m-5 text-xs text-[var(--muted)]">
        <summary className="cursor-pointer">
          {l("一括操作", "Bulk actions")}
        </summary>
        <Button
          disabled={busy || !hasManagedActive}
          onClick={async () => {
            if (
              await confirm({
                title: l("すべて Off にする", "Turn all skills off"),
                body: l(
                  "管理対象の Active スキルをすべて Off にします。",
                  "Turn all managed active skills off."
                ),
                confirmLabel: l("すべて Off", "Turn all off"),
                tone: "danger",
              })
            )
              onBulkOff();
          }}
        >
          {l("すべて Off", "Turn all off")}
        </Button>
      </details>
    ) : null;
  }

  function renderTableFooter() {
    return (
      <>
        {" "}
        {!filtered.length ? (
          <p className="nordic-empty">
            {l("一致するスキルがありません", "No matching skills")}
          </p>
        ) : null}
        {dirty ? (
          <div className="nordic-global-tools" role="status">
            <span>{l("未反映の変更あり", "Unsynced changes")}</span>
            <Button type="submit" variant="primary" disabled={busy}>
              {t("global.sync")}
            </Button>
            <Button disabled={busy} onClick={() => setChanges({})}>
              {l("リセット", "Reset")}
            </Button>
          </div>
        ) : null}
        {renderBulkOff()}
      </>
    );
  }
  return (
    <>
      <div
        className="nordic-tabs"
        aria-label={l("状態で絞り込む", "Filter by state")}
      >
        {(["all", "active", "archive", "off"] as const).map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={tab === value}
            onClick={() => setTab(value)}
          >
            {t(`tristate.${value}`)} {tabCounts[value]}
          </button>
        ))}
        <small>{t("global.syncHelp")}</small>
      </div>
      {metadata && <HermesBulkSync profiles={metadata.hermesProfiles} l={l} />}
      <form
        id="global-projection"
        onSubmit={(event) => {
          event.preventDefault();
          if (dirty && !busy) onApply(states);
        }}
      >
        <div className="nordic-skill-body">
          <div>
            <table
              className="nordic-table"
              aria-label={l("Global スキル", "Global skills")}
            >
              <colgroup>
                <col />
                <col className="target-column" style={{ width: "27%" }} />
                <col style={{ width: 188 }} />
              </colgroup>
              <thead>
                <tr>
                  <th>{l("スキル", "Skill")}</th>
                  <th className="target-column">{l("投影先", "Targets")}</th>
                  <th>{t("sources.status")}</th>
                </tr>
              </thead>
              <tbody>{filtered.map(renderSkillRow)}</tbody>
            </table>
            {renderTableFooter()}
          </div>
          <aside className="nordic-skill-inspector">
            {renderInspector(selected, states, l)}
          </aside>
        </div>
      </form>
    </>
  );
}

function renderInspector(
  selected: SkillRow | undefined,
  states: Record<string, Tristate>,
  l: (ja: string, en: string) => string
) {
  if (!selected) return <p>{l("スキルを選択", "Select a skill")}</p>;
  return (
    <SkillInspector
      key={selected.name}
      row={selected}
      state={states[selected.name]}
      l={l}
    />
  );
}

function filterProjectionRows(
  rows: SkillRow[],
  states: Record<string, Tristate>,
  tab: "all" | Tristate,
  filter: string
) {
  const query = filter.toLowerCase();
  return rows.filter(
    (row) =>
      (tab === "all" || states[row.name] === tab) &&
      `${row.name} ${row.category} ${row.description} ${row.source}`
        .toLowerCase()
        .includes(query)
  );
}

function projectionTabCounts(
  rows: SkillRow[],
  states: Record<string, Tristate>
) {
  const counts = { all: rows.length, active: 0, off: 0, archive: 0 };
  for (const row of rows) counts[states[row.name]] += 1;
  return counts;
}

function SkillInspector({
  row,
  state,
  l,
}: {
  row: SkillRow;
  state: Tristate;
  l: (ja: string, en: string) => string;
}) {
  const t = useT();
  const view = useQuery({
    queryKey: ["skill-inspector", row.name],
    queryFn: ({ signal }) =>
      skillWorkspaceApi.view({ name: row.name }, "source", "SKILL.md", signal),
  });
  const data = view.data;
  const metadata = useWorkbenchMetadata().data;
  const upstream = data?.upstream;
  const frontmatter = inspectorFrontmatter(data);
  function renderUpdate() {
    return upstream?.state === "behind" ? (
      <section className="nordic-inspector-card">
        <h3>
          {l("上流の更新", "Upstream update")}{" "}
          <small>
            {upstream.behind} {l("コミット遅れ", "commits behind")}
          </small>
        </h3>
        <p>
          {upstream.message ||
            l(
              "ローカルの変更を保持して上流の差分を確認します。",
              "Review upstream changes while keeping local edits."
            )}
        </p>
        <Link
          className="nordic-link primary"
          to="/skills/$name"
          params={{ name: row.name }}
          search={{
            source: undefined,
            skillPath: undefined,
            prompt: undefined,
          }}
        >
          {l("3-way merge を確認", "Review 3-way merge")}
        </Link>
      </section>
    ) : null;
  }

  function renderTargets() {
    return (
      <section>
        <h3>{l("投影先", "Projection targets")}</h3>
        {metadata?.targets.map((target) => (
          <label className="nordic-projection-target" key={target.label}>
            <span>
              {target.label}
              <small>
                {target.skills.includes(row.name)
                  ? `${target.path}/${row.name}`
                  : l("未投影", "Not projected")}
              </small>
            </span>
            <input
              type="checkbox"
              role="switch"
              aria-label={`${row.name} ${target.label}`}
              checked={target.skills.includes(row.name)}
              disabled
            />
          </label>
        ))}
        <small>
          {t("global.projectionStateHelp", { state: t(`tristate.${state}`) })}
        </small>
        {metadata && (
          <HermesInstallTarget
            name={row.name}
            profiles={metadata.hermesProfiles}
            l={l}
          />
        )}
      </section>
    );
  }

  function renderFrontmatter() {
    return (
      <section>
        <h3>{t("workspace.frontmatter")}</h3>
        {view.isPending ? (
          <p>{l("読み込み中…", "Loading…")}</p>
        ) : (
          <pre>{frontmatter || t("workspace.noFrontmatter")}</pre>
        )}
      </section>
    );
  }

  function sourceLabel() {
    return row.source || data?.kind || row.category;
  }
  function renderSource() {
    return (
      <section>
        <h3>{l("ソース", "Source")}</h3>
        <small>{sourceLabel()}</small>
        {upstream?.baseline ? (
          <p>
            <small>base_sha: {upstream.baseline.commit.slice(0, 7)}</small>
          </p>
        ) : null}
        <Link
          className="nordic-link"
          to="/skills/$name"
          params={{ name: row.name }}
          search={{
            source: undefined,
            skillPath: undefined,
            prompt: l(
              "このスキルの改善を手伝って",
              "Help me improve this skill"
            ),
          }}
        >
          {t("workspace.askCodex")}
        </Link>
      </section>
    );
  }
  return (
    <>
      <header>
        <div>
          <h2>{row.name}</h2>
          <small>
            {row.category}/{row.name}
          </small>
        </div>
        <Link
          className="nordic-link"
          to="/skills/$name"
          params={{ name: row.name }}
          search={{
            source: undefined,
            skillPath: undefined,
            prompt: undefined,
          }}
        >
          {l("Workspace を開く", "Open workspace")}
        </Link>
      </header>
      <Message text={view.error?.message} />
      {renderUpdate()}
      {renderTargets()}
      {renderFrontmatter()}
      {renderSource()}
    </>
  );
}

function inspectorFrontmatter(
  data: Awaited<ReturnType<typeof skillWorkspaceApi.view>> | undefined
) {
  return data?.content?.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1];
}
