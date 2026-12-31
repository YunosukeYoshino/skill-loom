import {
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { SkillRow } from "@shared/api-types";
import type { SkillView } from "@shared/skill-workspace-types";
import type { Translator } from "@/api/messages";
import { useListViewSearch } from "@/router-search";
import { useT } from "@/settings/react";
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
        search={{ source, skillPath, draft: undefined, prompt }}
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

/** 絞り込み語が fields のどれかに (大小無視で) 含まれるか。空なら常に true */
function matchesFilter(filter: string, ...fields: string[]): boolean {
  const q = filter.trim().toLowerCase();
  return !q || fields.some((field) => field.toLowerCase().includes(q));
}

/** 絞り込み後の行とその選択キー、その行がすべて / いくつか選択済みか */
export function filterSelection<
  T extends { name: string; category: string; description: string },
>(
  rows: T[],
  filter: string,
  isSelected: (key: string) => boolean,
  keyOf: (row: T) => string = (row) => row.name
) {
  const filtered = rows.filter((row) =>
    matchesFilter(filter, row.name, row.category, row.description)
  );
  const filteredKeys = filtered.map(keyOf);
  return {
    filtered,
    filteredKeys,
    allFilteredSelected:
      filteredKeys.length > 0 && filteredKeys.every(isSelected),
    someFilteredSelected: filteredKeys.some(isSelected),
  };
}

export function skillStateLabel(t: Translator, state: string) {
  if (state === "active" || state === "off" || state === "archive")
    return t(`tristate.${state}`);
  if (state === "draft") return t("workspace.kind.draft");
  if (state === "missing") return t("project.state.missing");
  return state;
}

export function SkillStatePill({
  state,
  children,
}: {
  state: string;
  children: ReactNode;
}) {
  return (
    <span
      className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${pillClass[state] || ""}`}
    >
      {children}
    </span>
  );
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

  const { filtered, filteredKeys, allFilteredSelected, someFilteredSelected } =
    filterSelection(rows, filter, (name) => !!selected[name]);

  const skills = Object.entries(selected)
    .filter(([, v]) => v)
    .map(([k]) => k);

  return (
    <div>
      <div className="sticky top-[70px] z-20 mb-2 flex flex-wrap gap-2 rounded-[var(--radius-lg)] border border-[var(--color-chrome-border)] bg-[var(--color-chrome)] px-2 py-2 shadow-[var(--shadow-lift)] backdrop-blur-[20px] backdrop-saturate-150">
        <SearchField value={filter} onChange={setFilter} />
        <Button
          disabled={busy || filteredKeys.length === 0 || allFilteredSelected}
          onClick={() =>
            setSelected((prev) => {
              const next = { ...prev };
              for (const name of filteredKeys) next[name] = true;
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
              for (const name of filteredKeys) next[name] = false;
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
                  <SkillStatePill state={row.state}>
                    {skillStateLabel(t, row.state)}
                  </SkillStatePill>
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
