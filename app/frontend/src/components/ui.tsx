import {
  useEffect,
  useReducer,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
} from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { api, ApiError } from "@/api/client";
import type { Counts } from "@shared/api-types";
import { useListViewSearch } from "@/router-search";
import { useT } from "@/settings/react";
import { errMessage, type Translator } from "@/api/messages";
import { InspectionPanel } from "./inspection-panel";
import { SidebarBottomBar } from "./sidebar-bottom-bar";
import { useWorkbenchMetadata } from "./workbench-metadata";
import { WovenS } from "./woven-s";
import "../styles/refined-components.css";

/* ======================================================================
 * Workbench shell — A案「ワークベンチ」構造。
 * トップバー(brand・検索・counts) + 左ナビ(deck ツリー + Projection)
 * + 中央ステージ + 右ドロワー(更新・プリセット)。
 * モチーフは "loom": 経糸インジケータ・織りバー・十字テクスチャ。
 * ====================================================================== */

/**
 * トップバーのグローバル検索。リスト側へ "loom:filter" CustomEvent を流し、
 * 表示中ページの NordicSkills / CheckboxList / SelectableSkills の絞り込みに接続する。
 * useListViewSearch 経由で URL (?q=) にも反映され、リロードで復元される。
 */
function TopSearch({
  repositories = false,
  mobile = false,
}: {
  repositories?: boolean;
  mobile?: boolean;
}) {
  const t = useT();
  const [urlSearch, setUrlSearch] = useListViewSearch();
  const [value, setValue] = useState(urlSearch.q ?? "");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (mobile) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobile]);

  // リスト側の SearchField から dispatch された loom:filter にも追従し、
  // どちらの入力から変更しても表示が一致するようにする。
  useEffect(() => {
    const onFilter = (event: Event) => {
      setValue((event as CustomEvent<string>).detail ?? "");
    };
    window.addEventListener("loom:filter", onFilter);
    return () => window.removeEventListener("loom:filter", onFilter);
  }, []);

  const dispatch = (next: string) => {
    setValue(next);
    setUrlSearch({ q: next || undefined });
    window.dispatchEvent(new CustomEvent("loom:filter", { detail: next }));
  };

  return (
    <label
      className={`flex h-8 items-center gap-2 rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--color-field)] px-2.5 text-[var(--text-sm)] text-[var(--muted)] transition-[border-color,box-shadow] duration-100 focus-within:border-[var(--accent)] focus-within:shadow-[0_0_0_3px_var(--selected)] ${
        mobile
          ? "w-full"
          : "workbench-top-search w-[240px] max-w-full flex-none max-md:hidden"
      }`}
    >
      <svg
        width="14"
        height="14"
        viewBox="0 0 14 14"
        fill="none"
        aria-hidden="true"
        className="shrink-0 opacity-75"
      >
        <circle cx="6" cy="6" r="4.4" stroke="currentColor" strokeWidth="1.4" />
        <path
          d="M9.4 9.4L13 13"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
        />
      </svg>
      <input
        ref={inputRef}
        type="search"
        aria-label={t("search.aria")}
        value={value}
        onChange={(e) => dispatch(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            dispatch("");
            e.currentTarget.blur();
          }
        }}
        placeholder={
          repositories ? t("search.repositories") : t("search.skills")
        }
        className="w-full min-w-0 bg-transparent font-[family-name:inherit] text-[var(--ink)] outline-none placeholder:text-[var(--muted)] placeholder:opacity-80"
      />
      {!mobile ? (
        <kbd className="shrink-0 rounded-[5px] border border-[var(--border)] bg-[var(--surface)] px-1.5 py-px font-[family-name:var(--font-mono)] text-[10px] leading-4 text-[var(--muted)]">
          ⌘K
        </kbd>
      ) : null}
    </label>
  );
}

/** ナビ項目のアイコン — サイドナビ・タブレットのレール・モバイルのタブバーで共有 */
function NavIcon({ id, size = 14 }: { id: string; size?: number }) {
  const paths: Record<string, string> = {
    global:
      "M7 1.6a5.4 5.4 0 1 0 0 10.8A5.4 5.4 0 0 0 7 1.6ZM1.6 7h10.8M7 1.6c1.5 1.5 2.2 3.3 2.2 5.4S8.5 10.9 7 12.4C5.5 10.9 4.8 9.1 4.8 7S5.5 3.1 7 1.6Z",
    "external-sources":
      "M8.2 1.8h4v4M12.2 1.8 6.8 7.2M10.6 8.4v2.8a1 1 0 0 1-1 1H2.8a1 1 0 0 1-1-1V4.4a1 1 0 0 1 1-1h2.8",
    drafts: "M9.4 2.2l2.4 2.4-7 7-3 .6.6-3 7-7ZM8.2 3.4l2.4 2.4",
    settings:
      "M7 4.9a2.1 2.1 0 1 0 0 4.2 2.1 2.1 0 0 0 0-4.2ZM7 1.6v1.7M7 10.7v1.7M1.6 7h1.7M10.7 7h1.7M3.2 3.2l1.2 1.2M9.6 9.6l1.2 1.2M10.8 3.2L9.6 4.4M4.4 9.6l-1.2 1.2",
    projects: "M1 3h5l1 1.5h6V12H1Z",
    nodes:
      "M3 4a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3ZM11 4a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3ZM7 13a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3ZM4.2 3.4l2.1 6.7M9.8 3.4l-2.1 6.7M4.5 2.5h5",
    deck: "M1 4l6-3 6 3-6 3zM1 7l6 3 6-3M1 10l6 3 6-3",
    menu: "M2 3.5h10M2 7h10M2 10.5h10",
  };
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 14 14"
      fill="none"
      aria-hidden="true"
      className="shrink-0 opacity-75"
    >
      <path
        d={paths[id]}
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const PRIMARY_NAV = [
  { to: "/global", key: "nav.global", id: "global" },
  { to: "/external-sources", key: "nav.external", id: "external-sources" },
  { to: "/drafts", key: "nav.drafts", id: "drafts" },
] as const;

const isNavActive = (current: string, id: string) =>
  current === id || (id === "global" && current === "");

function navItemCount(
  metadata: ReturnType<typeof useWorkbenchMetadata>["data"],
  id: string
) {
  if (!metadata) return undefined;
  const counts: Record<string, number> = {
    global: metadata.globalCounts.total,
    drafts: metadata.draftCount,
    "external-sources": metadata.sourceCount,
  };
  return counts[id];
}

function CatalogBadge() {
  const t = useT();
  const metadata = useWorkbenchMetadata().data;
  return (
    <div
      className="catalog-name"
      title={metadata?.catalogName ?? t("global.catalogTitle")}
    >
      <svg
        width="15"
        height="15"
        viewBox="0 0 18 18"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        aria-hidden
      >
        <circle cx="4" cy="3" r="2" />
        <circle cx="4" cy="15" r="2" />
        <circle cx="14" cy="3" r="2" />
        <path d="M4 5v8c0-4 10 0 10-8" />
      </svg>
      <span className="catalog-label">
        {metadata?.catalogName ?? t("global.catalogTitle")}
      </span>
    </div>
  );
}

type SideNavProps = {
  current: string;
  decks: string[];
  projectNavigation?: ReactNode;
};

function SideNav({ current, decks, projectNavigation }: SideNavProps) {
  const t = useT();
  const metadata = useWorkbenchMetadata().data;
  const [creating, setCreating] = useState(false);
  const projects = useQuery({ queryKey: ["projects"], queryFn: api.projects });
  const nodes = useQuery({
    queryKey: ["nodes"],
    queryFn: api.nodes,
    staleTime: 30_000,
    retry: false,
  });
  const resolvedDecks =
    decks.length > 0 ? decks : Object.keys(metadata?.deckCounts ?? {});

  return (
    <div className="side-nav-scroll">
      <nav aria-label={t("nav.aria")}>
        <CatalogBadge />
        <p className="workbench-nav-heading">{t("nav.workspace")}</p>
        {PRIMARY_NAV.map((item) => (
          <Link
            key={item.id}
            to={item.to}
            aria-current={isNavActive(current, item.id) ? "page" : undefined}
            className="side-nav-link"
          >
            <NavIcon id={item.id} size={15} />
            {t(item.key)}
            <small className="nav-count">
              {navItemCount(metadata, item.id)}
            </small>
          </Link>
        ))}
        <Link
          to="/projects"
          aria-current={current === "projects" ? "page" : undefined}
          className="side-nav-link"
        >
          <NavIcon id="projects" size={15} />
          {t("nav.projects")}
          <small className="nav-count">{projects.data?.projects.length}</small>
        </Link>
        <Link
          to="/nodes"
          aria-current={current === "nodes" ? "page" : undefined}
          className="side-nav-link"
        >
          <NavIcon id="nodes" size={15} />
          {t("nav.nodes")}
          {nodes.data ? (
            <small className="nav-count">{nodes.data.nodes.length}</small>
          ) : null}
        </Link>
        {projectNavigation}
        <div className="side-nav-decks">
          {t("nav.decks")}
          <button
            type="button"
            aria-label={t("nav.newDeck")}
            aria-expanded={creating}
            aria-controls="create-deck-form"
            onClick={() => setCreating(!creating)}
          >
            +
          </button>
        </div>
        {resolvedDecks.map((deck) => (
          <Link
            key={deck}
            to="/project-decks/$deckName"
            params={{ deckName: deck }}
            aria-current={current === `project:${deck}` ? "page" : undefined}
            className="side-nav-link"
          >
            <NavIcon id="deck" size={15} />
            <span className="truncate">{deck}</span>
            <small className="nav-count">{metadata?.deckCounts[deck]}</small>
          </Link>
        ))}
      </nav>
      {creating ? <CreateDeckForm onClose={() => setCreating(false)} /> : null}
    </div>
  );
}

/** モバイル (max-md) の下部タブバー — 5つの主要セクションへ常時アクセス */
function MobileTabBar({ current }: { current: string }) {
  const t = useT();
  const items = [
    { to: "/global", key: "nav.mobile.global", id: "global" },
    {
      to: "/external-sources",
      key: "nav.mobile.external",
      id: "external-sources",
    },
    { to: "/projects", key: "nav.mobile.projects", id: "projects" },
    { to: "/nodes", key: "nav.mobile.nodes", id: "nodes" },
    { to: "/settings", key: "nav.mobile.settings", id: "settings" },
  ] as const;
  return (
    <nav
      aria-label={t("nav.aria")}
      className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-[var(--border)] bg-[var(--surface)] pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      {items.map((item) => {
        const active = isNavActive(current, item.id);
        return (
          <Link
            key={item.id}
            to={item.to}
            aria-current={active ? "page" : undefined}
            className={`flex min-h-[54px] flex-col items-center justify-center gap-0.5 text-[10px] leading-3 transition-colors duration-100 ${
              active
                ? "font-semibold text-[var(--color-accent-strong)]"
                : "font-normal text-[var(--muted)]"
            }`}
          >
            <NavIcon id={item.id} size={17} />
            <span>{t(item.key)}</span>
          </Link>
        );
      })}
    </nav>
  );
}

/* ======================================================================
 * Modal — ネイティブ <dialog> (showModal) でフォーカストラップ・Esc・inert を
 * 任せる。狭い画面 (max-sm) の center はボトムシートになる。
 * ====================================================================== */

export function Modal({
  open,
  onClose,
  labelledBy,
  children,
  placement = "center",
}: {
  open: boolean;
  onClose: () => void;
  labelledBy: string;
  children: ReactNode;
  /** center: 中央 (max-sm はボトムシート) / left: 左ドロワー (ナビ) */
  placement?: "center" | "left";
}) {
  const ref = useRef<HTMLDialogElement>(null);
  // 押下も backdrop で始まったときだけ閉じる (入力中のドラッグ選択で閉じない)
  const pressedBackdrop = useRef(false);
  // ネイティブに閉じられたのに open のままなら、再描画して開き直す
  const [resync, bumpResync] = useReducer((n: number) => n + 1, 0);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || dialog.open === open) return;
    if (open) dialog.showModal();
    else dialog.close();
  }, [open, resync]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={labelledBy}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClose={() => {
        // Esc 連打では cancel を止められず閉じる。親へ伝え、拒否されたら開き直す
        if (!open) return;
        onClose();
        bumpResync();
      }}
      onPointerDown={(e) => {
        pressedBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        // ::backdrop のクリックは dialog 自身へのクリックとして届く
        if (pressedBackdrop.current && e.target === e.currentTarget) onClose();
        pressedBackdrop.current = false;
      }}
      className={`loom-dialog max-w-none border border-[var(--color-rule)] bg-[var(--surface)] p-0 text-[var(--color-ink)] shadow-[0_2px_4px_oklch(20%_0.02_260/0.06),0_24px_64px_oklch(20%_0.02_260/0.18)] ${
        placement === "left"
          ? "loom-drawer m-0 h-dvh max-h-none w-[min(300px,85vw)] rounded-r-[var(--radius-lg)] border-l-0"
          : "m-auto w-[min(520px,calc(100vw-2rem))] rounded-[var(--radius-lg)] max-sm:mb-0 max-sm:w-full max-sm:rounded-b-none"
      }`}
    >
      {open ? children : null}
    </dialog>
  );
}

export type WorkbenchShellProps = {
  title: string;
  /** 見出し右横の件数ピル (任意。Settings 等は省略) */
  count?: number;
  actions?: ReactNode;
  sidebar?: ReactNode;
  projectNavigation?: ReactNode;
  workspace?: boolean;
  screen?: "global" | "sources";
  drawerPlacement?: "aside" | "footer";
  /** 見出し上の小さな一行 (後方互換用) */
  overline?: string;
  /** 見出し横の補足 (検索欄がない画面等で表示) */
  sub?: string;
  counts?: Counts | null;
  current: string;
  decks?: string[];
  /** 右ドロワーに置くパネル (更新・プリセット等)。狭い画面ではステージ下に回る。 */
  drawer?: ReactNode;
  /** ドロワーがないとき、右列を空けずにステージを広げる */
  fillEmptyDrawer?: boolean;
  /** トップバーにグローバル検索を出す (リスト絞り込みに接続) */
  searchable?: boolean;
  children: ReactNode;
};

function MobileSearchStrip({
  searchable,
  repositories,
}: {
  searchable?: boolean;
  repositories: boolean;
}) {
  if (!searchable) return null;
  return (
    <div className="workbench-mobile-search md:hidden">
      <TopSearch repositories={repositories} mobile />
    </div>
  );
}

function SidebarFrame({
  sidebar,
  fallback,
  bottomBar,
}: {
  sidebar?: ReactNode;
  fallback: ReactNode;
  bottomBar: ReactNode;
}) {
  return (
    <div className="side-nav">
      {sidebar ? <div className="side-nav-scroll">{sidebar}</div> : fallback}
      {bottomBar}
    </div>
  );
}

function NavDrawerModal({
  open,
  onClose,
  sidebar,
  fallback,
  bottomBar,
}: {
  open: boolean;
  onClose: () => void;
  sidebar?: ReactNode;
  fallback: ReactNode;
  bottomBar: ReactNode;
}) {
  const t = useT();
  return (
    <Modal
      open={open}
      onClose={onClose}
      labelledBy="nav-drawer-title"
      placement="left"
    >
      <div
        className="flex h-full flex-col bg-[var(--color-canvas)] p-3"
        onClickCapture={(e) => {
          if ((e.target as HTMLElement).closest("a")) onClose();
        }}
      >
        <div className="mb-3 flex items-center justify-between">
          <Link to="/global" className="workbench-brand !mb-0">
            <WovenS size={24} />
            Skill Loom
          </Link>
          <button
            type="button"
            aria-label={t("toast.dismiss")}
            onClick={onClose}
            className="grid size-8 place-items-center rounded-[var(--radius-sm)] text-[var(--muted)] hover:bg-[var(--color-paper-3)] hover:text-[var(--ink)]"
          >
            ×
          </button>
        </div>
        <h2 id="nav-drawer-title" className="sr-only">
          {t("nav.aria")}
        </h2>
        <SidebarFrame
          sidebar={sidebar}
          fallback={fallback}
          bottomBar={bottomBar}
        />
      </div>
    </Modal>
  );
}

function WorkbenchHeader({
  title,
  badgeCount,
  sub,
  searchable,
  repositories,
  actions,
  onOpenNav,
}: {
  title: string;
  badgeCount?: number;
  sub?: string;
  searchable?: boolean;
  repositories: boolean;
  actions?: ReactNode;
  onOpenNav: () => void;
}) {
  const t = useT();
  return (
    <header className="workbench-header">
      <button
        type="button"
        className="workbench-menu"
        aria-label={t("nav.open")}
        onClick={onOpenNav}
      >
        <NavIcon id="menu" size={16} />
      </button>
      <h1>
        {title}
        {badgeCount !== undefined ? (
          <span className="workbench-header-count" aria-hidden>
            {badgeCount}
          </span>
        ) : null}
      </h1>
      {sub ? <p>{sub}</p> : null}
      <div className="workbench-actions">
        {searchable ? <TopSearch repositories={repositories} /> : null}
        {actions}
      </div>
    </header>
  );
}

function WorkbenchBody({
  drawer,
  drawerPlacement,
  children,
}: {
  drawer?: ReactNode;
  drawerPlacement: "aside" | "footer";
  children: ReactNode;
}) {
  const t = useT();
  const hasAside = Boolean(drawer && drawerPlacement === "aside");
  return (
    <div className={`workbench-body ${hasAside ? "has-drawer" : ""}`}>
      <main id="stage" className="workbench-stage">
        <WorkbenchMetadataFailure />
        <InspectionPanel />
        {children}
        {drawer && drawerPlacement === "footer" ? (
          <details className="m-5 text-xs">
            <summary className="cursor-pointer">{t("preset.title")}</summary>
            <div className="mt-4 grid gap-4">{drawer}</div>
          </details>
        ) : null}
      </main>
      {hasAside ? (
        <aside className="workbench-inspector">{drawer}</aside>
      ) : null}
    </div>
  );
}

function WorkbenchSidebar({
  sidebar,
  fallback,
  bottomBar,
}: {
  sidebar?: ReactNode;
  fallback: ReactNode;
  bottomBar: ReactNode;
}) {
  return (
    <aside className="workbench-sidebar">
      {!sidebar ? (
        <Link to="/global" className="workbench-brand">
          <WovenS size={24} />
          Skill Loom
        </Link>
      ) : null}
      <SidebarFrame
        sidebar={sidebar}
        fallback={fallback}
        bottomBar={bottomBar}
      />
    </aside>
  );
}

function resolveBadgeCount(
  count: number | undefined,
  screen: WorkbenchShellProps["screen"],
  counts: Counts | null | undefined
): number | undefined {
  if (count !== undefined) return count;
  return screen === "global" ? counts?.total : undefined;
}

// ドロワー列は常に確保し、ページが望むときだけ空の列を省く。
export function WorkbenchShell({
  title,
  count,
  actions,
  sidebar,
  projectNavigation,
  workspace = false,
  screen,
  drawerPlacement = "aside",
  sub,
  counts,
  current,
  decks = [],
  drawer,
  searchable,
  children,
}: WorkbenchShellProps) {
  const t = useT();
  const [navOpen, setNavOpen] = useState(false);
  const openNav = () => setNavOpen(true);
  const closeNav = () => setNavOpen(false);
  const badgeCount = resolveBadgeCount(count, screen, counts);
  const isSources = screen === "sources";
  const sideNav = (
    <SideNav
      current={current}
      decks={decks}
      projectNavigation={projectNavigation}
    />
  );
  const bottomBar = <SidebarBottomBar current={current} counts={counts} />;

  return (
    <div className={workbenchClass(workspace, screen)}>
      <a
        href="#stage"
        className="sr-only rounded-[var(--radius-sm)] bg-[var(--color-accent)] px-3 py-2 text-[var(--color-accent-ink)] focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50"
      >
        {t("common.skipToContent")}
      </a>
      <WorkbenchSidebar
        sidebar={sidebar}
        fallback={sideNav}
        bottomBar={bottomBar}
      />
      <div className="workbench-surface">
        <WorkbenchHeader
          title={title}
          badgeCount={badgeCount}
          sub={sub}
          searchable={searchable}
          repositories={isSources}
          actions={actions}
          onOpenNav={openNav}
        />
        <MobileSearchStrip searchable={searchable} repositories={isSources} />
        <WorkbenchBody drawer={drawer} drawerPlacement={drawerPlacement}>
          {children}
        </WorkbenchBody>
      </div>
      <MobileTabBar current={current} />
      <NavDrawerModal
        open={navOpen}
        onClose={closeNav}
        sidebar={sidebar}
        fallback={sideNav}
        bottomBar={bottomBar}
      />
    </div>
  );
}

function workbenchClass(workspace: boolean, screen?: "global" | "sources") {
  return `workbench ${workspace ? "workbench-workspace" : ""} ${screen ? `nordic-${screen}` : ""}`;
}

/* ======================================================================
 * 汎用部品 (既存 API を維持)
 * ====================================================================== */

type CreateDeckFormProps = {
  onClose: () => void;
};

/**
 * 空の Project Deck を作るフォーム。作成まわりの状態と API 呼び出しを
 * SideNav（汎用 UI の置き場）から切り離して持つ。
 */
function CreateDeckForm({ onClose }: CreateDeckFormProps) {
  const t = useT();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const create = useMutation({
    mutationFn: (deckName: string) => api.createProjectDeck(deckName),
    onSuccess: (data) => {
      const deckName = data.deckName;
      setName("");
      setError("");
      qc.setQueryData(["project-deck", deckName, false], data);
      void qc.invalidateQueries();
      onClose();
      navigate({
        to: "/project-decks/$deckName",
        params: { deckName },
      });
    },
    onError: (err) => {
      setError(err instanceof ApiError ? err.message : (err as Error).message);
    },
  });

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const submit = () => {
    const trimmed = name.trim();
    if (!trimmed || create.isPending) return;
    setError("");
    create.mutate(trimmed);
  };

  const close = () => {
    if (create.isPending) return;
    setName("");
    setError("");
    onClose();
  };

  return (
    <div
      id="create-deck-form"
      className="mt-2 flex flex-wrap items-center gap-2 rounded-[var(--radius-md)] border border-[var(--color-chrome-border)] bg-[var(--color-chrome)] p-2 shadow-[var(--shadow-lift)] backdrop-blur-[20px] backdrop-saturate-180"
    >
      <label
        htmlFor="new-deck-name"
        className="text-sm text-[var(--color-ink-2)]"
      >
        {t("deckForm.label")}
      </label>
      <input
        id="new-deck-name"
        ref={inputRef}
        type="text"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") submit();
          if (e.key === "Escape") close();
        }}
        disabled={create.isPending}
        placeholder={t("deckForm.placeholder")}
        autoComplete="off"
        spellCheck={false}
        className="min-w-[160px] flex-1 rounded-[var(--radius-sm)] border border-[var(--color-rule)] bg-[var(--color-paper-2)] px-3 py-1.5 font-[family-name:var(--font-mono)] text-sm outline-none transition-[border-color,box-shadow] duration-100 focus:border-[var(--color-focus)] focus:shadow-[0_0_0_3px_var(--color-accent-soft)] disabled:cursor-not-allowed disabled:opacity-60"
      />
      <Button
        variant="primary"
        disabled={create.isPending || !name.trim()}
        onClick={submit}
      >
        {pendingLabel(
          create.isPending,
          t("common.create"),
          t("common.creating")
        )}
      </Button>
      <Button disabled={create.isPending} onClick={close}>
        {t("common.cancel")}
      </Button>
      {error ? (
        <p className="m-0 basis-full text-sm text-[var(--color-ink)] [text-wrap:pretty]">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function failureDetail(t: Translator, error: unknown): string {
  if (!(error instanceof ApiError))
    return error instanceof Error ? error.message : String(error);
  const detail = `${errMessage(t, error)} (HTTP ${error.status})`;
  return error.status === 404
    ? `${detail} ${t("api.missingEndpoint")}`
    : detail;
}

export function QueryFailure({
  title,
  error,
  retrying,
  retryLabel,
  onRetry,
}: {
  title: string;
  error: unknown;
  retrying: boolean;
  retryLabel: string;
  onRetry: () => void;
}) {
  const t = useT();
  return (
    <div
      role="alert"
      className="mb-3 flex flex-wrap items-center gap-3 rounded-[var(--radius-md)] border border-[var(--color-rule)] bg-[var(--color-paper-2)] px-3.5 py-2.5 text-sm text-[var(--color-ink)]"
    >
      <p className="m-0 min-w-0 flex-[1_1_16rem] [overflow-wrap:anywhere]">
        <strong>{title}</strong> {failureDetail(t, error)}
      </p>
      <Button disabled={retrying} onClick={onRetry}>
        {retryLabel}
      </Button>
    </div>
  );
}

function WorkbenchMetadataFailure() {
  const t = useT();
  const query = useWorkbenchMetadata();
  if (!query.isError) return null;
  return (
    <QueryFailure
      title={t("workbench.metadataFailed")}
      error={query.error}
      retrying={query.isFetching}
      retryLabel={t("common.retry")}
      onRetry={() => void query.refetch()}
    />
  );
}

export function Message({ text }: { text?: string }) {
  if (!text) return null;
  return (
    <div
      className="mb-3 rounded-[var(--radius-md)] border border-[var(--color-accent-soft)] bg-[var(--color-accent-soft)] px-3.5 py-2.5 text-sm text-[var(--color-ink)] [text-wrap:pretty]"
      role="status"
      aria-live="polite"
    >
      {text}
    </div>
  );
}

export function pendingLabel(pending: boolean, idle: string, loading: string) {
  return pending ? loading : idle;
}

export function ActionStatus({ text }: { text?: string }) {
  if (!text) return null;
  return (
    <div
      className="mb-3 flex items-center gap-2.5 rounded-[var(--radius-md)] border border-[var(--color-rule)] bg-[var(--color-paper-2)] px-3.5 py-2.5 text-sm text-[var(--color-ink-2)]"
      role="status"
      aria-live="polite"
    >
      <span
        className="action-status-spinner inline-block size-3.5 shrink-0 rounded-full border-2 border-[var(--color-rule)] border-t-[var(--color-accent)]"
        aria-hidden
      />
      {text}
    </div>
  );
}

/**
 * 操作結果のトースト — ink 面・右下 (max-sm は下端いっぱい)・自動で消える。
 * action は「直前に戻す」等の取り消し導線。
 */
export function Toast({
  id,
  text,
  action,
  onDismiss,
}: {
  /** 表示ごとに変える。同じ文言が続いてもタイマーと入場アニメをやり直す */
  id?: number;
  text?: string;
  action?: { label: string; onClick: () => void };
  onDismiss: () => void;
}) {
  const t = useT();
  // ホバー・フォーカス中は自動で消さない (操作ボタンを押す前に消えないように)
  const [paused, setPaused] = useState(false);
  // ホバー中に閉じると pointerleave が来ないので、次の表示で解除する
  const [prevId, setPrevId] = useState(id);
  if (prevId !== id) {
    setPrevId(id);
    setPaused(false);
  }
  useEffect(() => {
    if (!text || paused) return;
    const timer = window.setTimeout(onDismiss, 8000);
    return () => window.clearTimeout(timer);
  }, [id, text, paused, onDismiss]);
  return (
    <div
      role="status"
      aria-live="polite"
      className="toast-region pointer-events-none fixed right-4 bottom-4 z-50 max-w-[min(420px,calc(100vw-2rem))] max-md:bottom-[calc(4.5rem+env(safe-area-inset-bottom))] max-sm:right-3 max-sm:left-3 max-sm:max-w-none"
    >
      {text ? (
        <div
          key={id}
          onPointerEnter={() => setPaused(true)}
          onPointerLeave={() => setPaused(false)}
          onFocus={() => setPaused(true)}
          onBlur={() => setPaused(false)}
          className="toast-enter pointer-events-auto flex items-center gap-3 rounded-[var(--radius-md)] bg-[var(--color-ink)] py-2 pr-2 pl-4 text-sm text-[var(--color-paper)] shadow-[0_2px_4px_oklch(20%_0.02_260/0.06),0_24px_64px_oklch(20%_0.02_260/0.22)]"
        >
          <span className="min-w-0 flex-1 py-1 [text-wrap:pretty]">{text}</span>
          {action ? (
            <button
              type="button"
              onClick={() => {
                action.onClick();
                onDismiss();
              }}
              className="min-h-9 shrink-0 cursor-pointer rounded-[var(--radius-sm)] px-2 font-semibold text-[oklch(80%_0.1_255)] transition-[background] duration-100 hover:bg-[oklch(100%_0_0/0.08)]"
            >
              {action.label}
            </button>
          ) : null}
          <button
            type="button"
            aria-label={t("toast.dismiss")}
            onClick={onDismiss}
            className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-[var(--radius-sm)] text-[oklch(100%_0_0/0.6)] transition-[background,color] duration-100 hover:bg-[oklch(100%_0_0/0.08)] hover:text-[var(--color-paper)]"
          >
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
              <path
                d="M2.5 2.5l7 7M9.5 2.5l-7 7"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function BusyRegion({
  busy,
  children,
  className = "",
}: {
  busy?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`${className}${busy ? " opacity-60 transition-opacity duration-200 ease-out" : ""}`}
      aria-busy={busy || undefined}
    >
      {children}
    </div>
  );
}

export function Button({
  children,
  variant = "secondary",
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "danger";
}) {
  return (
    <button
      type="button"
      className={`refined-button refined-button-${variant} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`skeleton-block ${className}`} aria-hidden />;
}

function LoadingShell({ children }: { children: ReactNode }) {
  return (
    <div className="workbench">
      <aside aria-hidden className="workbench-sidebar">
        <div className="mb-4 flex items-center gap-2 px-2">
          <Skeleton className="size-6 rounded-md" />
          <Skeleton className="h-4 w-24" />
        </div>
        <Skeleton className="mb-4 h-8 w-full rounded-[var(--radius-control)]" />
        <div className="flex flex-col gap-1.5">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-8 w-full" />
          ))}
        </div>
      </aside>
      <div className="workbench-surface">
        <header className="workbench-header">
          <Skeleton className="h-5 w-32" />
          <div className="workbench-actions">
            <Skeleton className="h-8 w-52 max-md:hidden" />
            <Skeleton className="h-8 w-24" />
          </div>
        </header>
        <main className="workbench-stage">{children}</main>
      </div>
    </div>
  );
}

function LoadingListRows({ count = 6 }: { count?: number }) {
  return (
    <div className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--color-rule)] bg-[var(--surface)] shadow-[var(--shadow-lift)]">
      <div className="divide-y divide-[var(--color-rule)]">
        {Array.from({ length: count }).map((_, i) => (
          <div
            key={i}
            className="grid grid-cols-[minmax(0,1fr)_12rem] items-center gap-x-3 px-3 py-3"
          >
            <div className="min-w-0 space-y-2">
              <Skeleton className="h-4 w-2/5" />
              <Skeleton className="h-3 w-full max-w-md" />
            </div>
            <Skeleton className="h-8 w-full justify-self-end rounded-full" />
          </div>
        ))}
      </div>
    </div>
  );
}

function LoadingCardGrid({ count = 6 }: { count?: number }) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3">
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--color-rule)] bg-[var(--surface)] shadow-[var(--shadow-lift)]"
        >
          <Skeleton className="aspect-[16/9] w-full rounded-none" />
          <div className="space-y-2 p-3">
            <Skeleton className="h-5 w-3/5" />
            <div className="flex flex-wrap gap-2">
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-3 w-16" />
              <Skeleton className="h-3 w-14" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

function LoadingDetailBlocks({ count = 2 }: { count?: number }) {
  return (
    <div className="grid gap-3">
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="rounded-[var(--radius-lg)] border border-[var(--color-rule)] bg-[var(--surface)] p-3 shadow-[var(--shadow-lift)]"
        >
          <Skeleton className="mb-2 h-5 w-1/3" />
          <Skeleton className="mb-3 h-4 w-full max-w-lg" />
          <Skeleton className="mb-3 h-3 w-2/5" />
          <Skeleton className="h-8 w-24 rounded-[var(--radius-sm)]" />
        </div>
      ))}
    </div>
  );
}

export type PageLoadingVariant = "list" | "cards" | "detail";

export function PageLoading({
  variant = "list",
  label,
}: {
  variant?: PageLoadingVariant;
  label?: string;
}) {
  const t = useT();
  return (
    <LoadingShell>
      <p className="sr-only" role="status" aria-live="polite">
        {label ?? t("common.loading")}
      </p>
      {variant === "cards" ? <LoadingCardGrid /> : null}
      {variant === "list" ? <LoadingListRows /> : null}
      {variant === "detail" ? <LoadingDetailBlocks /> : null}
    </LoadingShell>
  );
}

export function PageError({
  current,
  title,
  message,
  decks = [],
}: {
  current: string;
  title?: string;
  message: string;
  decks?: string[];
}) {
  const t = useT();
  return (
    <WorkbenchShell
      title={title ?? t("error.title")}
      current={current}
      decks={decks}
    >
      <Message text={message} />
      <p className="m-0 text-sm text-[var(--color-ink-2)]">{t("error.hint")}</p>
    </WorkbenchShell>
  );
}
