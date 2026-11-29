import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { SkillRow, Tristate } from "@shared/api-types";
import { skillWorkspaceApi } from "@/api/skill-workspace";
import { useUiSettings } from "@/settings/react";
import { useLoomFilter } from "./lists";
import { Button, Message } from "./ui";
import { useConfirm } from "./dialog";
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
  const filtered = all.filter(
    (row) =>
      (tab === "all" || states[row.name] === tab) &&
      `${row.name} ${row.category} ${row.description} ${row.source}`
        .toLowerCase()
        .includes(filter.toLowerCase())
  );
  const selected = all.find((row) => row.name === selectedName) ?? filtered[0];
  const dirty = Object.keys(changes).some(
    (name) => changes[name] !== initial[name]
  );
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
            {value === "all"
              ? l("すべて", "All")
              : { active: "Active", archive: "Archive", off: "Off" }[
                  value
                ]}{" "}
            {value === "all"
              ? all.length
              : all.filter((row) => states[row.name] === value).length}
          </button>
        ))}
        <small>{l("変更は Sync で反映", "Changes apply on Sync")}</small>
      </div>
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
                  <th>{l("Projection 状態", "Projection state")}</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((row) => (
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
                    <td className="target-column mono">
                      {states[row.name] === "archive"
                        ? "Held"
                        : states[row.name] === "off"
                          ? "None"
                          : metadata?.targets
                              .filter((target) =>
                                target.skills.includes(row.name)
                              )
                              .map((target) =>
                                target.label
                                  .replace(" Code", "")
                                  .replace(" CLI", "")
                              )
                              .join(", ") || "—"}
                    </td>
                    <td>
                      <div
                        className="nordic-state"
                        role="group"
                        aria-label={`${row.name} ${l("状態", "state")}`}
                      >
                        {(["active", "archive", "off"] as const).map(
                          (value) => (
                            <label key={value}>
                              <input
                                type="radio"
                                name={`state:${row.name}`}
                                value={value}
                                checked={states[row.name] === value}
                                disabled={
                                  busy ||
                                  (value === "active" &&
                                    row.can_activate === false)
                                }
                                onChange={() =>
                                  setChanges((current) => ({
                                    ...current,
                                    [row.name]: value,
                                  }))
                                }
                              />
                              {
                                {
                                  active: "Active",
                                  archive: "Archive",
                                  off: "Off",
                                }[value]
                              }
                            </label>
                          )
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!filtered.length ? (
              <p className="nordic-empty">
                {l("一致するスキルがありません", "No matching skills")}
              </p>
            ) : null}
            {dirty ? (
              <div className="nordic-global-tools" role="status">
                <span>{l("未反映の変更あり", "Unsynced changes")}</span>
                <Button type="submit" variant="primary" disabled={busy}>
                  Sync
                </Button>
                <Button disabled={busy} onClick={() => setChanges({})}>
                  {l("リセット", "Reset")}
                </Button>
              </div>
            ) : null}
            {onBulkOff ? (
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
            ) : null}
          </div>
          <aside className="nordic-skill-inspector">
            {selected ? (
              <SkillInspector
                key={selected.name}
                row={selected}
                state={states[selected.name]}
                l={l}
              />
            ) : (
              <p>{l("スキルを選択", "Select a skill")}</p>
            )}
          </aside>
        </div>
      </form>
    </>
  );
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
  const view = useQuery({
    queryKey: ["skill-inspector", row.name],
    queryFn: ({ signal }) =>
      skillWorkspaceApi.view({ name: row.name }, "source", "SKILL.md", signal),
  });
  const data = view.data;
  const metadata = useWorkbenchMetadata().data;
  const upstream = data?.upstream;
  const frontmatter = data?.content?.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1];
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
      {upstream?.state === "behind" ? (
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
      ) : null}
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
          {l(
            `${state}。実際のリンク状態。投影先は共有され、状態変更を Sync すると反映されます。`,
            `${state}. Actual links. Targets are shared; change the skill state and Sync to project.`
          )}
        </small>
      </section>
      <section>
        <h3>Frontmatter</h3>
        {view.isPending ? (
          <p>{l("読み込み中…", "Loading…")}</p>
        ) : (
          <pre>
            {frontmatter || l("Frontmatter がありません", "No frontmatter")}
          </pre>
        )}
      </section>
      <section>
        <h3>{l("ソース", "Source")}</h3>
        <small>{row.source || data?.kind || row.category}</small>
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
          Ask Codex
        </Link>
      </section>
    </>
  );
}
