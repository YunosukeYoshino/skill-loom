import { useMemo, useState } from "react";
import { api } from "@/api/client";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { SkillRow, Tristate } from "@shared/api-types";
import { isValidSkillName } from "@shared/skill-name";
import { skillWorkspaceApi } from "@/api/skill-workspace";
import { useT, useUiSettings } from "@/settings/react";
import { useLoomFilter } from "./lists";
import { Button, Message } from "./ui";
import { useConfirm } from "./dialog";
import { HermesBulkSync, HermesInstallTarget } from "./hermes-install-target";
import { useWorkbenchMetadata } from "./workbench-metadata";
import {
  matchesNordicSkill,
  NordicSkillList,
  useNordicSkillInspector,
} from "./nordic-skill-list";
import { NordicSkillState } from "./nordic-skill-state";

const PAGE_SIZE = 9;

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
  const { initial, states, setChanges, dirty } = useProjectionChanges(all);
  const catalog = useCatalogPage(all, initial);
  const {
    descending,
    setDescending,
    current,
    pages,
    start,
    setPage,
    filtered,
    visible,
  } = catalog;
  const { selectedName, inspectorRef, selectSkill } = useNordicSkillInspector();
  const [closed, setClosed] = useState(false);
  const selected =
    visible.find((row) => row.name === selectedName) ?? visible[0];
  function renderState(row: SkillRow, detail = false) {
    return (
      <NordicSkillState
        name={detail ? "detail:" + row.name : row.name}
        groupLabel={`${row.name}${detail ? l(" 詳細", " details") : ""} ${l("状態", "state")}`}
        state={states[row.name]}
        busy={busy}
        canActivate={row.can_activate}
        onChange={(value) =>
          setChanges((current) => ({ ...current, [row.name]: value }))
        }
      />
    );
  }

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
        {filtered.length > 0 && (
          <div className="catalog-pager">
            <span>
              {start + 1}–{start + visible.length} {l("/", "of")}{" "}
              {filtered.length}
            </span>
            {l(
              `${current + 1} / ${pages} ページ`,
              `Page ${current + 1} of ${pages}`
            )}
            <button
              type="button"
              disabled={!current}
              aria-label={l("前へ", "Previous page")}
              onClick={() => setPage(current - 1)}
            >
              ‹
            </button>
            <button
              type="button"
              disabled={current + 1 >= pages}
              aria-label={l("次へ", "Next page")}
              onClick={() => setPage(current + 1)}
            >
              ›
            </button>
          </div>
        )}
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
      </>
    );
  }
  return (
    <>
      <CatalogFilters catalog={catalog} all={all} states={initial} l={l} />
      <form
        id="global-projection"
        onSubmit={(event) => {
          event.preventDefault();
          if (dirty && !busy) onApply(states);
        }}
      >
        <div className="nordic-skill-body">
          <div>
            <NordicSkillList
              rows={visible}
              icon={skillIcon}
              label={l("Global スキル", "Global skills")}
              skillLabel={
                <button
                  type="button"
                  onClick={() => {
                    setDescending(!descending);
                    setPage(0);
                  }}
                >
                  {l("スキル", "SKILL")} {descending ? "↓" : "↑"}
                </button>
              }
              selected={closed ? undefined : selected?.name}
              onSelect={(name) => {
                setClosed(false);
                selectSkill(name);
                if (window.matchMedia("(max-width:1079px)").matches)
                  requestAnimationFrame(() => inspectorRef.current?.focus());
              }}
              state={(row) => states[row.name]}
              columns={[
                {
                  label: l("ソース", "Source"),
                  width: "17.4%",
                  className: "catalog-origin",
                  render: (row) => row.source,
                },
                {
                  label: l("投影", "Projection"),
                  width: "19.3%",
                  render: (row) => (
                    <div className="catalog-projection">
                      <span>{t(`tristate.${states[row.name]}`)}</span>
                      {renderState(row)}
                    </div>
                  ),
                },
              ]}
            />
            {renderTableFooter()}
          </div>
          {selected && !closed && (
            <aside
              ref={inspectorRef}
              className="catalog-inspector"
              tabIndex={-1}
              aria-label={l("スキル詳細", "Skill details")}
            >
              <header>
                <h3>{l("スキル詳細", "Skill details")}</h3>
                <button
                  type="button"
                  aria-label={l("閉じる", "Close details")}
                  onClick={() => setClosed(true)}
                >
                  ×
                </button>
              </header>
              <SkillInspector
                key={selected.name}
                row={selected}
                state={states[selected.name]}
                control={renderState(selected, true)}
                l={l}
              />
            </aside>
          )}
        </div>
      </form>
      {renderBulkOff()}
      <HermesBulkSync profiles={metadata?.hermesProfiles} l={l} />
    </>
  );
}

function CatalogFilters({
  catalog,
  all,
  states,
  l,
}: {
  catalog: ReturnType<typeof useCatalogPage>;
  all: SkillRow[];
  states: Record<string, Tristate>;
  l: (ja: string, en: string) => string;
}) {
  const { tab, setTab, source, setSource, setPage } = catalog;
  const tabCounts = projectionTabCounts(all, states);
  const t = useT();
  return (
    <div
      className="nordic-tabs"
      aria-label={l("状態で絞り込む", "Filter by state")}
    >
      {(["all", "active", "off", "archive"] as const).map((value) => (
        <button
          key={value}
          type="button"
          aria-pressed={tab === value}
          onClick={() => {
            setTab(value);
            setPage(0);
          }}
        >
          {t(`tristate.${value}`)} {tabCounts[value]}
        </button>
      ))}
      <label className="catalog-filter">
        <svg
          width="18"
          height="18"
          viewBox="0 0 18 18"
          stroke="currentColor"
          fill="white"
          aria-hidden
        >
          <path d="M2 5h14M2 13h14" />
          <circle cx="11" cy="5" r="2" />
          <circle cx="7" cy="13" r="2" />
        </svg>
        {source || l("絞り込み", "Filter")}
        <select
          aria-label={l("ソースで絞り込み", "Filter by source")}
          value={source}
          onChange={(e) => {
            setSource(e.target.value);
            setPage(0);
          }}
        >
          <option value="">{l("全ソース", "All sources")}</option>
          {Array.from(new Set(all.map((row) => row.source))).map((kind) => (
            <option key={kind} value={kind}>
              {kind}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

function useProjectionChanges(all: SkillRow[]) {
  const initial = useMemo(
    (): Record<string, Tristate> =>
      Object.fromEntries(all.map((row) => [row.name, row.selection ?? "off"])),
    [all]
  );
  const [changes, setChanges] = useState<Record<string, Tristate>>({});
  const [previous, setPrevious] = useState(initial);
  if (previous !== initial) {
    setPrevious(initial);
    setChanges({});
  }
  const states = { ...initial, ...changes };
  const dirty = Object.keys(changes).some(
    (name) => changes[name] !== initial[name]
  );
  return { initial, states, setChanges, dirty };
}

function useCatalogPage(all: SkillRow[], states: Record<string, Tristate>) {
  const [filter] = useLoomFilter();
  const [tab, setTab] = useState<"all" | Tristate>("all");

  const [source, setSource] = useState("");
  const [descending, setDescending] = useState(false);
  const [page, setPage] = useState(0);

  const [lastFilter, setLastFilter] = useState(filter);
  if (source && !all.some((row) => row.source === source)) {
    setSource("");
    setPage(0);
  }
  if (filter !== lastFilter) {
    setLastFilter(filter);
    setPage(0);
  }
  const filtered = filterProjectionRows(all, states, tab, filter)
    .filter((row) => !source || source === row.source)
    .sort((a, b) => a.name.localeCompare(b.name) * (descending ? -1 : 1));
  const pages = Math.ceil(filtered.length / PAGE_SIZE);
  const current = Math.max(0, Math.min(page, pages - 1));
  const start = current * PAGE_SIZE;
  const visible = filtered.slice(start, start + PAGE_SIZE);
  return {
    tab,
    setTab,
    source,
    setSource,
    descending,
    setDescending,
    current,
    pages,
    start,
    setPage,
    filtered,
    visible,
  };
}
function skillIcon(row: SkillRow) {
  const kind = row.category + " " + row.name;
  const path = /review|test|tdd|code/.test(kind)
    ? "M6 4 1 9l5 5M12 4l5 5-5 5M10 2 8 16"
    : /debug|diagnos/.test(kind)
      ? "M13 8a5 5 0 1 1-10 0 5 5 0 0 1 10 0zm-1 4 4 4"
      : /design|frontend/.test(kind)
        ? "M2 16l1-4 10-10 3 3L6 15zM11 4l3 3"
        : "M4 1.5h7L15 6v10.5H4zM11 2v4h4M7 9h5M7 12h3";
  return (
    <span className="catalog-icon">
      <svg
        width="18"
        height="18"
        viewBox="0 0 18 18"
        stroke="currentColor"
        fill="none"
        strokeWidth="1.3"
        strokeLinejoin="round"
        aria-hidden
      >
        <path d={path} />
      </svg>
    </span>
  );
}

function filterProjectionRows(
  rows: SkillRow[],
  states: Record<string, Tristate>,
  tab: "all" | Tristate,
  filter: string
) {
  return rows.filter(
    (row) =>
      (tab === "all" || states[row.name] === tab) &&
      matchesNordicSkill(row, filter)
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
  control,
  state,
  l,
}: {
  row: SkillRow;
  control: React.ReactNode;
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
      <div className="catalog-threads" />
      <h2>{row.name}</h2>
      <p className="catalog-description">
        {row.description.trim() ||
          l("説明文を取得できません", "No description available.")}
      </p>
      <section>
        <h3>{l("グローバル投影", "Global projection")}</h3>
        {control}
        <p>
          {state === "active"
            ? l(
                "このMac上のエージェントが利用可能。",
                "Visible to agents on this Mac."
              )
            : state === "archive"
              ? l(
                  "アーカイブに保管中。",
                  "Kept in the archive, hidden from agents."
                )
              : l(
                  "エージェントからは利用不可。",
                  "Not visible to agents on this Mac."
                )}
        </p>
      </section>
      <CatalogSource row={row} l={l} />
      {renderUpdate()}
      <details className="catalog-extra">
        <summary>{l("投影先と詳細", "Projection targets and more")}</summary>
        <Message text={view.error?.message} />
        {renderTargets()}
        {renderFrontmatter()}
        {renderSource()}
      </details>
    </>
  );
}

function CatalogSource({
  row,
  l,
}: {
  row: SkillRow;
  l: (ja: string, en: string) => string;
}) {
  const metadata = useWorkbenchMetadata().data;
  const repo =
    /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(row.category) &&
    ["external", "vendor"].includes(row.source);
  return (
    <section>
      <h3>{l("ソース", "Source")}</h3>
      <dl>
        <dt>
          {repo ? l("リポジトリ", "Repository") : l("カテゴリ", "Category")}
        </dt>
        <dd>
          {repo ? (
            <a
              href={`https://github.com/${row.category}`}
              target="_blank"
              rel="noreferrer"
            >
              {row.category} ↗
            </a>
          ) : (
            row.category
          )}
        </dd>
        <dt>{l("種類", "Type")}</dt>
        <dd className="capitalize">{row.source}</dd>
        <dt>{l("デッキ", "Deck")}</dt>
        <dd>
          {Object.entries(metadata?.deckSkills ?? {})
            .filter(([, skills]) => skills.includes(row.name))
            .map(([name]) => name)
            .join(", ") || "—"}
        </dd>
      </dl>
      <Link
        className="catalog-open"
        to="/skills/$name"
        params={{ name: row.name }}
        search={{
          source: undefined,
          skillPath: undefined,
          prompt: undefined,
        }}
      >
        <svg
          width="17"
          height="17"
          viewBox="0 0 18 18"
          fill="none"
          stroke="currentColor"
          aria-hidden
        >
          <path d="M4 1h7l4 5v11H4zM11 1v5h4M7 9h5M7 12h3" />
        </svg>
        {l("SKILL.md を開く", "Open SKILL.md")}
      </Link>
      <DeckPicker row={row} l={l} />
    </section>
  );
}
function DeckPicker({
  row,
  l,
}: {
  row: SkillRow;
  l: (ja: string, en: string) => string;
}) {
  const qc = useQueryClient();
  const metadata = useWorkbenchMetadata().data;
  const [open, setOpen] = useState(false);
  const add = useMutation({
    mutationFn: (deck: string) =>
      api.projectDeckAction(deck, "add", [row.name]),
    onSuccess: async () => {
      await Promise.all(
        ["workbench", "project-deck"].map((key) =>
          qc.invalidateQueries({ queryKey: [key] })
        )
      );
      setOpen(false);
    },
  });
  if (!isValidSkillName(row.name)) {
    return (
      <p>
        {l(
          "Projects で使えないスキル名のため、デッキに追加できません。",
          "Cannot add to deck: Projects does not support this skill name."
        )}
      </p>
    );
  }
  const options = Object.entries(metadata?.deckSkills ?? {}).filter(
    ([, skills]) => !skills.includes(row.name)
  );
  return (
    <div className="catalog-decks">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        ＋　{l("デッキに追加", "Add to deck")}
      </button>
      {open && (
        <div>
          {options.length
            ? options.map(([deck]) => (
                <Button
                  key={deck}
                  disabled={add.isPending}
                  onClick={() => add.mutate(deck)}
                >
                  {deck}
                </Button>
              ))
            : l("追加できるデッキなし", "No available decks")}
          <Message text={add.error?.message} />
        </div>
      )}
    </div>
  );
}

function inspectorFrontmatter(
  data: Awaited<ReturnType<typeof skillWorkspaceApi.view>> | undefined
) {
  return data?.content?.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1];
}
