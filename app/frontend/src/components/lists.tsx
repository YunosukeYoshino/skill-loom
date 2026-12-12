import {
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { SkillRow, Tristate } from "@shared/api-types";
import type { SkillView } from "@shared/skill-workspace-types";
import type { Translator } from "@/api/messages";
import { useListViewSearch } from "@/router-search";
import { useT } from "@/settings/react";
import { useConfirm } from "./dialog";
import { Button, pendingLabel } from "./ui";

export function SkillLink({
  name,
  source,
  skillPath,
  prompt,
}: {
  name: string;
  source?: string;
  skillPath?: string;
  prompt?: string;
}) {
  const t = useT();
  const cache = useQueryClient().getQueryCache();
  const missing = useSyncExternalStore(
    (notify) => cache.subscribe(notify),
    () => {
      const queries = cache.findAll({
        queryKey: ["skill-workspace", name, source ?? "", skillPath ?? ""],
      });
      let latest = queries[0];
      for (const query of queries) {
        if (
          query.state.data &&
          (!latest?.state.data ||
            query.state.dataUpdatedAt > latest.state.dataUpdatedAt)
        )
          latest = query;
      }
      return (
        (latest?.state.data as SkillView | undefined)?.upstream.state ===
        "missing"
      );
    },
    () => false
  );
  return (
    <>
      <Link
        to="/skills/$name"
        params={{ name }}
        search={{ source, skillPath, prompt }}
        className={`break-all font-[family-name:var(--font-mono)] text-sm font-medium decoration-[var(--color-accent)] underline-offset-4 hover:text-[var(--color-accent)] hover:underline ${missing ? "text-[var(--color-ink-2)]" : ""}`}
      >
        {name}
      </Link>
      {missing ? (
        <span className="ml-2 rounded bg-[var(--color-paper-3)] px-1.5 py-0.5 text-xs text-[var(--color-ink-2)]">
          {t("workspace.upstreamMissing")}
        </span>
      ) : null}
    </>
  );
}

/**
 * トップバーのグローバル検索と各リストの絞り込みを繋ぐフィルタ状態。
 * "loom:filter" CustomEvent (detail: string) を受信し、setFilter は
 * 同イベントを再送信する — どの入力から変更しても全 UI が同じ値に同期する。
 * 初期値は URL (?q=) から読み、TopSearch 側で URL へ反映する。
 */
export function useLoomFilter() {
  const [{ q }] = useListViewSearch();
  const [filter, setFilterDirect] = useState(q ?? "");
  useEffect(() => {
    setFilterDirect(q ?? "");
  }, [q]);
  useEffect(() => {
    const onFilter = (event: Event) => {
      setFilterDirect((event as CustomEvent<string>).detail ?? "");
    };
    window.addEventListener("loom:filter", onFilter);
    return () => window.removeEventListener("loom:filter", onFilter);
  }, []);
  const setFilter = (next: string) => {
    setFilterDirect(next);
    window.dispatchEvent(new CustomEvent("loom:filter", { detail: next }));
  };
  return [filter, setFilter] as const;
}

const pillClass: Record<string, string> = {
  active: "bg-[var(--color-accent-soft)] text-[var(--color-accent)]",
  archive: "bg-[var(--color-paper-3)] text-[var(--color-ink-2)]",
  off: "bg-[var(--color-paper-3)] text-[var(--color-ink-2)]",
  missing: "bg-[var(--color-warn-soft)] text-[var(--color-warn-text)]",
  draft: "bg-[var(--color-draft-soft)] text-[var(--color-draft)]",
  installed: "bg-[var(--color-accent-soft)] text-[var(--color-accent)]",
};

type SortKey = "name" | "category" | "status" | "source";

/** 絞り込み語が fields のどれかに (大小無視で) 含まれるか。空なら常に true */
function matchesFilter(filter: string, ...fields: string[]): boolean {
  const q = filter.trim().toLowerCase();
  return !q || fields.some((field) => field.toLowerCase().includes(q));
}

/** 絞り込み後の行と、その行がすべて / いくつか選択済みか */
export function filterSelection<
  T extends { name: string; category: string; description: string },
>(rows: T[], filter: string, isSelected: (name: string) => boolean) {
  const filtered = rows.filter((row) =>
    matchesFilter(filter, row.name, row.category, row.description)
  );
  const filteredNames = filtered.map((row) => row.name);
  return {
    filtered,
    filteredNames,
    allFilteredSelected:
      filteredNames.length > 0 && filteredNames.every(isSelected),
    someFilteredSelected: filteredNames.some(isSelected),
  };
}

function skillStateLabel(t: Translator, state: string) {
  if (state === "active" || state === "off" || state === "archive")
    return t(`tristate.${state}`);
  if (state === "draft") return t("workspace.kind.draft");
  if (state === "missing") return t("project.state.missing");
  return state;
}

const STATUS_ORDER: Record<string, number> = { active: 0, off: 1, archive: 2 };

/** Shared track: Name | Category | Source | Status(toggle) */
const ROW_GRID =
  "grid items-center gap-x-3 px-3 [grid-template-columns:minmax(0,1.5fr)_minmax(8rem,1fr)_4.5rem_12rem] max-md:[grid-template-columns:minmax(0,1fr)_12rem] max-sm:[grid-template-columns:minmax(0,1fr)] max-sm:gap-y-2.5";

const NO_ROWS: SkillRow[] = [];

function sortValue(row: SkillRow, key: SortKey): string | number {
  if (key === "name") return row.name.toLowerCase();
  if (key === "category") return row.category.toLowerCase();
  if (key === "source") return row.source.toLowerCase();
  return STATUS_ORDER[String(row.selection || "off")] ?? 99;
}

export function SearchField({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  const t = useT();
  const label = placeholder ?? t("filter.placeholder");
  return (
    <input
      type="search"
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={label}
      className="min-h-10 min-w-[240px] flex-1 rounded-[var(--radius-sm)] border border-[var(--color-rule)] bg-[var(--surface)] px-3 py-2 text-sm outline-none transition-[border-color,box-shadow] duration-100 focus:border-[var(--color-focus)] focus:shadow-[0_0_0_3px_var(--color-accent-soft)]"
    />
  );
}

function SortHeader({
  sortKey,
  sortAsc,
  onToggle,
}: {
  sortKey: SortKey;
  sortAsc: boolean;
  onToggle: (key: SortKey) => void;
}) {
  const t = useT();
  const cols: {
    key: SortKey;
    label: string;
    className?: string;
    align?: "end";
  }[] = [
    { key: "name", label: t("sort.name") },
    { key: "category", label: t("sort.category"), className: "max-md:hidden" },
    { key: "source", label: t("sort.source"), className: "max-md:hidden" },
    { key: "status", label: t("sort.status"), align: "end" },
  ];

  return (
    <div
      className={`${ROW_GRID} bg-[var(--color-paper-2)]/70 py-2 max-sm:hidden text-[11px] font-semibold tracking-[0.02em] text-[var(--color-ink-2)] uppercase`}
    >
      {cols.map((col) => {
        const active = sortKey === col.key;
        return (
          <button
            key={col.key}
            type="button"
            data-sort={col.key}
            onClick={() => onToggle(col.key)}
            className={`min-h-10 cursor-pointer transition-[color,transform] duration-100 hover:text-[var(--color-ink)] active:scale-[0.96] ${col.className || ""} ${
              col.align === "end" ? "justify-self-end text-right" : "text-left"
            } ${active ? "text-[var(--color-accent)]" : ""}`}
          >
            {col.label}
            {active ? (
              <span
                aria-hidden
                className="ml-1 inline-block text-[9px] leading-none align-middle text-[var(--color-accent)]"
              >
                {sortAsc ? "▲" : "▼"}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

export function TristateList({
  rows,
  archivedRows,
  onApply,
  onBulkOff,
  hasManagedActive = false,
  busy,
}: {
  rows: SkillRow[];
  archivedRows: SkillRow[];
  onApply: (states: Record<string, Tristate>) => void;
  onBulkOff?: () => void;
  /** True when lock-managed skills are active (bulk-off target). */
  hasManagedActive?: boolean;
  busy?: boolean;
}) {
  const t = useT();
  const confirm = useConfirm();
  const mainRows = rows ?? NO_ROWS;
  const archiveRows = archivedRows ?? NO_ROWS;
  const initial = useMemo(() => {
    const map: Record<string, Tristate> = {};
    for (const row of [...mainRows, ...archiveRows]) {
      map[row.name] = (row.selection as Tristate) || "off";
    }
    return map;
  }, [mainRows, archiveRows]);

  const [states, setStates] = useState(initial);
  const [filter, setFilter] = useLoomFilter();
  const [{ sort: urlSort, dir: urlDir }, setUrlSearch] = useListViewSearch();
  const validSort = (key: string): SortKey | undefined =>
    key === "name" || key === "category" || key === "status" || key === "source"
      ? key
      : undefined;
  const [sortKey, setSortKey] = useState<SortKey>(
    () => validSort(urlSort ?? "") ?? "status"
  );
  const [sortAsc, setSortAsc] = useState(urlDir !== "desc");
  // URL の sort/dir を復元 (直接リロード・戻る/進む)
  useEffect(() => {
    const key = validSort(urlSort ?? "");
    if (key) setSortKey(key);
    setSortAsc(urlDir !== "desc");
    // urlSort/urlDir 以外の依存は不要
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlSort, urlDir]);

  const dataKey =
    mainRows.map((r) => `${r.name}:${r.selection}`).join("|") +
    archiveRows.map((r) => r.name).join("|");
  const [prevKey, setPrevKey] = useState(dataKey);
  if (prevKey !== dataKey) {
    setPrevKey(dataKey);
    setStates(initial);
  }

  const match = (row: SkillRow) =>
    matchesFilter(filter, row.name, row.category, row.description, row.source);

  const sortedRows = useMemo(() => {
    const filtered = mainRows.filter((row) =>
      matchesFilter(filter, row.name, row.category, row.description, row.source)
    );
    return [...filtered].sort((a, b) => {
      const va = sortValue(a, sortKey);
      const vb = sortValue(b, sortKey);
      if (va < vb) return sortAsc ? -1 : 1;
      if (va > vb) return sortAsc ? 1 : -1;
      return a.name.localeCompare(b.name);
    });
  }, [mainRows, filter, sortKey, sortAsc]);

  const setOne = (name: string, value: Tristate) => {
    setStates((prev) => ({ ...prev, [name]: value }));
  };

  const toggleSort = (key: SortKey) => {
    if (key === sortKey) {
      const next = !sortAsc;
      setSortAsc(next);
      setUrlSearch({ dir: next ? "asc" : "desc" });
    } else {
      setSortKey(key);
      setSortAsc(true);
      setUrlSearch({ sort: key, dir: "asc" });
    }
  };

  const dirtyNames = Object.entries(states).filter(
    ([name, value]) => initial[name] !== value
  );
  const dirty = dirtyNames.length > 0;
  // 表示行が無いのにソート見出しだけ残ると、枠の下半分が空洞に見える。
  const showSortHeader = sortedRows.length > 0;

  return (
    <div>
      <div className="sticky top-[70px] z-20 mb-2 overflow-hidden rounded-[var(--radius-lg)] border border-[var(--color-chrome-border)] bg-[var(--color-chrome)] shadow-[var(--shadow-lift)] backdrop-blur-[20px] backdrop-saturate-150">
        <div
          className={`flex flex-wrap gap-2 px-2 py-2${
            showSortHeader ? " border-b border-[var(--color-rule)]" : ""
          }`}
        >
          <SearchField value={filter} onChange={setFilter} />
          <Button
            variant="primary"
            disabled={!dirty || busy}
            onClick={() => onApply(states)}
            className="max-md:hidden"
          >
            {pendingLabel(!!busy, t("tristate.apply"), t("tristate.applying"))}
            {dirty ? (
              <span className="rounded-full bg-[oklch(100%_0_0/0.28)] px-1.5 py-px font-[family-name:var(--font-mono)] text-[9.5px] font-semibold [font-variant-numeric:tabular-nums]">
                {dirtyNames.length}
              </span>
            ) : null}
          </Button>
          {onBulkOff ? (
            <Button
              disabled={busy || !hasManagedActive}
              onClick={async () => {
                const ok = await confirm({
                  title: t("tristate.bulkOffTitle"),
                  body: t("tristate.bulkOffConfirm"),
                  confirmLabel: t("tristate.bulkOff"),
                  tone: "danger",
                });
                if (ok) onBulkOff();
              }}
            >
              {pendingLabel(
                !!busy,
                t("tristate.bulkOff"),
                t("common.processing")
              )}
            </Button>
          ) : null}
        </div>
        {showSortHeader ? (
          <SortHeader
            sortKey={sortKey}
            sortAsc={sortAsc}
            onToggle={toggleSort}
          />
        ) : null}
      </div>
      {sortedRows.length > 0 ? (
        <div className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--color-rule)] bg-[var(--surface)] shadow-[var(--shadow-lift)]">
          <div className="divide-y divide-[var(--color-rule)]">
            {sortedRows.map((row) => (
              <TristateRow
                key={row.name}
                row={row}
                value={states[row.name] || "off"}
                onChange={setOne}
                dirty={states[row.name] !== initial[row.name]}
              />
            ))}
          </div>
        </div>
      ) : (
        <div className="rounded-[var(--radius-lg)] border border-[var(--color-rule)] bg-[var(--surface)] px-4 py-8 text-center text-sm text-[var(--color-ink-2)] [text-wrap:pretty]">
          {t("common.noMatches")}
        </div>
      )}
      {archiveRows.length ? (
        <details className="mt-4 overflow-hidden rounded-[var(--radius-lg)] border border-[var(--color-rule)] bg-[var(--surface)] shadow-[var(--shadow-lift)]">
          <summary className="cursor-pointer px-3 py-2.5 text-sm text-[var(--color-ink-2)] transition-colors hover:text-[var(--color-ink)]">
            {t("tristate.archived", { count: archiveRows.length })}
          </summary>
          <div className="divide-y divide-[var(--color-rule)] border-t border-[var(--color-rule)]">
            {archiveRows.filter(match).map((row) => (
              <TristateRow
                key={row.name}
                row={row}
                value={states[row.name] || "archive"}
                onChange={setOne}
                dirty={states[row.name] !== initial[row.name]}
                compact
              />
            ))}
          </div>
        </details>
      ) : null}
      {dirty ? (
        <div
          data-changes-bar
          className="toast-enter fixed inset-x-3 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-30 flex items-center gap-2 rounded-[var(--radius-md)] bg-[var(--color-ink)] py-2 pr-2 pl-4 text-sm text-[var(--color-paper)] shadow-[0_2px_4px_oklch(20%_0.02_260/0.06),0_24px_64px_oklch(20%_0.02_260/0.22)] md:hidden"
        >
          <span className="min-w-0 flex-1 [font-variant-numeric:tabular-nums]">
            {t("tristate.changes", { count: dirtyNames.length })}
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={() => setStates(initial)}
            className="min-h-10 cursor-pointer rounded-[var(--radius-sm)] px-3 text-[oklch(100%_0_0/0.7)] transition-[background,color] duration-100 hover:bg-[oklch(100%_0_0/0.08)] hover:text-[var(--color-paper)] disabled:opacity-45"
          >
            {t("tristate.reset")}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onApply(states)}
            className="min-h-10 cursor-pointer rounded-[var(--radius-sm)] bg-[var(--color-paper)] px-3.5 font-semibold text-[var(--color-ink)] transition-transform duration-100 active:scale-[0.96] disabled:opacity-45"
          >
            {pendingLabel(!!busy, t("tristate.apply"), t("tristate.applying"))}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function StatusToggle({
  name,
  value,
  canActivate,
  onChange,
}: {
  name: string;
  value: Tristate;
  canActivate?: boolean;
  onChange: (name: string, value: Tristate) => void;
}) {
  const t = useT();
  return (
    <div
      className="inline-flex h-10 w-48 justify-self-end rounded-full border border-[var(--color-rule)] bg-[var(--color-paper-3)] p-0.5 max-sm:w-full max-sm:justify-self-stretch"
      role="group"
      aria-label={t("statusToggle.aria", { name })}
    >
      {(["off", "active", "archive"] as Tristate[]).map((opt) => {
        const selected = value === opt;
        return (
          <label
            key={opt}
            className={`flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full px-1 text-[11px] font-semibold tracking-tight capitalize transition-[transform,background,color,box-shadow] duration-100 ease-out active:scale-[0.96] ${
              selected
                ? "bg-[var(--surface)] text-[var(--color-ink)] shadow-[0_1px_2px_oklch(20%_0.02_260_/_0.12),0_0_0_0.5px_oklch(20%_0.02_260_/_0.06)]"
                : "text-[var(--color-ink-2)] hover:text-[var(--color-ink)]"
            }`}
          >
            <input
              type="radio"
              className="sr-only focus-visible:not-sr-only focus-visible:absolute focus-visible:size-4 focus-visible:rounded-full focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--color-accent)]"
              name={`state:${name}`}
              checked={selected}
              disabled={opt === "active" && canActivate === false}
              onChange={() => onChange(name, opt)}
            />
            {selected && opt === "active" ? (
              <i
                aria-hidden
                className="size-1.5 rounded-full bg-[var(--color-accent)]"
              />
            ) : null}
            {opt}
          </label>
        );
      })}
    </div>
  );
}

function TristateRow({
  row,
  value,
  onChange,
  compact = false,
  dirty = false,
}: {
  row: SkillRow;
  value: Tristate;
  onChange: (name: string, value: Tristate) => void;
  compact?: boolean;
  /** 反映前の変更がある行 — 左端に「経糸」が走る */
  dirty?: boolean;
}) {
  if (compact) {
    return (
      <div
        className={`loom-row grid grid-cols-[minmax(0,1fr)_12rem] items-center gap-x-3 px-3 py-2.5 max-sm:grid-cols-1 max-sm:gap-y-2.5${dirty ? " warp-row" : ""}`}
      >
        <div className="min-w-0">
          <SkillLink name={row.name} />
          {dirty ? (
            <span className="ml-2 rounded bg-[var(--color-accent-soft)] px-1.5 py-px align-middle font-[family-name:var(--font-mono)] text-[9px] font-semibold tracking-[0.05em] text-[var(--color-accent-text)] uppercase">
              draft
            </span>
          ) : null}
          <p className="m-0 mt-0.5 line-clamp-2 text-xs text-[var(--color-ink-2)] [text-wrap:pretty]">
            {row.description}
          </p>
        </div>
        <StatusToggle
          name={row.name}
          value={value}
          canActivate={row.can_activate}
          onChange={onChange}
        />
      </div>
    );
  }

  return (
    <div className={`loom-row ${ROW_GRID} py-2.5${dirty ? " warp-row" : ""}`}>
      <div className="min-w-0">
        <SkillLink name={row.name} />
        {dirty ? (
          <span className="ml-2 rounded bg-[var(--color-accent-soft)] px-1.5 py-px align-middle font-[family-name:var(--font-mono)] text-[9px] font-semibold tracking-[0.05em] text-[var(--color-accent-text)] uppercase">
            draft
          </span>
        ) : null}
        <p className="m-0 mt-0.5 line-clamp-2 text-xs text-[var(--color-ink-2)] [text-wrap:pretty]">
          {row.description}
        </p>
      </div>
      <div
        className="max-md:hidden truncate text-xs text-[var(--color-ink-2)]"
        title={row.category}
      >
        {row.category}
      </div>
      <div
        className="max-md:hidden truncate text-xs text-[var(--color-ink-2)]"
        title={row.source}
      >
        {row.source}
      </div>
      <StatusToggle
        name={row.name}
        value={value}
        canActivate={row.can_activate}
        onChange={onChange}
      />
    </div>
  );
}

export function CheckboxList({
  rows,
  onSubmit,
  submitLabel,
  extraActions,
  busy,
  source,
  prompt,
}: {
  rows: SkillRow[];
  onSubmit: (skills: string[]) => void;
  submitLabel: string;
  extraActions?: ReactNode;
  busy?: boolean;
  source?: string;
  prompt?: string;
}) {
  const t = useT();
  const [selected, setSelected] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(rows.map((r) => [r.name, !!r.checked]))
  );
  const [filter, setFilter] = useLoomFilter();

  const dataKey = rows.map((r) => `${r.name}:${r.checked}`).join("|");
  const [prevKey, setPrevKey] = useState(dataKey);
  if (prevKey !== dataKey) {
    setPrevKey(dataKey);
    setSelected(Object.fromEntries(rows.map((r) => [r.name, !!r.checked])));
  }

  const { filtered, filteredNames, allFilteredSelected, someFilteredSelected } =
    filterSelection(rows, filter, (name) => !!selected[name]);

  const skills = Object.entries(selected)
    .filter(([, v]) => v)
    .map(([k]) => k);

  return (
    <div>
      <div className="sticky top-[70px] z-20 mb-2 flex flex-wrap gap-2 rounded-[var(--radius-lg)] border border-[var(--color-chrome-border)] bg-[var(--color-chrome)] px-2 py-2 shadow-[var(--shadow-lift)] backdrop-blur-[20px] backdrop-saturate-150">
        <SearchField value={filter} onChange={setFilter} />
        <Button
          disabled={busy || filteredNames.length === 0 || allFilteredSelected}
          onClick={() =>
            setSelected((prev) => {
              const next = { ...prev };
              for (const name of filteredNames) next[name] = true;
              return next;
            })
          }
        >
          {t("common.selectAll")}
        </Button>
        <Button
          disabled={busy || !someFilteredSelected}
          onClick={() =>
            setSelected((prev) => {
              const next = { ...prev };
              for (const name of filteredNames) next[name] = false;
              return next;
            })
          }
        >
          {t("common.clearAll")}
        </Button>
        {extraActions}
        <Button
          variant="primary"
          disabled={busy || skills.length === 0}
          onClick={() => onSubmit(skills)}
        >
          {pendingLabel(!!busy, submitLabel, t("common.processing"))}
        </Button>
      </div>
      {filtered.length > 0 ? (
        <div className="divide-y divide-[var(--color-rule)] overflow-hidden rounded-[var(--radius-lg)] border border-[var(--color-rule)] bg-[var(--surface)] shadow-[var(--shadow-lift)]">
          {filtered.map((row) => (
            <div
              key={row.name}
              className="loom-row flex gap-3 px-3 py-2.5 hover:bg-[var(--color-paper-2)]"
            >
              <label className="flex min-h-10 min-w-10 cursor-pointer justify-center pt-1">
                <input
                  type="checkbox"
                  aria-label={row.name}
                  disabled={busy}
                  className="mt-1"
                  checked={!!selected[row.name]}
                  onChange={(e) =>
                    setSelected((prev) => ({
                      ...prev,
                      [row.name]: e.target.checked,
                    }))
                  }
                />
              </label>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <SkillLink name={row.name} source={source} prompt={prompt} />
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${pillClass[row.state] || ""}`}
                  >
                    {skillStateLabel(t, row.state)}
                  </span>
                </div>
                <p className="m-0 mt-0.5 line-clamp-2 text-xs text-[var(--color-ink-2)] [text-wrap:pretty]">
                  {row.description}
                </p>
                <div className="mt-1 font-[family-name:var(--font-mono)] text-[10px] text-[var(--color-ink-2)]">
                  {row.category} · {row.source}
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="rounded-[var(--radius-lg)] border border-[var(--color-rule)] bg-[var(--surface)] px-4 py-8 text-center text-sm text-[var(--color-ink-2)] [text-wrap:pretty]">
          {t("common.noMatches")}
        </div>
      )}
    </div>
  );
}

export function ExternalImportForm({
  deck = "",
  onPreview,
  busy,
}: {
  deck?: string;
  onPreview: (source: string) => void;
  busy?: boolean;
}) {
  const t = useT();
  const [source, setSource] = useState("");
  return (
    <div className="mb-4 rounded-[var(--radius-lg)] border border-[var(--color-rule)] bg-[var(--surface)] p-3 shadow-[var(--shadow-lift)]">
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (source.trim()) onPreview(source.trim());
        }}
      >
        <input type="hidden" name="deck" value={deck} />
        <input
          type="text"
          aria-label={t("import.aria")}
          value={source}
          onChange={(e) => setSource(e.target.value)}
          placeholder={t("import.placeholder")}
          required
          autoComplete="off"
          spellCheck={false}
          className="min-h-10 min-w-[280px] flex-1 rounded-[var(--radius-sm)] border border-[var(--color-rule)] bg-[var(--surface)] px-3 py-2 text-sm outline-none transition-[border-color,box-shadow] duration-100 focus:border-[var(--color-focus)] focus:shadow-[0_0_0_3px_var(--color-accent-soft)]"
        />
        <Button type="submit" disabled={busy}>
          {pendingLabel(!!busy, t("import.fetch"), t("import.fetching"))}
        </Button>
      </form>
    </div>
  );
}
