import {
  useCallback,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { api } from "@/api/client";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { SkillRow, Tristate } from "@shared/api-types";
import { isValidSkillName } from "@shared/skill-name";
import { skillWorkspaceApi } from "@/api/skill-workspace";
import { useT, useUiSettings } from "@/settings/react";
import { useDismissOnOutside } from "./catalog-maintenance";
import { useLoomFilter } from "./lists";
import { Button, Message, Modal } from "./ui";
import { useConfirm } from "./dialog";
import { HermesBulkSync, HermesInstallTarget } from "./hermes-install-target";
import { useWorkbenchMetadata } from "./workbench-metadata";
import {
  matchesNordicSkill,
  NordicSkillList,
  useNordicSkillInspector,
} from "./nordic-skill-list";
import { NordicSkillState } from "./nordic-skill-state";
import {
  catalogWindow,
  initialProgress,
  sortCatalogRows,
} from "./catalog-window";

type Props = {
  rows: SkillRow[];
  archivedRows: SkillRow[];
  onApply: (states: Record<string, Tristate>) => void;
  onBulkOff?: () => void;
  hasManagedActive?: boolean;
  busy?: boolean;
  presets: ReactNode;
};

function BulkOffDisclosure({
  busy,
  hasManagedActive,
  onBulkOff,
  onToggle,
  onClose,
  l,
}: {
  busy?: boolean;
  hasManagedActive?: boolean;
  onBulkOff?: () => void;
  onToggle: () => void;
  onClose: () => void;
  l: (ja: string, en: string) => string;
}) {
  const confirm = useConfirm();
  if (!onBulkOff) return null;
  return (
    <details name="global-tools" onToggle={onToggle}>
      <summary className="cursor-pointer">
        {l("一括操作", "Bulk actions")}
      </summary>
      <div className="catalog-tool-panel catalog-tool-panel-compact">
        <Button
          disabled={busy || !hasManagedActive}
          onClick={async () => {
            onClose();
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
      </div>
    </details>
  );
}

function CatalogTableFooter({
  visibleCount,
  filteredCount,
  loadMore,
  inspectorRef,
  dirty,
  busy,
  onReset,
  l,
}: {
  visibleCount: number;
  filteredCount: number;
  loadMore?: () => void;
  inspectorRef: RefObject<HTMLElement | null>;
  dirty: boolean;
  busy?: boolean;
  onReset: () => void;
  l: (ja: string, en: string) => string;
}) {
  const t = useT();
  return (
    <>
      {filteredCount > 0 ? (
        <div className="catalog-progress">
          <span role="status">
            {visibleCount} {l("/", "of")} {filteredCount}
          </span>
          {loadMore ? (
            <button
              type="button"
              ref={(node) => observeMore(node, loadMore, inspectorRef)}
              onClick={loadMore}
            >
              {l("もっと見る", "Load more")}
            </button>
          ) : null}
        </div>
      ) : (
        <p className="nordic-empty">
          {l("一致するスキルがありません", "No matching skills")}
        </p>
      )}
      {dirty ? (
        <div className="nordic-global-tools" role="status">
          <span>{l("未反映の変更あり", "Unsynced changes")}</span>
          <Button type="submit" variant="primary" disabled={busy}>
            {t("global.sync")}
          </Button>
          <Button disabled={busy} onClick={onReset}>
            {l("リセット", "Reset")}
          </Button>
        </div>
      ) : null}
    </>
  );
}

function SkillMobileSheet({
  open,
  selected,
  state,
  control,
  onClose,
  l,
}: {
  open: boolean;
  selected?: SkillRow;
  state?: Tristate;
  control: ReactNode;
  onClose: () => void;
  l: (ja: string, en: string) => string;
}) {
  return (
    <Modal
      open={open && Boolean(selected)}
      onClose={onClose}
      labelledBy="mobile-skill-sheet-title"
    >
      {selected && state ? (
        <div className="catalog-inspector catalog-mobile-sheet !border-0 !bg-[var(--surface)]">
          <div className="catalog-mobile-sheet-handle" aria-hidden />
          <header>
            <h3 id="mobile-skill-sheet-title">
              {l("スキル詳細", "Skill details")}
            </h3>
            <button
              type="button"
              aria-label={l("閉じる", "Close details")}
              onClick={onClose}
            >
              ×
            </button>
          </header>
          <SkillInspector
            key={`sheet:${selected.name}`}
            row={selected}
            state={state}
            control={control}
            l={l}
          />
        </div>
      ) : null}
    </Modal>
  );
}

function useToolbarMenuDismiss() {
  const toolsRef = useRef<HTMLDivElement>(null);
  const [toolOpen, setToolOpen] = useState(false);
  const closeTools = useCallback(() => {
    toolsRef.current
      ?.querySelectorAll("details[open]")
      .forEach((el) => el.removeAttribute("open"));
    setToolOpen(false);
  }, []);
  useDismissOnOutside(toolsRef, toolOpen, closeTools);
  const onToolToggle = useCallback(() => {
    setToolOpen(Boolean(toolsRef.current?.querySelector("details[open]")));
  }, []);
  return { toolsRef, closeTools, onToolToggle };
}

function SkillInspectorAside({
  selected,
  state,
  control,
  inspectorRef,
  onClose,
  l,
}: {
  selected?: SkillRow;
  state?: Tristate;
  control: ReactNode;
  inspectorRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  l: (ja: string, en: string) => string;
}) {
  if (!selected || !state) return null;
  return (
    <aside
      ref={inspectorRef}
      className="catalog-inspector catalog-inspector-inline"
      tabIndex={-1}
      aria-label={l("スキル詳細", "Skill details")}
    >
      <header>
        <h3>{l("スキル詳細", "Skill details")}</h3>
        <button
          type="button"
          aria-label={l("閉じる", "Close details")}
          onClick={onClose}
        >
          ×
        </button>
      </header>
      <SkillInspector
        key={selected.name}
        row={selected}
        state={state}
        control={control}
        l={l}
      />
    </aside>
  );
}

function buildSkillColumns({
  states,
  busy,
  onChange,
  t,
  l,
}: {
  states: Record<string, Tristate>;
  busy?: boolean;
  onChange: (name: string, value: Tristate) => void;
  t: ReturnType<typeof useT>;
  l: (ja: string, en: string) => string;
}) {
  return [
    {
      label: l("ソース", "Source"),
      width: "16%",
      className: "catalog-origin",
      render: (row: SkillRow) => row.source,
    },
    {
      label: l("投影", "Projection"),
      width: "18%",
      render: (row: SkillRow) => (
        <div className="catalog-projection">
          <span>{t(`tristate.${states[row.name]}`)}</span>
          <NordicSkillState
            name={row.name}
            groupLabel={`${row.name} ${l("状態", "state")}`}
            state={states[row.name]}
            busy={busy}
            canActivate={row.can_activate}
            onChange={(value) => onChange(row.name, value)}
          />
        </div>
      ),
    },
  ];
}

function CatalogToolbar({
  catalog,
  all,
  initial,
  busy,
  hasManagedActive,
  onBulkOff,
  presets,
  l,
}: {
  catalog: ReturnType<typeof useCatalog>;
  all: SkillRow[];
  initial: Record<string, Tristate>;
  busy?: boolean;
  hasManagedActive?: boolean;
  onBulkOff?: () => void;
  presets: ReactNode;
  l: (ja: string, en: string) => string;
}) {
  const t = useT();
  const { toolsRef, closeTools, onToolToggle } = useToolbarMenuDismiss();
  return (
    <div
      className="catalog-toolbar"
      aria-label={l("Global 操作", "Global actions")}
      role="group"
    >
      <CatalogFilters catalog={catalog} all={all} states={initial} l={l} />
      <div ref={toolsRef} className="catalog-toolbar-secondary">
        <BulkOffDisclosure
          busy={busy}
          hasManagedActive={hasManagedActive}
          onBulkOff={onBulkOff}
          onToggle={onToolToggle}
          onClose={closeTools}
          l={l}
        />
        <details name="global-tools" onToggle={onToolToggle}>
          <summary>{t("preset.title")}</summary>
          <div className="catalog-tool-panel">{presets}</div>
        </details>
        <CatalogSourceFilter catalog={catalog} all={all} l={l} />
      </div>
    </div>
  );
}

function SkillDetailStateControl({
  row,
  state,
  busy,
  onChange,
  l,
}: {
  row?: SkillRow;
  state?: Tristate;
  busy?: boolean;
  onChange: (name: string, value: Tristate) => void;
  l: (ja: string, en: string) => string;
}) {
  if (!row || !state) return null;
  return (
    <NordicSkillState
      name={"detail:" + row.name}
      groupLabel={`${row.name}${l(" 詳細", " details")} ${l("状態", "state")}`}
      state={state}
      busy={busy}
      canActivate={row.can_activate}
      onChange={(value) => onChange(row.name, value)}
    />
  );
}

function SkillSortButton({
  descending,
  onToggle,
  label,
}: {
  descending: boolean;
  onToggle: () => void;
  label: string;
}) {
  return (
    <button type="button" onClick={onToggle}>
      {label} {descending ? "↓" : "↑"}
    </button>
  );
}

export function NordicSkills({
  rows,
  archivedRows,
  onApply,
  onBulkOff,
  hasManagedActive,
  busy,
  presets,
}: Props) {
  const t = useT();
  const { settings } = useUiSettings();
  const l = (ja: string, en: string) => (settings.locale === "ja" ? ja : en);
  const metadata = useWorkbenchMetadata().data;
  const all = useMemo(() => [...rows, ...archivedRows], [rows, archivedRows]);
  const { initial, states, setChanges, dirty } = useProjectionChanges(all);
  const { selectedName, inspectorRef, selectSkill } = useNordicSkillInspector();
  const catalog = useCatalog(all, initial, selectedName);
  const { descending, setDescending, filtered, visible, selected, loadMore } =
    catalog;
  const [closed, setClosed] = useState(false);
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const activeSelected = closed ? undefined : selected;
  const updateState = (name: string, value: Tristate) =>
    setChanges((current) => ({ ...current, [name]: value }));
  const selectedState = selected ? states[selected.name] : undefined;
  const selectedControl = (
    <SkillDetailStateControl
      row={selected}
      state={selectedState}
      busy={busy}
      onChange={updateState}
      l={l}
    />
  );
  const columns = buildSkillColumns({
    states,
    busy,
    onChange: updateState,
    t,
    l,
  });

  const handleSelect = (name: string) => {
    setClosed(false);
    selectSkill(name);
    if (window.matchMedia("(max-width:767px)").matches) {
      setMobileSheetOpen(true);
    }
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (dirty && !busy) onApply(states);
  };

  return (
    <>
      <CatalogToolbar
        catalog={catalog}
        all={all}
        initial={initial}
        busy={busy}
        hasManagedActive={hasManagedActive}
        onBulkOff={onBulkOff}
        presets={presets}
        l={l}
      />
      <form
        id="global-projection"
        className="catalog-form"
        onSubmit={handleSubmit}
      >
        <div
          className={`nordic-skill-body ${activeSelected ? "" : "no-inspector"}`}
        >
          <div className="catalog-list-pane">
            <NordicSkillList
              rows={visible}
              icon={skillIcon}
              label={l("Global スキル", "Global skills")}
              skillLabel={
                <SkillSortButton
                  descending={descending}
                  onToggle={() => setDescending(!descending)}
                  label={l("スキル", "SKILL")}
                />
              }
              selected={activeSelected?.name}
              onSelect={handleSelect}
              state={(row) => states[row.name]}
              columns={columns}
            />
            <CatalogTableFooter
              visibleCount={visible.length}
              filteredCount={filtered.length}
              loadMore={loadMore}
              inspectorRef={inspectorRef}
              dirty={dirty}
              busy={busy}
              onReset={() => setChanges({})}
              l={l}
            />
            <HermesBulkSync profiles={metadata?.hermesProfiles} l={l} />
          </div>
          <SkillInspectorAside
            selected={activeSelected}
            state={selectedState}
            control={selectedControl}
            inspectorRef={inspectorRef}
            onClose={() => setClosed(true)}
            l={l}
          />
        </div>
      </form>
      <SkillMobileSheet
        open={mobileSheetOpen}
        selected={selected}
        state={selectedState}
        control={selectedControl}
        onClose={() => setMobileSheetOpen(false)}
        l={l}
      />
    </>
  );
}

function CatalogFilters({
  catalog,
  all,
  states,
  l,
}: {
  catalog: ReturnType<typeof useCatalog>;
  all: SkillRow[];
  states: Record<string, Tristate>;
  l: (ja: string, en: string) => string;
}) {
  const { tab, setTab } = catalog;
  const tabCounts = projectionTabCounts(all, states);
  const t = useT();
  return (
    <div
      className="catalog-toolbar-pills"
      aria-label={l("状態で絞り込む", "Filter by state")}
    >
      {(["all", "active", "off", "archive"] as const).map((value) => (
        <button
          key={value}
          type="button"
          aria-pressed={tab === value}
          onClick={() => setTab(value)}
        >
          {t(`tristate.${value}`)} {tabCounts[value]}
        </button>
      ))}
    </div>
  );
}

function CatalogSourceFilter({
  catalog,
  all,
  l,
}: {
  catalog: ReturnType<typeof useCatalog>;
  all: SkillRow[];
  l: (ja: string, en: string) => string;
}) {
  const { source, setSource } = catalog;
  return (
    <label className="catalog-filter">
      <svg
        width="14"
        height="14"
        viewBox="0 0 18 18"
        stroke="currentColor"
        fill="none"
        strokeWidth="1.4"
        aria-hidden
      >
        <path d="M2 5h14M2 13h14" />
        <circle cx="11" cy="5" r="2" fill="var(--surface)" />
        <circle cx="7" cy="13" r="2" fill="var(--surface)" />
      </svg>
      {source || l("全ソース", "All sources")}
      <select
        aria-label={l("ソースで絞り込み", "Filter by source")}
        value={source}
        onChange={(e) => setSource(e.target.value)}
      >
        <option value="">{l("全ソース", "All sources")}</option>
        {Array.from(new Set(all.map((row) => row.source))).map((kind) => (
          <option key={kind} value={kind}>
            {kind}
          </option>
        ))}
      </select>
    </label>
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

function observeMore(
  node: HTMLButtonElement | null,
  loadMore: () => void,
  inspectorRef: RefObject<HTMLElement | null>
) {
  if (!node || typeof IntersectionObserver === "undefined") return;
  const observer = new IntersectionObserver(
    (entries) => {
      if (
        window.matchMedia("(max-width:1079px)").matches &&
        inspectorRef.current?.contains(document.activeElement) &&
        inspectorRef.current.getBoundingClientRect().top < window.innerHeight
      )
        return;
      if (entries.some((entry) => entry.isIntersecting)) loadMore();
    },
    { rootMargin: "0px 0px 400px" }
  );
  observer.observe(node);
  return () => observer.disconnect();
}

function useCatalog(
  all: SkillRow[],
  states: Record<string, Tristate>,
  selectedName?: string
) {
  const [filter] = useLoomFilter();
  const [tab, setTab] = useState<"all" | Tristate>("all");

  const [source, setSource] = useState("");
  const [descending, setDescending] = useState(false);
  if (source && !all.some((row) => row.source === source)) {
    setSource("");
  }
  const filtered = sortCatalogRows(
    filterProjectionRows(all, states, tab, filter).filter(
      (row) => !source || source === row.source
    ),
    states,
    descending
  );
  const query = JSON.stringify([filter, tab, source, descending]);
  const [previous, setProgress] = useState(() => initialProgress(query));
  const { progress, selected, visible, hasMore, advance } = catalogWindow(
    filtered,
    selectedName,
    query,
    previous
  );
  if (progress !== previous) setProgress(progress);
  return {
    tab,
    setTab,
    source,
    setSource,
    descending,
    setDescending,
    selected,
    loadMore: hasMore ? () => setProgress(advance) : undefined,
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
            draft: undefined,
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
            draft: undefined,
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
          draft: undefined,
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
