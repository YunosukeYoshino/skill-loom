import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ApiError, api } from "@/api/client";
import {
  apiErrorMessage,
  errMessage,
  renderApiMessage,
  type Translator,
} from "@/api/messages";
import { NordicSkills } from "@/components/nordic-skills";
import { ExternalSourceInspector } from "@/components/external-source-inspector";
import "../styles/external-sources.css";
import type {
  ApiMessage,
  CustomUpdatable,
  ExternalSourceDetailPayload,
  ExternalSourcesPayload,
  GlobalPayload,
  InstalledExternal,
  PresetPreview,
  PresetSummary,
  ReplaceableSkill,
  SkillRow,
  Tristate,
} from "@shared/api-types";
import {
  CheckboxList,
  ExternalImportForm,
  SearchField,
  SkillLink,
  filterSelection,
  useLoomFilter,
} from "@/components/lists";
import {
  externalGlobalSelection,
  externalSourceActivity,
  updateExternalGlobal,
  updatedSourcesFromError,
  writeSourcesList,
} from "./external-source-model";
import { githubRepoUrl } from "./github-repo-url";
import { DialogFrame, useConfirm } from "@/components/dialog";

import { useT, useUiSettings } from "@/settings/react";
import {
  pinnedFirst,
  resolveExternalView,
  type ExternalViewMode,
} from "@/settings/settings";
import { useListViewSearch } from "@/router-search";
import {
  ActionStatus,
  BusyRegion,
  Button,
  Message,
  QueryFailure,
  PageError,
  Modal,
  PageLoading,
  Toast,
  WorkbenchShell,
  pendingLabel,
} from "@/components/ui";

function InstallFailure({
  error,
  source,
  skills,
}: {
  error: unknown;
  source: string;
  skills: string[];
}) {
  const t = useT();
  const { settings } = useUiSettings();
  const message = errMessage(t, error);
  if (!message) return null;
  const ja = settings.locale === "ja";
  return (
    <section
      role="alert"
      className="mb-3 rounded-[var(--radius-md)] border border-[var(--color-warn)] bg-[var(--color-warn-soft)] p-3 text-sm"
    >
      <p className="m-0 whitespace-pre-wrap break-words">{message}</p>
      <p className="my-2">
        {ja
          ? "選択したスキルを閲覧して Fork できます。エラー文は詳細画面の Codex 入力欄に引き継がれます。"
          : "Inspect a selected skill and fork it. The error is carried into the detail page’s Codex prompt."}
      </p>
      <ul className="m-0 list-none space-y-1 p-0">
        {skills.map((name) => (
          <li key={name}>
            <Link
              to="/skills/$name"
              params={{ name }}
              search={{ source, skillPath: undefined, prompt: message }}
              className="inline-flex min-h-10 items-center break-all text-[var(--color-accent)] underline underline-offset-4"
            >
              {name} · {ja ? "閲覧して Fork" : "Inspect and fork"}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function useOgp(source: string, enabled = true) {
  return useQuery({
    queryKey: ["ogp", source],
    queryFn: ({ signal }) => api.ogp(source, signal),
    enabled,
    staleTime: 60 * 60 * 1000,
    retry: false,
  });
}

const viewportCallbacks = new WeakMap<Element, () => void>();
let sharedViewportObserver: IntersectionObserver | null = null;

function getViewportObserver(): IntersectionObserver | null {
  if (typeof IntersectionObserver === "undefined") return null;
  if (!sharedViewportObserver) {
    sharedViewportObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const onVisible = viewportCallbacks.get(entry.target);
          if (onVisible) {
            viewportCallbacks.delete(entry.target);
            sharedViewportObserver?.unobserve(entry.target);
            onVisible();
          }
        }
      },
      { rootMargin: "200px 0px" }
    );
  }
  return sharedViewportObserver;
}

/**
 * 画面内（±200px）に入ったタイミングで一度だけ true になる。
 * External sources が 80 件あるときに画面外のカードまで一斉に /api/ogp を
 * 叩いてブラウザの 6 並列接続枠を枯渇させないため、共有 Observer で遅延起動する。
 */
function useInViewport<T extends Element>() {
  const ref = useRef<T | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (visible) return;
    const node = ref.current;
    if (!node) return;
    const observer = getViewportObserver();
    if (!observer) {
      setVisible(true);
      return;
    }
    viewportCallbacks.set(node, () => setVisible(true));
    observer.observe(node);
    return () => {
      viewportCallbacks.delete(node);
      observer.unobserve(node);
    };
  }, [visible]);

  return [ref, visible] as const;
}

function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  className = "",
}: {
  value: T;
  options: { value: T; label: string; icon?: ReactNode }[];
  onChange: (value: T) => void;
  ariaLabel: string;
  className?: string;
}) {
  return (
    <div
      className={`flex rounded-[var(--radius-md)] border border-[var(--color-rule)] bg-[var(--color-paper-2)] p-1 ${className}`}
      role="group"
      aria-label={ariaLabel}
    >
      {options.map((opt) => {
        const active = value === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(opt.value)}
            className={
              active
                ? "inline-flex min-h-9 items-center gap-1.5 rounded-[var(--radius-sm)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-semibold text-[var(--color-ink)] shadow-[0_1px_2px_oklch(20%_0.02_260/0.12)] transition-[transform,background,color,box-shadow] duration-100 ease-out active:scale-[0.96]"
                : "inline-flex min-h-9 items-center gap-1.5 rounded-[var(--radius-sm)] px-2.5 py-1.5 text-xs font-medium text-[var(--color-ink-2)] transition-[transform,background,color] duration-100 ease-out hover:bg-[var(--surface)] hover:text-[var(--color-ink)] active:scale-[0.96]"
            }
          >
            {opt.icon}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

const gridIcon = (
  <svg
    width="14"
    height="14"
    viewBox="0 0 14 14"
    fill="none"
    aria-hidden="true"
  >
    <rect
      x="1"
      y="1"
      width="4.5"
      height="4.5"
      rx="1"
      stroke="currentColor"
      strokeWidth="1.2"
    />
    <rect
      x="8.5"
      y="1"
      width="4.5"
      height="4.5"
      rx="1"
      stroke="currentColor"
      strokeWidth="1.2"
    />
    <rect
      x="1"
      y="8.5"
      width="4.5"
      height="4.5"
      rx="1"
      stroke="currentColor"
      strokeWidth="1.2"
    />
    <rect
      x="8.5"
      y="8.5"
      width="4.5"
      height="4.5"
      rx="1"
      stroke="currentColor"
      strokeWidth="1.2"
    />
  </svg>
);

const listIcon = (
  <svg
    width="14"
    height="14"
    viewBox="0 0 14 14"
    fill="none"
    aria-hidden="true"
  >
    <rect
      x="1"
      y="2"
      width="12"
      height="2.5"
      rx="1"
      stroke="currentColor"
      strokeWidth="1.2"
    />
    <rect
      x="1"
      y="6.75"
      width="12"
      height="2.5"
      rx="1"
      stroke="currentColor"
      strokeWidth="1.2"
    />
    <rect
      x="1"
      y="11.5"
      width="12"
      height="2.5"
      rx="1"
      stroke="currentColor"
      strokeWidth="1.2"
    />
  </svg>
);

const viewModeOptions = (t: ReturnType<typeof useT>) => [
  { value: "grid" as const, label: t("view.grid"), icon: gridIcon },
  { value: "list" as const, label: t("view.list"), icon: listIcon },
];

function SourceThumbnail({
  source,
  enabled = true,
}: {
  source: string;
  enabled?: boolean;
}) {
  const q = useOgp(source, enabled);
  return (
    <div className="nordic-source-thumb">
      {q.data?.image ? (
        <img
          src={q.data.image}
          alt=""
          width={640}
          height={360}
          loading="lazy"
          decoding="async"
          onError={(e) => {
            e.currentTarget.style.display = "none";
          }}
        />
      ) : null}
    </div>
  );
}

/**
 * source カードの Pin 切り替え。カードは全体が Link なので、中に入れず兄弟として重ねる
 * （a の中に button を置くと入れ子の対話要素になる）。
 */
function PinToggle({ source }: { source: string }) {
  const t = useT();
  const { settings, update } = useUiSettings();
  const pinned = settings.pinnedSources.includes(source);
  const label = t(pinned ? "sources.unpin" : "sources.pin", { source });
  return (
    <button
      type="button"
      aria-pressed={pinned}
      aria-label={label}
      title={label}
      onClick={() =>
        update({
          pinnedSources: pinned
            ? settings.pinnedSources.filter((name) => name !== source)
            : [...settings.pinnedSources, source],
        })
      }
      className={`source-pin-toggle absolute top-2 right-2 z-10 inline-flex size-8 items-center justify-center rounded-[var(--radius-sm)] border border-[var(--color-rule)] bg-[var(--surface)] transition-[transform,color,background] duration-100 ease-out hover:bg-[var(--color-paper-2)] active:scale-[0.96] ${
        pinned
          ? "text-[var(--color-ink)]"
          : "text-[var(--color-ink-2)] hover:text-[var(--color-ink)]"
      }`}
    >
      <svg
        width="14"
        height="14"
        viewBox="0 0 14 14"
        fill={pinned ? "currentColor" : "none"}
        aria-hidden="true"
      >
        <path
          d="M5 1.5h4l-.5 4 2 2v1h-7v-1l2-2-.5-4ZM7 8.5v4"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  );
}

function OgpBanner({ source }: { source: string }) {
  const t = useT();
  const q = useOgp(source);
  if (!q.data || (!q.data.image && !q.data.description)) return null;
  const href = githubRepoUrl(q.data.source);
  const card = (
    <>
      {q.data.image ? (
        <img
          src={q.data.image}
          alt=""
          loading="lazy"
          className="h-20 w-36 flex-none rounded-[calc(var(--radius-sm)-2px)] border border-[var(--color-rule)] object-cover outline-1 outline-[oklch(0_0_0/0.1)]"
          onError={(e) => {
            e.currentTarget.style.display = "none";
          }}
        />
      ) : null}
      <div className="min-w-0">
        <p className="m-0 mb-1 text-sm font-semibold text-[var(--color-ink)]">
          {q.data.title || source}
        </p>
        {q.data.description ? (
          <p className="m-0 text-xs text-[var(--color-ink-2)]">
            {q.data.description}
          </p>
        ) : null}
      </div>
    </>
  );
  const className =
    "relative mb-3 flex gap-3 rounded-[var(--radius-lg)] border border-[var(--color-rule)] bg-[var(--surface)] p-3";
  if (!href) return <div className={className}>{card}</div>;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={`${className} text-inherit no-underline transition-[background,border-color] duration-100 ease-out hover:border-[var(--color-rule-strong)] hover:bg-[var(--color-paper-2)]`}
    >
      {card}
      <span className="sr-only">{t("detail.openGithub")}</span>
    </a>
  );
}

function applyErrorBody<T>(err: unknown, set: (body: T) => void) {
  if (err instanceof ApiError && err.body && typeof err.body === "object") {
    const body = err.body as T & { page?: unknown; decks?: unknown };
    // FastAPI 既定の {detail} など不完全なエラー体でキャッシュを壊さない
    if (body.page == null && !Array.isArray(body.decks)) return;
    set(err.body as T);
  }
}

function CustomUpdatesPanel({
  items,
  busy,
  onUpdateOne,
  onUpdateAll,
}: {
  items: CustomUpdatable[];
  busy?: boolean;
  onUpdateOne: (name: string) => void;
  onUpdateAll: () => void;
}) {
  const t = useT();
  if (!items.length) {
    return (
      <div
        role="status"
        className="mb-4 flex items-center gap-2.5 rounded-[var(--radius-lg)] border border-[var(--color-rule)] bg-[var(--surface)] px-3 py-2.5 text-sm"
      >
        <span
          aria-hidden
          className="grid size-6 shrink-0 place-items-center rounded-full bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]"
        >
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
            <path
              d="M2.5 6.2 5 8.5l4.5-5"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
        <span className="min-w-0">
          <b className="font-semibold">{t("custom.upToDate")}</b>
          <span className="block text-xs text-[var(--color-ink-2)]">
            {t("custom.upToDateBody")}
          </span>
        </span>
      </div>
    );
  }
  return (
    <div className="mb-4 rounded-[var(--radius-lg)] border border-[var(--color-rule)] bg-[var(--surface)] p-3 shadow-[var(--shadow-lift)]">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="m-0 text-sm font-semibold [font-variant-numeric:tabular-nums]">
          {t("custom.newerSource", { count: items.length })}
        </h2>
        <Button variant="primary" disabled={busy} onClick={onUpdateAll}>
          <span className="[font-variant-numeric:tabular-nums]">
            {pendingLabel(
              !!busy,
              t("custom.updateAll", { count: items.length }),
              t("common.updating")
            )}
          </span>
        </Button>
      </div>
      <div className="grid gap-3">
        {items.map((item) => (
          <details
            key={item.name}
            className="rounded-[var(--radius-md)] border border-[var(--color-rule)] bg-[var(--color-paper-2)] p-3"
          >
            <summary className="min-h-10 cursor-pointer list-none">
              <div className="flex flex-wrap items-center gap-2">
                <code className="font-[family-name:var(--font-mono)] text-sm font-medium">
                  {item.name}
                </code>
                <span className="rounded px-1.5 py-0.5 text-[11px] bg-[var(--color-warn-soft)] text-[var(--color-warn-text)]">
                  {t("custom.newerSourceBadge")}
                </span>
                <span className="font-[family-name:var(--font-mono)] text-xs text-[var(--color-ink-2)]">
                  {item.state} · {item.repoPath}
                </span>
              </div>
            </summary>
            <div className="mt-3 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <Button disabled={busy} onClick={() => onUpdateOne(item.name)}>
                  {pendingLabel(
                    !!busy,
                    t("custom.updateOne"),
                    t("common.updating")
                  )}
                </Button>
              </div>
              {item.skillDiff ? (
                <pre className="max-h-72 overflow-auto rounded-[var(--radius-sm)] border border-[var(--color-rule)] bg-[var(--surface)] p-2 text-xs leading-relaxed">
                  {item.skillDiff}
                </pre>
              ) : (
                <p className="m-0 text-xs text-[var(--color-ink-2)]">
                  {t("custom.diffNote")}
                </p>
              )}
              {item.otherChangedFiles.length ? (
                <p className="m-0 font-[family-name:var(--font-mono)] text-xs text-[var(--color-ink-2)]">
                  other: {item.otherChangedFiles.join(", ")}
                </p>
              ) : null}
            </div>
          </details>
        ))}
      </div>
    </div>
  );
}

function PresetPreviewPanel({ preview }: { preview: PresetPreview }) {
  const t = useT();
  const delta = preview.preview || {
    active: [],
    archive: [],
    off: [],
    install: [],
    unresolved: [],
  };
  const rows = [
    { label: t("preset.becomeActive"), items: delta.active || [] },
    { label: t("preset.becomeArchive"), items: delta.archive || [] },
    { label: t("preset.becomeOff"), items: delta.off || [] },
    { label: t("preset.willInstall"), items: delta.install || [] },
    {
      label:
        preview.name === "_last"
          ? t("preset.restoreSkip")
          : t("preset.unresolved"),
      items: delta.unresolved || [],
    },
  ].filter((row) => row.items.length > 0);

  if (!rows.length) {
    return (
      <p className="m-0 mt-1.5 text-sm text-[var(--color-ink-2)]">
        {t("preset.noChanges")}
      </p>
    );
  }

  return (
    <ul className="m-0 mt-3.5 max-h-[50vh] list-none divide-y divide-[var(--color-rule)] overflow-auto rounded-[var(--radius-md)] border border-[var(--color-rule)] bg-[var(--color-paper-2)] px-3 py-0">
      {rows.map((row) => (
        <li key={row.label} className="py-2">
          <p className="m-0 flex items-baseline justify-between gap-3 font-[family-name:var(--font-mono)] text-[10px] font-medium tracking-[0.09em] text-[var(--color-ink-2)] uppercase">
            {row.label}
            <b className="text-xs font-semibold text-[var(--color-ink)] [font-variant-numeric:tabular-nums]">
              {row.items.length}
            </b>
          </p>
          <p className="m-0 mt-1 font-[family-name:var(--font-mono)] text-xs break-words text-[var(--color-ink)]">
            {row.items.join(", ")}
          </p>
        </li>
      ))}
    </ul>
  );
}

function PresetsPanel({
  presets,
  hasPrevious,
  busy,
  preview,
  onApplyRequest,
  onRestoreRequest,
  onOverwriteSave,
  onSaveAsNew,
  onDelete,
}: {
  presets: PresetSummary[];
  hasPrevious: boolean;
  busy?: boolean;
  preview: PresetPreview | null;
  onApplyRequest: (name: string) => void;
  onRestoreRequest: () => void;
  onOverwriteSave: (name: string) => void;
  onSaveAsNew: (name: string) => void;
  onDelete: (name: string) => void;
}) {
  const t = useT();
  const [selected, setSelected] = useState(() => presets[0]?.name || "");
  const [savingAsNew, setSavingAsNew] = useState(false);

  useEffect(() => {
    if (presets.length && !presets.some((preset) => preset.name === selected)) {
      setSelected(presets[0]?.name || "");
    }
  }, [presets, selected]);

  const saveAsNew = (name: string) => {
    onSaveAsNew(name);
    setSelected(name);
    setSavingAsNew(false);
  };

  // 実行中またはプレビュー確認中は、パネルの操作をすべて止める
  const locked = busy || !!preview;
  const canUseSelected = Boolean(selected) && !locked;

  return (
    <div className="mb-4 rounded-[var(--radius-lg)] border border-[var(--color-rule)] bg-[var(--surface)] p-3 shadow-[var(--shadow-lift)]">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="m-0 text-sm font-semibold">{t("preset.title")}</h2>
        <PresetSelect
          presets={presets}
          value={selected}
          onChange={setSelected}
          disabled={locked}
        />
        <Button
          variant="primary"
          disabled={!canUseSelected}
          onClick={() => onApplyRequest(selected)}
        >
          {pendingLabel(!!busy, t("common.apply"), t("common.processing"))}
        </Button>
        <SaveMenu
          disabled={locked}
          canOverwrite={canUseSelected}
          onOverwrite={() => onOverwriteSave(selected)}
          onSaveAs={() => setSavingAsNew(true)}
        />
        {hasPrevious ? (
          <Button disabled={locked} onClick={onRestoreRequest}>
            {pendingLabel(
              !!busy,
              t("preset.restoreLast"),
              t("common.processing")
            )}
          </Button>
        ) : null}
        <DeletePresetButton
          name={selected}
          busy={busy}
          disabled={!canUseSelected}
          onDelete={onDelete}
        />
      </div>
      <SavePresetModal
        open={savingAsNew}
        busy={busy}
        disabled={!!preview}
        onSave={saveAsNew}
        onClose={() => setSavingAsNew(false)}
      />
    </div>
  );
}
function DeletePresetButton({
  name,
  busy,
  disabled,
  onDelete,
}: {
  name: string;
  busy?: boolean;
  disabled: boolean;
  onDelete: (name: string) => void;
}) {
  const t = useT();
  const confirm = useConfirm();
  const requestDelete = async () => {
    const ok = await confirm({
      title: t("preset.deleteConfirm", { name }),
      body: t("preset.deleteBody"),
      confirmLabel: t("preset.deleteAction"),
      cancelLabel: t("preset.keep"),
      tone: "danger",
    });
    if (ok) onDelete(name);
  };
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={requestDelete}
      className="ml-auto min-h-10 cursor-pointer rounded-[var(--radius-sm)] px-2 py-1.5 text-sm text-[var(--color-ink-2)] transition-[transform,color,background] duration-100 ease-out hover:bg-[var(--color-paper-2)] hover:text-[var(--color-ink)] active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-40"
    >
      {pendingLabel(!!busy, t("common.delete"), t("common.processing"))}
    </button>
  );
}

function PresetSelect({
  presets,
  value,
  onChange,
  disabled,
}: {
  presets: PresetSummary[];
  value: string;
  onChange: (name: string) => void;
  disabled: boolean;
}) {
  const t = useT();
  return (
    <select
      aria-label={t("preset.selectAria")}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled || !presets.length}
      className="min-h-10 min-w-[180px] rounded-[var(--radius-sm)] border border-[var(--color-rule)] bg-[var(--color-paper-2)] px-2.5 py-1.5 text-sm text-[var(--color-ink)] disabled:cursor-not-allowed disabled:opacity-60"
    >
      {presets.length ? (
        presets.map((preset) => (
          <option key={preset.name} value={preset.name}>
            {preset.name} ({preset.skillCount})
          </option>
        ))
      ) : (
        <option value="">{t("preset.none")}</option>
      )}
    </select>
  );
}

const menuItemClass =
  "block min-h-10 w-full cursor-pointer rounded-[var(--radius-sm)] px-2.5 py-1.5 text-left text-sm transition-[transform,background,color] duration-100 ease-out hover:bg-[var(--color-paper-2)] active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-45";

/** 保存 ▾ メニュー (上書き / 名前を付けて保存)。外側クリックと Esc で閉じる */
function SaveMenu({
  disabled,
  canOverwrite,
  onOverwrite,
  onSaveAs,
}: {
  disabled: boolean;
  canOverwrite: boolean;
  onOverwrite: () => void;
  onSaveAs: () => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const choose = (action: () => void) => () => {
    setOpen(false);
    action();
  };

  return (
    <div className="relative" ref={ref}>
      <Button
        disabled={disabled}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((prev) => !prev)}
      >
        {t("common.save")}
        <span
          className="ml-1 text-[10px] leading-none text-[var(--color-ink-2)]"
          aria-hidden
        >
          ▾
        </span>
      </Button>
      {open ? (
        <div
          role="menu"
          className="absolute top-[calc(100%+4px)] left-0 z-30 min-w-[11rem] rounded-[var(--radius-md)] border border-[var(--color-rule)] bg-[var(--surface)] p-1 shadow-[var(--shadow-lift)]"
        >
          <button
            type="button"
            role="menuitem"
            className={menuItemClass}
            disabled={!canOverwrite}
            onClick={choose(onOverwrite)}
          >
            {t("preset.overwrite")}
          </button>
          <button
            type="button"
            role="menuitem"
            className={menuItemClass}
            disabled={disabled}
            onClick={choose(onSaveAs)}
          >
            {t("preset.saveAs")}
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** 現在のスキル構成を新しい名前のプリセットとして保存するダイアログ */
function SavePresetModal({
  open,
  busy,
  disabled,
  onSave,
  onClose,
}: {
  open: boolean;
  busy?: boolean;
  disabled: boolean;
  onSave: (name: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [name, setName] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
  }, [open]);

  const close = () => {
    setName("");
    onClose();
  };

  const save = () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    setName("");
    onSave(trimmed);
  };

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!busy) close();
      }}
      labelledBy="save-preset-title"
    >
      <DialogFrame
        titleId="save-preset-title"
        title={t("preset.saveAsTitle")}
        footer={
          <>
            <Button disabled={busy} onClick={close}>
              {t("common.cancel")}
            </Button>
            <Button
              variant="primary"
              disabled={busy || !name.trim() || disabled}
              onClick={save}
            >
              {pendingLabel(!!busy, t("common.save"), t("common.processing"))}
            </Button>
          </>
        }
      >
        <p className="m-0 mt-1.5 text-sm text-[var(--color-ink-2)] [text-wrap:pretty]">
          {t("preset.saveAsBody")}
        </p>
        <label
          htmlFor="new-preset-name"
          className="mt-3.5 mb-1.5 block font-[family-name:var(--font-mono)] text-[10px] font-medium tracking-[0.09em] text-[var(--color-ink-2)] uppercase"
        >
          {t("preset.newName")}
        </label>
        <input
          id="new-preset-name"
          ref={inputRef}
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") save();
          }}
          disabled={busy || disabled}
          autoComplete="off"
          spellCheck={false}
          placeholder={t("preset.newPlaceholder")}
          className="min-h-10 w-full rounded-[var(--radius-sm)] border border-[var(--color-rule)] bg-[var(--color-paper-2)] px-3 py-2 font-[family-name:var(--font-mono)] text-sm outline-none transition-[border-color,box-shadow] duration-100 focus:border-[var(--color-focus)] focus:shadow-[0_0_0_3px_var(--color-accent-soft)] disabled:cursor-not-allowed disabled:opacity-60"
        />
      </DialogFrame>
    </Modal>
  );
}

/** プリセット適用 / 直前に戻す の差分プレビューと実行確認 */
function DialogAlert({ text }: { text: string }) {
  return (
    <p
      role="alert"
      className="m-0 mt-2.5 rounded-[var(--radius-sm)] bg-[var(--color-warn-soft)] px-3 py-2 text-sm text-[var(--color-warn-text)] [text-wrap:pretty]"
    >
      {text}
    </p>
  );
}

function PresetPreviewModal({
  preview,
  busy,
  failures,
  onApplyConfirm,
  onRestoreConfirm,
  onCancel,
}: {
  preview: PresetPreview | null;
  busy?: boolean;
  failures: unknown[];
  onApplyConfirm: () => void;
  onRestoreConfirm: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  const error = failures.map((failure) => errMessage(t, failure)).find(Boolean);
  return (
    <Modal
      open={!!preview}
      onClose={() => {
        if (!busy) onCancel();
      }}
      labelledBy="preset-preview-title"
    >
      {preview ? (
        <PresetPreviewDialog
          preview={preview}
          busy={busy}
          error={error}
          onConfirm={
            preview.name === "_last" ? onRestoreConfirm : onApplyConfirm
          }
          onCancel={onCancel}
        />
      ) : null}
    </Modal>
  );
}

function PresetPreviewDialog({
  preview,
  busy,
  error,
  onConfirm,
  onCancel,
}: {
  preview: PresetPreview;
  busy?: boolean;
  error?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  return (
    <DialogFrame
      titleId="preset-preview-title"
      title={
        preview.name === "_last"
          ? t("preset.applyLast")
          : t("preset.applyNamed", { name: preview.name })
      }
      footer={
        <>
          <Button disabled={busy} onClick={onCancel}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="primary"
            disabled={busy || preview.blocked}
            onClick={onConfirm}
          >
            {pendingLabel(!!busy, t("common.run"), t("common.processing"))}
          </Button>
        </>
      }
    >
      <PresetPreviewPanel preview={preview} />
      {error ? <DialogAlert text={error} /> : null}
    </DialogFrame>
  );
}

/** "Add skills" — owner/repo を受けて候補取得へ進むモーダル (max-sm はボトムシート) */
function AddSkillsDialog({
  open,
  busy,
  error,
  onClose,
  onFetch,
}: {
  open: boolean;
  busy?: boolean;
  error?: string;
  onClose: () => void;
  onFetch: (source: string) => void;
}) {
  const t = useT();
  const [source, setSource] = useState("");
  const close = () => {
    if (busy) return;
    setSource("");
    onClose();
  };
  return (
    <Modal open={open} onClose={close} labelledBy="add-skills-title">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (source.trim() && !busy) onFetch(source.trim());
        }}
      >
        <DialogFrame
          titleId="add-skills-title"
          title={t("global.addSkills")}
          footer={
            <>
              <Button disabled={busy} onClick={close}>
                {t("common.cancel")}
              </Button>
              <Button
                type="submit"
                variant="primary"
                disabled={busy || !source.trim()}
              >
                {pendingLabel(!!busy, t("import.fetch"), t("import.fetching"))}
              </Button>
            </>
          }
        >
          <p className="m-0 mt-1.5 text-sm text-[var(--color-ink-2)] [text-wrap:pretty]">
            {t("addSkills.body")}
          </p>
          {open ? <DiscoverSearch busy={!!busy} onPick={onFetch} /> : null}
          <label
            htmlFor="add-skills-source"
            className="mt-3.5 mb-1.5 block font-[family-name:var(--font-mono)] text-[10px] font-medium tracking-[0.09em] text-[var(--color-ink-2)] uppercase"
          >
            {t("addSkills.orRepo")}
          </label>
          <input
            id="add-skills-source"
            type="text"
            value={source}
            onChange={(e) => setSource(e.target.value)}
            placeholder={t("import.placeholder")}
            disabled={busy}
            autoComplete="off"
            spellCheck={false}
            className="min-h-10 w-full rounded-[var(--radius-sm)] border border-[var(--color-rule)] bg-[var(--color-paper-2)] px-3 py-2 font-[family-name:var(--font-mono)] text-sm outline-none transition-[border-color,box-shadow] duration-100 focus:border-[var(--color-focus)] focus:shadow-[0_0_0_3px_var(--color-accent-soft)] disabled:cursor-not-allowed disabled:opacity-60"
          />
          {error ? (
            <DialogAlert text={error} />
          ) : (
            <p className="m-0 mt-2 text-xs text-[var(--color-ink-2)]">
              {t("addSkills.hint")}
            </p>
          )}
        </DialogFrame>
      </form>
    </Modal>
  );
}

export function GlobalPage({ catalog }: { catalog: boolean }) {
  const t = useT();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [addOpen, setAddOpen] = useState(false);
  const q = useQuery({
    queryKey: ["global", catalog],
    queryFn: () => api.global(catalog),
  });
  const [presetPreview, setPresetPreview] = useState<PresetPreview | null>(
    null
  );
  const pendingPresetName = useRef("");
  const [toast, setToast] = useState<{
    id: number;
    text: ApiMessage;
    undo: boolean;
  } | null>(null);
  const dismissToast = useCallback(() => setToast(null), []);

  const onGlobalError = (err: unknown) =>
    applyErrorBody(err, (body) => qc.setQueryData(["global", false], body));

  /** 成功結果の message はインラインではなくトーストへ回す */
  const settle = (data: GlobalPayload, undo = false) => {
    void qc.invalidateQueries({ queryKey: ["workbench"] });
    qc.setQueryData(["global", false], { ...data, message: undefined });
    if (data.message) {
      setToast({
        id: Date.now(),
        text: data.message,
        undo: undo && !!data.hasPreviousPreset,
      });
    }
  };

  const apply = useMutation({
    mutationFn: (states: Record<string, Tristate>) => api.apply(states),
    onSuccess: (data) => settle(data, true),
    onError: (err) =>
      applyErrorBody(err, (body) => qc.setQueryData(["global", catalog], body)),
  });

  const bulkOff = useMutation({
    mutationFn: () => api.bulkOff(),
    onSuccess: (data) => settle(data, true),
    onError: onGlobalError,
  });

  const restoreAll = useMutation({
    mutationFn: () => api.restoreAll(true),
    onSuccess: (data) => settle(data),
    onError: onGlobalError,
  });

  // 確認ダイアログを待つ間は pending にしない (onSuccess で await しない)
  const restoreAllPreview = useMutation({
    mutationFn: () => api.restoreAll(false),
    onSuccess: (preview) => {
      void confirm({
        title: t("global.restoreAllConfirm"),
        body: renderApiMessage(t, preview.message) || undefined,
        confirmLabel: t("global.restoreAll"),
      }).then((ok) => {
        if (ok) restoreAll.mutate();
      });
    },
    onError: onGlobalError,
  });
  const restoreAllBusy = restoreAllPreview.isPending || restoreAll.isPending;

  const checkCustom = useMutation({
    mutationFn: () => api.checkCustomUpdates(),
    onSuccess: (data) => qc.setQueryData(["global", false], data),
    onError: onGlobalError,
  });

  const updateCustomOne = useMutation({
    mutationFn: (skill: string) => api.updateCustomSkill(skill),
    onSuccess: (data) => qc.setQueryData(["global", false], data),
    onError: onGlobalError,
  });

  const updateCustomAll = useMutation({
    mutationFn: () => api.updateAllCustomSkills(),
    onSuccess: (data) => qc.setQueryData(["global", false], data),
    onError: onGlobalError,
  });

  const externalPreview = useExternalPreview();

  const presetApplyPreview = useMutation({
    mutationFn: (name: string) => api.applyPreset(name, false),
    onSuccess: (data) => {
      if (data.presetPreview) {
        setPresetPreview(data.presetPreview);
        pendingPresetName.current = data.presetPreview.name;
      }
    },
    onError: (err) =>
      applyErrorBody(err, (body) => {
        qc.setQueryData(["global", false], body);
        if (body && typeof body === "object" && "presetPreview" in body) {
          setPresetPreview(
            (body as { presetPreview?: PresetPreview }).presetPreview || null
          );
        }
      }),
  });

  const presetApplyConfirm = useMutation({
    mutationFn: (name: string) => api.applyPreset(name, true),
    onSuccess: (data) => {
      setPresetPreview(null);
      pendingPresetName.current = "";
      settle(data, true);
    },
    onError: onGlobalError,
  });

  const presetRestorePreview = useMutation({
    mutationFn: () => api.restorePreset(false),
    onSuccess: (data) => {
      if (data.presetPreview) {
        setPresetPreview({ ...data.presetPreview, name: "_last" });
      }
    },
    onError: (err) =>
      applyErrorBody(err, (body) => {
        qc.setQueryData(["global", false], body);
        if (body && typeof body === "object" && "presetPreview" in body) {
          setPresetPreview({
            ...(body as { presetPreview: PresetPreview }).presetPreview,
            name: "_last",
          });
        }
      }),
  });

  const presetRestoreConfirm = useMutation({
    mutationFn: () => api.restorePreset(true),
    onSuccess: (data) => {
      setPresetPreview(null);
      settle(data);
    },
    onError: onGlobalError,
  });

  const presetSave = useMutation({
    mutationFn: ({ name, overwrite }: { name: string; overwrite: boolean }) =>
      api.savePreset(name, overwrite),
    onSuccess: (data) => settle(data),
    onError: onGlobalError,
  });

  const presetDelete = useMutation({
    mutationFn: (name: string) => api.deletePreset(name),
    onSuccess: (data) => settle(data),
    onError: onGlobalError,
  });

  if (q.isPending) return <PageLoading variant="list" />;
  if (q.isError) {
    return (
      <PageError current="global" message={errMessage(t, q.error) ?? ""} />
    );
  }
  const data = q.data;
  const customCheckBusy = checkCustom.isPending;
  const customUpdateBusy =
    updateCustomOne.isPending || updateCustomAll.isPending;
  const customBusy = customCheckBusy || customUpdateBusy;
  const presetBusy =
    presetApplyPreview.isPending ||
    presetApplyConfirm.isPending ||
    presetRestorePreview.isPending ||
    presetRestoreConfirm.isPending ||
    presetSave.isPending ||
    presetDelete.isPending;
  const listBusy =
    apply.isPending || bulkOff.isPending || restoreAllBusy || presetBusy;

  return (
    <WorkbenchShell
      title={t(catalog ? "global.catalogTitle" : "global.title")}
      screen={catalog ? undefined : "global"}
      drawerPlacement="footer"
      overline={
        catalog ? t("global.catalogOverline") : t("global.projectionOverline")
      }
      sub={
        catalog
          ? t("global.catalogSub")
          : data.counts
            ? t("global.counts", data.counts)
            : undefined
      }
      counts={data.counts}
      current="global"
      decks={data.decks || []}
      searchable
      actions={
        !catalog ? (
          <>
            <details className="relative">
              <summary className="nordic-link cursor-pointer">
                {t("nav.settings")}
              </summary>
              <div className="absolute right-0 top-full z-30 mt-2 grid min-w-48 gap-2 rounded-md border border-[var(--border)] bg-white p-2 shadow-lg">
                <Button
                  disabled={customBusy || listBusy}
                  onClick={() => checkCustom.mutate()}
                >
                  {t("global.checkUpdates")}
                </Button>
                <Button
                  disabled={customBusy || listBusy}
                  onClick={() => restoreAllPreview.mutate()}
                >
                  {t("global.restoreAll")}
                </Button>
              </div>
            </details>
            <Button
              className="catalog-add"
              aria-label={t("global.addSkills")}
              onClick={() => {
                externalPreview.reset();
                setAddOpen(true);
              }}
            >
              <span aria-hidden>＋</span>
              {t("global.addSkills")}
            </Button>
          </>
        ) : undefined
      }
      drawer={
        !catalog ? (
          <>
            {data.customUpdatesChecked ? (
              <CustomUpdatesPanel
                items={data.customUpdatable || []}
                busy={customBusy}
                onUpdateOne={(name) => updateCustomOne.mutate(name)}
                onUpdateAll={() => updateCustomAll.mutate()}
              />
            ) : null}
            <PresetsPanel
              presets={data.presets || []}
              hasPrevious={!!data.hasPreviousPreset}
              busy={listBusy}
              preview={presetPreview}
              onApplyRequest={(name) => presetApplyPreview.mutate(name)}
              onRestoreRequest={() => presetRestorePreview.mutate()}
              onOverwriteSave={(name) =>
                presetSave.mutate({ name, overwrite: true })
              }
              onSaveAsNew={(name) =>
                presetSave.mutate({ name, overwrite: false })
              }
              onDelete={(name) => presetDelete.mutate(name)}
            />
          </>
        ) : undefined
      }
    >
      <Message
        text={
          renderApiMessage(t, data.message) ||
          errMessage(t, apply.error) ||
          errMessage(t, bulkOff.error) ||
          errMessage(t, restoreAllPreview.error) ||
          errMessage(t, restoreAll.error) ||
          (catalog ? errMessage(t, externalPreview.error) : "") ||
          errMessage(t, checkCustom.error) ||
          errMessage(t, updateCustomOne.error) ||
          errMessage(t, updateCustomAll.error) ||
          errMessage(t, presetApplyPreview.error) ||
          errMessage(t, presetApplyConfirm.error) ||
          errMessage(t, presetRestorePreview.error) ||
          errMessage(t, presetRestoreConfirm.error) ||
          errMessage(t, presetSave.error) ||
          errMessage(t, presetDelete.error)
        }
      />
      <ActionStatus
        text={
          customCheckBusy
            ? t("status.checkSource")
            : customUpdateBusy
              ? t("status.updatingSkills")
              : bulkOff.isPending
                ? t("status.bulkOff")
                : restoreAllBusy
                  ? t("status.restoreAll")
                  : apply.isPending
                    ? t("status.applying")
                    : externalPreview.isPending
                      ? t("status.fetchCandidates")
                      : presetBusy
                        ? t("status.preset")
                        : undefined
        }
      />
      {catalog ? (
        <ExternalImportForm
          onPreview={(s) => externalPreview.mutate(s)}
          busy={externalPreview.isPending}
        />
      ) : (
        <NordicSkills
          rows={data.rows || []}
          archivedRows={data.archivedRows || []}
          busy={listBusy}
          hasManagedActive={!!data.hasManagedActive}
          onApply={(states) => apply.mutate(states)}
          onBulkOff={() => bulkOff.mutate()}
        />
      )}
      <AddSkillsDialog
        open={addOpen}
        busy={externalPreview.isPending}
        error={errMessage(t, externalPreview.error)}
        onClose={() => setAddOpen(false)}
        onFetch={(source) => externalPreview.mutate(source)}
      />
      <PresetPreviewModal
        preview={presetPreview}
        busy={listBusy}
        failures={[presetApplyConfirm.error, presetRestoreConfirm.error]}
        onApplyConfirm={() =>
          pendingPresetName.current &&
          presetApplyConfirm.mutate(pendingPresetName.current)
        }
        onRestoreConfirm={() => presetRestoreConfirm.mutate()}
        onCancel={() => {
          setPresetPreview(null);
          pendingPresetName.current = "";
          presetApplyConfirm.reset();
          presetRestoreConfirm.reset();
        }}
      />
      <Toast
        id={toast?.id}
        text={renderApiMessage(t, toast?.text)}
        action={
          toast?.undo
            ? {
                label: t("preset.restoreLast"),
                onClick: () => presetRestorePreview.mutate(),
              }
            : undefined
        }
        onDismiss={dismissToast}
      />
    </WorkbenchShell>
  );
}

export function ExternalPreviewPage({
  source,
  deck,
}: {
  source: string;
  deck: string;
}) {
  const t = useT();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const cached = qc.getQueryData(["external-preview", deck, source]);

  const q = useQuery({
    queryKey: ["external-preview", deck, source],
    queryFn: () => api.previewExternal(source, deck),
    enabled: !!source,
    initialData: cached as
      | Awaited<ReturnType<typeof api.previewExternal>>
      | undefined,
  });

  const install = useMutation({
    mutationFn: ({
      skills,
      replace,
    }: {
      skills: string[];
      replace?: string[];
    }) => api.installExternal(source, skills, deck, replace),
    onSuccess: (data) => {
      if (deck) {
        qc.setQueryData(["project-deck", deck, true], data);
        navigate({
          to: "/project-decks/$deckName",
          params: { deckName: deck },
          search: { catalog: true },
        });
      } else {
        qc.setQueryData(["global", true], data);
        navigate({ to: "/global", search: { catalog: true } });
      }
    },
  });

  const addDeck = useMutation({
    mutationFn: (skills: string[]) => api.addToDeck(source, skills, deck),
    onSuccess: (data) => {
      qc.setQueryData(["project-deck", deck, true], data);
      navigate({
        to: "/project-decks/$deckName",
        params: { deckName: deck },
        search: { catalog: true },
      });
    },
  });

  if (!source)
    return (
      <WorkbenchShell title={t("preview.title")} current="global">
        <p className="m-0">{t("preview.noSource")}</p>
      </WorkbenchShell>
    );
  if (q.isPending) return <PageLoading variant="list" />;
  if (q.isError) {
    return (
      <PageError
        current={deck ? `project:${deck}` : "global"}
        message={errMessage(t, q.error) ?? ""}
      />
    );
  }
  const data = q.data;
  const previewBusy = install.isPending || addDeck.isPending;

  return (
    <WorkbenchShell
      title={t("preview.sourceTitle", { source: data.source })}
      overline={t("preview.overline")}
      current={deck ? `project:${deck}` : "global"}
      screen="sources"
      decks={data.decks}
      searchable
    >
      <Message
        text={renderApiMessage(t, data.message) || errMessage(t, addDeck.error)}
      />
      <InstallFailure
        error={install.error}
        source={source}
        skills={install.variables?.skills ?? []}
      />
      <ActionStatus
        text={previewBusy ? t("status.addingSelected") : undefined}
      />
      <div className="mb-3 flex flex-wrap gap-2">
        {deck ? (
          <Link
            to="/project-decks/$deckName"
            params={{ deckName: deck }}
            search={{ catalog: true }}
            className="inline-flex min-h-10 items-center rounded-[var(--radius-sm)] border border-[var(--color-rule)] bg-[var(--surface)] px-2.5 py-1.5 text-sm transition-[background,border-color] duration-100 ease-out hover:border-[var(--color-rule-strong)] hover:bg-[var(--color-paper-2)]"
          >
            {t("preview.backToCatalog")}
          </Link>
        ) : (
          <Link
            to="/global"
            search={{ catalog: true }}
            className="inline-flex min-h-10 items-center rounded-[var(--radius-sm)] border border-[var(--color-rule)] bg-[var(--surface)] px-2.5 py-1.5 text-sm transition-[background,border-color] duration-100 ease-out hover:border-[var(--color-rule-strong)] hover:bg-[var(--color-paper-2)]"
          >
            {t("global.backToGlobal")}
          </Link>
        )}
      </div>
      <ReplacementPanel
        rows={data.replaceable}
        source={data.source}
        busy={previewBusy}
        onSubmit={(replace) => install.mutate({ skills: replace, replace })}
      />
      <SelectableSkills
        rows={data.rows}
        source={source}
        prompt={errMessage(t, install.error)}
        busy={install.isPending || addDeck.isPending}
        actions={
          deck
            ? [
                {
                  label: t("preview.addDeckOnly"),
                  onClick: (skills) => addDeck.mutate(skills),
                },
                {
                  label: t("preview.installAdd"),
                  primary: true,
                  onClick: (skills) => install.mutate({ skills }),
                },
              ]
            : [
                {
                  label: t("preview.installGlobal"),
                  primary: true,
                  onClick: (skills) => install.mutate({ skills }),
                },
              ]
        }
      />
    </WorkbenchShell>
  );
}

function SelectableSkills({
  rows,
  actions,
  busy,
  presetChecked = false,
  source,
  prompt,
}: {
  rows: SkillRow[];
  actions: {
    label: string;
    primary?: boolean;
    onClick: (skills: string[]) => void;
  }[];
  busy?: boolean;
  presetChecked?: boolean;
  source?: string;
  prompt?: string;
}) {
  const t = useT();
  const [selected, setSelected] = useState<string[]>([]);
  const [filter, setFilter] = useLoomFilter();

  useEffect(() => {
    setSelected(
      presetChecked ? rows.filter((r) => r.checked).map((r) => r.name) : []
    );
  }, [rows, presetChecked]);

  const { filtered, filteredNames, allFilteredSelected, someFilteredSelected } =
    filterSelection(rows, filter, (name) => selected.includes(name));

  return (
    <div>
      <div className="sticky top-[70px] z-20 mb-2 flex flex-wrap gap-2 rounded-[var(--radius-lg)] border border-[var(--color-chrome-border)] bg-[var(--color-chrome)] px-2 py-2 shadow-[var(--shadow-lift)] backdrop-blur-[20px] backdrop-saturate-150">
        <SearchField value={filter} onChange={setFilter} />
        <Button
          disabled={busy || filteredNames.length === 0 || allFilteredSelected}
          onClick={() =>
            setSelected((prev) =>
              Array.from(new Set([...prev, ...filteredNames]))
            )
          }
        >
          {t("common.selectAll")}
        </Button>
        <Button
          disabled={busy || !someFilteredSelected}
          onClick={() => {
            const remove = new Set(filteredNames);
            setSelected((prev) => prev.filter((name) => !remove.has(name)));
          }}
        >
          {t("common.clearAll")}
        </Button>
        {actions.map((action) => (
          <Button
            key={action.label}
            variant={action.primary ? "primary" : "secondary"}
            disabled={busy || selected.length === 0}
            onClick={() => action.onClick(selected)}
          >
            {pendingLabel(!!busy, action.label, t("common.processing"))}
          </Button>
        ))}
      </div>
      {filtered.length > 0 ? (
        <div className="divide-y divide-[var(--color-rule)] rounded-[var(--radius-lg)] border border-[var(--color-rule)] bg-[var(--surface)]">
          {filtered.map((row) => (
            <div
              key={row.name}
              className="refined-row flex gap-3 px-3 py-2.5"
              data-selected={selected.includes(row.name)}
            >
              <label className="flex min-h-10 min-w-10 cursor-pointer justify-center pt-1">
                <input
                  type="checkbox"
                  aria-label={row.name}
                  disabled={busy}
                  className="mt-1"
                  checked={selected.includes(row.name)}
                  onChange={(e) =>
                    setSelected((prev) =>
                      e.target.checked
                        ? [...prev, row.name]
                        : prev.filter((n) => n !== row.name)
                    )
                  }
                />
              </label>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <SkillLink name={row.name} source={source} prompt={prompt} />
                </div>
                <p className="m-0 mt-0.5 line-clamp-2 text-xs text-[var(--color-ink-2)] [text-wrap:pretty]">
                  {row.description}
                </p>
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

type ReplaceChoice = "keep" | "replace";

/** 置き換え行の片側（既存 / 取り込み側）。 */
function ReplaceSide({
  label,
  source,
  meta,
  description,
}: {
  label: string;
  source: string;
  meta?: string;
  description: string;
}) {
  return (
    <div className="min-w-0 rounded-[var(--radius-sm)] bg-[var(--color-paper-2)] px-2.5 py-2">
      <div className="font-[family-name:var(--font-mono)] text-[10px] font-medium tracking-[0.09em] text-[var(--color-ink-2)] uppercase">
        {label}
      </div>
      <div className="mt-0.5 break-all text-xs font-medium">{source}</div>
      {meta ? (
        <div className="text-xs text-[var(--color-ink-2)]">{meta}</div>
      ) : null}
      <p className="m-0 mt-1 line-clamp-2 text-xs text-[var(--color-ink-2)] [text-wrap:pretty]">
        {description}
      </p>
    </div>
  );
}

/**
 * 同名の既存 skill がある候補（ADR 0003）。選んだ行は「既存を残す / 置き換える」を
 * 選ぶまで取り込めない。どちらも既定にはしない（黙って既存を消さないため）。
 */
function ReplacementPanel({
  rows,
  source,
  busy,
  onSubmit,
}: {
  rows: ReplaceableSkill[];
  source: string;
  busy?: boolean;
  onSubmit: (replace: string[]) => void;
}) {
  const t = useT();
  const [choices, setChoices] = useState<Record<string, ReplaceChoice | null>>(
    {}
  );
  const selected = Object.keys(choices);
  const replace = selected.filter((name) => choices[name] === "replace");
  const unresolved = selected.some((name) => choices[name] === null);
  const toggle = (name: string, on: boolean) =>
    setChoices((prev) => {
      const next = { ...prev };
      if (on) next[name] = null;
      else delete next[name];
      return next;
    });

  if (rows.length === 0) return null;
  return (
    <section className="my-4 rounded-[var(--radius-lg)] border border-[var(--color-rule)] bg-[var(--surface)] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="m-0 text-sm font-semibold">
          {t("replace.title", { count: rows.length })}
        </h2>
        <Button
          variant="primary"
          disabled={busy || unresolved || replace.length === 0}
          onClick={() => onSubmit(replace)}
        >
          {pendingLabel(!!busy, t("replace.submit"), t("common.processing"))}
        </Button>
      </div>
      <p className="m-0 mt-1 text-xs text-[var(--color-ink-2)] [text-wrap:pretty]">
        {t("replace.body")}
      </p>
      <div className="mt-2 divide-y divide-[var(--color-rule)]">
        {rows.map((row) => {
          const choice = choices[row.name];
          const checked = choice !== undefined;
          return (
            <div key={row.name} className="py-2.5">
              <label className="flex cursor-pointer items-center gap-3">
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={busy}
                  onChange={(e) => toggle(row.name, e.target.checked)}
                />
                <code className="break-all font-[family-name:var(--font-mono)] text-sm font-medium">
                  {row.name}
                </code>
              </label>
              <div className="mt-2 grid gap-2 pl-7 sm:grid-cols-2">
                <ReplaceSide
                  label={t("replace.existing")}
                  source={
                    row.existing.custom
                      ? t("replace.customSource")
                      : (row.existing.source ?? t("replace.unknownSource"))
                  }
                  meta={`${row.existing.state} · ${t("replace.decks", { count: row.existing.decks })}`}
                  description={row.existing.description}
                />
                <ReplaceSide
                  label={t("replace.incoming")}
                  source={source}
                  meta={row.category}
                  description={row.description}
                />
              </div>
              {checked ? (
                <div
                  role="radiogroup"
                  aria-label={row.name}
                  className="mt-2 flex gap-4 pl-7 text-sm"
                >
                  {(["keep", "replace"] as const).map((value) => (
                    <label
                      key={value}
                      className="flex cursor-pointer items-center gap-1.5"
                    >
                      <input
                        type="radio"
                        name={`replace-${row.name}`}
                        checked={choice === value}
                        disabled={busy}
                        onChange={() =>
                          setChoices((prev) => ({ ...prev, [row.name]: value }))
                        }
                      />
                      {t(value === "keep" ? "replace.keep" : "replace.replace")}
                    </label>
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** preview 取得して external-preview ページへ飛ばす共通フック（deck 指定なし用）。 */
function useExternalPreview() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (source: string) => api.previewExternal(source, ""),
    onSuccess: (data) => {
      qc.setQueryData(["external-preview", "", data.source], data);
      navigate({
        to: "/external-preview",
        search: { source: data.source, deck: "" },
      });
    },
  });
}

type DiscoverCard = {
  source: string;
  skillId: string;
  name: string;
  installs: number;
};

const compactInstalls = new Intl.NumberFormat("en-US", {
  notation: "compact",
});

function DiscoverSkillCard({
  card,
  busy,
  onPreview,
}: {
  card: DiscoverCard;
  busy: boolean;
  onPreview: (source: string) => void;
}) {
  const owner = card.source.split("/")[0] ?? "";
  return (
    <button
      type="button"
      onClick={() => onPreview(card.source)}
      disabled={busy}
      className="flex items-center gap-3 rounded-[var(--radius-lg)] border border-[var(--color-rule)] bg-[var(--surface)] p-3 text-left transition-colors duration-200 hover:border-[var(--color-rule-strong)] hover:bg-[var(--color-paper-2)]"
    >
      <img
        src={`https://github.com/${owner}.png`}
        alt=""
        loading="lazy"
        className="h-10 w-10 shrink-0 rounded-[var(--radius-sm)] border border-[var(--color-rule)] bg-[var(--color-paper-2)]"
      />
      <span className="min-w-0">
        <span className="block truncate font-medium">{card.name}</span>
        <span className="block truncate text-sm text-[var(--color-ink-2)] [font-variant-numeric:tabular-nums]">
          {owner} · ↓ {compactInstalls.format(card.installs)}
        </span>
      </span>
    </button>
  );
}

function DiscoverResults({
  cards,
  searched,
  busy,
  onPreview,
}: {
  cards: DiscoverCard[];
  searched: boolean;
  busy: boolean;
  onPreview: (source: string) => void;
}) {
  const t = useT();
  if (!searched) return null;
  return (
    <>
      <p className="mt-3 text-xs font-medium uppercase tracking-wide text-[var(--color-ink-2)]">
        {cards.length}
      </p>
      {cards.length === 0 ? (
        <p className="mt-3 text-sm text-[var(--color-ink-2)]">
          {t("discover.empty")}
        </p>
      ) : (
        <div className="mt-2 grid max-h-72 gap-2 overflow-y-auto overscroll-contain">
          {cards.map((card) => (
            <DiscoverSkillCard
              key={`${card.source}/${card.skillId}`}
              card={card}
              busy={busy}
              onPreview={onPreview}
            />
          ))}
        </div>
      )}
    </>
  );
}

/** Registry (skills.sh) 検索。結果を選ぶと onPick(source) で候補取得へ進む */
function DiscoverSearch({
  busy,
  onPick,
}: {
  busy: boolean;
  onPick: (source: string) => void;
}) {
  const t = useT();
  const [query, setQuery] = useState("");
  const [term, setTerm] = useState("");
  // queryKey が検索語を保持するので、前の検索語の結果が新しい入力に残らない
  const search = useQuery({
    queryKey: ["discover-search", term],
    queryFn: () => api.discoverSearch(term),
    enabled: term.length >= 2,
  });
  // 入力 debounce: 2文字以上で検索語を確定、未満なら結果を消す
  useEffect(() => {
    const q = query.trim();
    const id = setTimeout(() => setTerm(q.length >= 2 ? q : ""), 300);
    return () => clearTimeout(id);
  }, [query]);

  const cards: DiscoverCard[] = (search.data?.results ?? []).flatMap((r) =>
    r.skills.map((s) => ({
      source: r.source,
      skillId: s.skillId,
      name: s.name,
      installs: s.installs,
    }))
  );

  return (
    // 外側の owner/repo フォームに Enter が submit として漏れないようにする
    <div
      className="mt-3.5"
      onKeyDown={(e) => {
        // 結果カード (button) の Enter による選択は残す
        if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
          e.preventDefault();
        }
      }}
    >
      <p className="m-0 mb-1.5 font-[family-name:var(--font-mono)] text-[10px] font-medium tracking-[0.09em] text-[var(--color-ink-2)] uppercase">
        {t("discover.title")}
      </p>
      <div className="flex">
        <SearchField
          value={query}
          onChange={setQuery}
          placeholder={t("discover.placeholder")}
        />
      </div>
      {search.isError ? (
        <p className="mt-3 text-sm text-[var(--color-ink-2)]">
          {errMessage(t, search.error)}
        </p>
      ) : null}
      <DiscoverResults
        cards={cards}
        searched={search.data !== undefined}
        busy={busy}
        onPreview={onPick}
      />
    </div>
  );
}

function useSourcePins() {
  return useQuery({ queryKey: ["source-pins"], queryFn: api.sourcePins });
}

type SourcePinsQuery = ReturnType<typeof useSourcePins>;

function SourcePinLabel({
  query,
  source,
  l,
}: {
  query: SourcePinsQuery;
  source: string;
  l: (ja: string, en: string) => string;
}) {
  if (query.isError) return l("SHA を取得できません", "SHA unavailable");
  if (!query.data) return l("SHA を取得中…", "Loading SHA…");
  return sourcePinsLabel(query.data[source] ?? [], l);
}
function sourcePinsLabel(
  pins: string[],
  l: (ja: string, en: string) => string
) {
  return (
    pins.map((sha) => sha.slice(0, 7)).join(", ") || l("未固定", "Unpinned")
  );
}

function SourcePinsFailure({
  query,
  l,
}: {
  query: SourcePinsQuery;
  l: (ja: string, en: string) => string;
}) {
  if (!query.isError) return null;
  return (
    <QueryFailure
      title={l("SHA を読み込めませんでした:", "Could not load source SHAs:")}
      error={query.error}
      retrying={query.isFetching}
      retryLabel={l("再試行", "Retry")}
      onRetry={() => void query.refetch()}
    />
  );
}

type SourceRow = ExternalSourcesPayload["sources"][number];

function sourceStatusText(
  t: Translator,
  src: SourceRow,
  pinned: boolean
): string {
  if (pinned && !src.error && !src.updatable.length) return t("sources.pinned");
  return (
    renderApiMessage(t, src.statusLabel ?? undefined) || t("sources.notChecked")
  );
}

function sourceStatusColor(src: SourceRow): string {
  if (src.error || src.updatable.length) return "var(--color-warn-text)";
  return src.checked ? "var(--success)" : "var(--muted)";
}

function SourceAction({
  src,
  busy,
  onPull,
}: {
  src: SourceRow;
  busy: boolean;
  onPull: (source: string) => void;
}) {
  const t = useT();
  if (src.updatable.length)
    return (
      <Button
        variant="primary"
        disabled={busy}
        onClick={() => onPull(src.source)}
      >
        {t("sources.pull", { count: src.updatable.length })}
      </Button>
    );
  return (
    <Link
      className="nordic-link"
      to="/external-sources/$source"
      params={{ source: src.source }}
    >
      {t("sources.browse", { count: src.skills.length })}
    </Link>
  );
}

type SourceItemProps = {
  src: SourceRow;
  pinned: boolean;
  pinsQuery: SourcePinsQuery;
  l: (ja: string, en: string) => string;
  busy: boolean;
  onPull: (source: string) => void;
};

function SourceCard({
  src,
  pinned,
  pinsQuery,
  l,
  busy,
  onPull,
}: SourceItemProps) {
  const t = useT();
  const [cardRef, visible] = useInViewport<HTMLLIElement>();
  return (
    <li ref={cardRef} className="nordic-source-card">
      <PinToggle source={src.source} />
      <Link
        className="nordic-source-card-link"
        to="/external-sources/$source"
        params={{ source: src.source }}
      >
        <SourceThumbnail source={src.source} enabled={visible} />
        <div className="nordic-source-card-body">
          <strong>{src.source}</strong>
          <small className="nordic-source-sha nordic-source-card-sha mono">
            <SourcePinLabel query={pinsQuery} source={src.source} l={l} />
          </small>
          <SourceDescription
            source={src.source}
            fallback={src.skills.join(", ")}
            enabled={visible}
          />
        </div>
      </Link>
      <footer className="nordic-source-card-footer">
        <span className="mono">
          {t("sources.imported", { count: src.skills.length })}
        </span>
        <span className="mono" style={{ color: sourceStatusColor(src) }}>
          {sourceStatusText(t, src, pinned)}
        </span>
        <SourceAction src={src} busy={busy} onPull={onPull} />
      </footer>
    </li>
  );
}

function SourceGrid({
  sources,
  pinnedSources,
  pinsQuery,
  l,
  busy,
  onPull,
}: {
  sources: SourceRow[];
  pinnedSources: string[];
  pinsQuery: SourcePinsQuery;
  l: (ja: string, en: string) => string;
  busy: boolean;
  onPull: (source: string) => void;
}) {
  const t = useT();
  return (
    <ul className="nordic-source-grid" aria-label={t("sources.registered")}>
      {sources.map((src) => (
        <SourceCard
          key={src.source}
          src={src}
          pinned={pinnedSources.includes(src.source)}
          pinsQuery={pinsQuery}
          l={l}
          busy={busy}
          onPull={onPull}
        />
      ))}
    </ul>
  );
}

function SourceTableRow({
  src,
  pinned,
  pinsQuery,
  l,
  busy,
  onPull,
  selected,
  onSelect,
}: SourceItemProps & { selected: boolean; onSelect: () => void }) {
  const t = useT();
  const [rowRef, visible] = useInViewport<HTMLTableRowElement>();
  return (
    <tr ref={rowRef} className="refined-row" data-selected={selected}>
      <td className="relative pr-10">
        <button
          type="button"
          className="external-source-select"
          aria-pressed={selected}
          onClick={onSelect}
        >
          <strong>{src.source}</strong>
        </button>
        <small className="nordic-source-sha mono">
          <SourcePinLabel query={pinsQuery} source={src.source} l={l} />
        </small>
        <SourceDescription
          source={src.source}
          fallback={src.skills.join(", ")}
          enabled={visible}
        />
        <PinToggle source={src.source} />
      </td>
      <td className="mono">
        {t("sources.imported", { count: src.skills.length })}
      </td>
      <td className="mono" style={{ color: sourceStatusColor(src) }}>
        {sourceStatusText(t, src, pinned)}
      </td>
      <td style={{ textAlign: "right" }}>
        <SourceAction src={src} busy={busy} onPull={onPull} />
      </td>
    </tr>
  );
}

function formatSyncTime(at: number, locale: string): string {
  return new Date(at).toLocaleTimeString(locale, {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function externalSyncEntries(
  data: ExternalSourcesPayload,
  t: Translator,
  at: number
): { source?: string; message: ApiMessage; at: number }[] {
  return data.sources.map((src) => ({
    source: src.source,
    message:
      src.error ||
      (src.updatable.length
        ? t("sources.detected", { count: src.updatable.length })
        : src.checked
          ? t("sources.fetched")
          : t("sources.notChecked")),
    at,
  }));
}

// fallow-ignore-next-line complexity
export function ExternalSourcesPage() {
  const t = useT();
  const qc = useQueryClient();
  const { settings, update } = useUiSettings();
  const l = (ja: string, en: string) => (settings.locale === "ja" ? ja : en);
  const [filter] = useLoomFilter();
  const [{ view: urlView }, setUrlSearch] = useListViewSearch();
  const viewMode = resolveExternalView(urlView, settings);
  const setViewMode = (mode: ExternalViewMode) => {
    setUrlSearch({ view: mode });
    update({ externalViewMode: mode });
  };
  const [tab, setTab] = useState<"all" | "updates" | "pinned">("all");
  const [addOpen, setAddOpen] = useState(false);
  const [selectedSource, setSelectedSource] = useState("");
  const pinsQuery = useSourcePins();
  const [syncs, setSyncs] = useState<
    { source?: string; message: ApiMessage; at: number }[]
  >([]);
  const recordedCompletionId = useRef<number | null>(null);
  const q = useQuery({
    queryKey: ["external-sources"],
    queryFn: () => api.externalSources(),
    refetchInterval: (query) =>
      query.state.data?.checkAll?.status === "running" ? 1000 : false,
  });
  const checkAll = useMutation({
    mutationFn: () => api.checkAllUpdates(),
    // 前回の Update all の失敗表示が、新しい結果より前に出続けないようにする
    onMutate: (): void => {
      updateAll.reset();
    },
    onSuccess: async (data) => {
      await writeSourcesList(qc, data);
      if (data.checkAll?.status === "running") return;
      const at = data.checkAll?.lastFinishedAt ?? Date.now();
      recordedCompletionId.current = data.checkAll?.completionId ?? null;
      setSyncs((previous) =>
        [...externalSyncEntries(data, t, at), ...previous].slice(0, 12)
      );
    },
  });
  useEffect(() => {
    const data = q.data;
    const lastFinishedAt = data?.checkAll?.lastFinishedAt;
    const completionId = data?.checkAll?.completionId;
    if (
      !data ||
      !lastFinishedAt ||
      !completionId ||
      recordedCompletionId.current === completionId
    )
      return;
    recordedCompletionId.current = completionId;
    setSyncs((previous) =>
      [...externalSyncEntries(data, t, lastFinishedAt), ...previous].slice(
        0,
        12
      )
    );
  }, [q.data, t]);
  const updateAll = useMutation({
    mutationFn: (source?: string) => api.updateAll(source),
    onSuccess: async (data, source) => {
      if ("sources" in data) await writeSourcesList(qc, data);
      else void qc.invalidateQueries({ queryKey: ["external-sources"] });
      void qc.invalidateQueries({ queryKey: ["workbench"] });
      void qc.invalidateQueries({ queryKey: ["source-pins"] });
      setSyncs((previous) =>
        [
          {
            source,
            message: data.message || t("sources.pullFinished"),
            at: Date.now(),
          },
          ...previous,
        ].slice(0, 12)
      );
    },
    onMutate: (): void => {
      checkAll.reset();
    },
    onError: async (error, source) => {
      if (!(error instanceof ApiError)) return;
      const updated = updatedSourcesFromError(error.body);
      if (updated) await writeSourcesList(qc, updated);
      // 一部だけ成功した可能性があるので、更新後の状態を取り直す
      if (error.status >= 500) {
        if (!updated)
          void qc.invalidateQueries({ queryKey: ["external-sources"] });
        void qc.invalidateQueries({ queryKey: ["workbench"] });
        void qc.invalidateQueries({ queryKey: ["source-pins"] });
      }
      setSyncs((previous) =>
        [
          {
            source,
            message: apiErrorMessage(error),
            at: Date.now(),
          },
          ...previous,
        ].slice(0, 12)
      );
    },
  });
  const externalPreview = useExternalPreview();
  if (q.isPending) return <PageLoading variant="cards" />;
  if (q.isError)
    return (
      <PageError
        current="external-sources"
        message={errMessage(t, q.error) ?? ""}
      />
    );
  const data = q.data;
  const sources = pinnedFirst(data.sources, settings.pinnedSources);
  const visible = sources.filter(
    (src) =>
      src.source.toLowerCase().includes(filter.toLowerCase()) &&
      (tab === "all" ||
        (tab === "updates"
          ? src.updatable.length > 0
          : settings.pinnedSources.includes(src.source)))
  );
  const checkAllRunning =
    checkAll.isPending || data.checkAll?.status === "running";
  const busy = checkAllRunning || updateAll.isPending;
  const lastSyncAt = syncs[0]?.at ?? data.checkAll?.lastFinishedAt;
  const inspectedSource =
    visible.find((source) => source.source === selectedSource) ?? visible[0];
  return (
    <WorkbenchShell
      title={t("sources.title")}
      screen="sources"
      current="external-sources"
      decks={data.decks}
      sub={t("sources.counts", {
        repositories: data.sources.length,
        skills: data.sources.reduce((sum, src) => sum + src.skills.length, 0),
      })}
      searchable
      drawer={
        viewMode === "list" && inspectedSource ? (
          <ExternalSourceInspector
            source={inspectedSource}
            status={sourceStatusText(
              t,
              inspectedSource,
              settings.pinnedSources.includes(inspectedSource.source)
            )}
          />
        ) : undefined
      }
      drawerPlacement="aside"
      actions={
        <>
          <Button disabled={busy} onClick={() => checkAll.mutate()}>
            {checkAllRunning ? t("common.checking") : t("sources.fetchAll")}
          </Button>
          {data.totalUpdatable > 0 ? (
            <Button disabled={busy} onClick={() => updateAll.mutate(undefined)}>
              {pendingLabel(
                updateAll.isPending,
                t("sources.updateAll", { count: data.totalUpdatable }),
                t("common.updating")
              )}
            </Button>
          ) : null}
          <Button
            variant="primary"
            onClick={() => {
              externalPreview.reset();
              setAddOpen(true);
            }}
          >
            {t("sources.add")}
          </Button>
        </>
      }
    >
      <Message
        text={
          errMessage(t, updateAll.error) ||
          errMessage(t, checkAll.error) ||
          renderApiMessage(t, data.message)
        }
      />
      <ActionStatus
        text={
          checkAllRunning
            ? t("status.checkSources")
            : updateAll.isPending
              ? t("status.updateSources")
              : undefined
        }
      />
      <div className="nordic-tabs" aria-label={t("sources.filter")}>
        <button
          type="button"
          aria-pressed={tab === "all"}
          onClick={() => setTab("all")}
        >
          {t("sources.all", { count: sources.length })}
        </button>
        <button
          type="button"
          aria-pressed={tab === "updates"}
          onClick={() => setTab("updates")}
        >
          {t("sources.updates", {
            count: sources.filter((src) => src.updatable.length).length,
          })}
        </button>
        <button
          type="button"
          aria-pressed={tab === "pinned"}
          onClick={() => setTab("pinned")}
        >
          {t("sources.pinnedTab", {
            count: sources.filter((src) =>
              settings.pinnedSources.includes(src.source)
            ).length,
          })}
        </button>
        <small>
          skills.lock.pins.json
          {lastSyncAt
            ? ` · ${t("sources.lastSync", { time: formatSyncTime(lastSyncAt, settings.locale) })}`
            : ` · ${t("sources.notFetched")}`}
        </small>
        <SegmentedControl
          ariaLabel={t("view.aria")}
          value={viewMode}
          onChange={setViewMode}
          options={viewModeOptions(t)}
        />
      </div>
      <SourcePinsFailure query={pinsQuery} l={l} />
      <BusyRegion busy={busy}>
        {viewMode === "grid" ? (
          <SourceGrid
            sources={visible}
            pinnedSources={settings.pinnedSources}
            pinsQuery={pinsQuery}
            l={l}
            busy={busy}
            onPull={(source) => updateAll.mutate(source)}
          />
        ) : (
          <table className="nordic-table" aria-label={t("sources.registered")}>
            <thead>
              <tr>
                <th>{t("sources.repository")}</th>
                <th>{t("sources.skills")}</th>
                <th>{t("sources.status")}</th>
                <th>{t("sources.action")}</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((src) => (
                <SourceTableRow
                  key={src.source}
                  selected={src.source === inspectedSource?.source}
                  onSelect={() => setSelectedSource(src.source)}
                  src={src}
                  pinned={settings.pinnedSources.includes(src.source)}
                  pinsQuery={pinsQuery}
                  l={l}
                  busy={busy}
                  onPull={(source) => updateAll.mutate(source)}
                />
              ))}
            </tbody>
          </table>
        )}
        {!visible.length ? (
          <p className="nordic-empty">
            {sources.length ? t("common.noMatches") : t("sources.empty")}
          </p>
        ) : null}
        <section className="nordic-source-summary">
          <h2>
            {t("sources.recentSyncs")}
            <small>{t("sources.manualFetch")}</small>
          </h2>
          {!syncs.length ? (
            <p className="text-[var(--muted)]">{t("sources.noSyncs")}</p>
          ) : null}
          {syncs.map((sync, index) => (
            <div key={`${sync.at}-${index}`}>
              <span className="font-[family-name:var(--font-mono)] text-[10.5px]">
                {sync.source || t("sources.allSources")}
              </span>
              <span>{renderApiMessage(t, sync.message)}</span>
              <time dateTime={new Date(sync.at).toISOString()}>
                {formatSyncTime(sync.at, settings.locale)}
              </time>
            </div>
          ))}
        </section>
      </BusyRegion>
      <AddSkillsDialog
        open={addOpen}
        busy={externalPreview.isPending}
        error={errMessage(t, externalPreview.error)}
        onClose={() => setAddOpen(false)}
        onFetch={(source) => externalPreview.mutate(source)}
      />
    </WorkbenchShell>
  );
}
function SourceDescription({
  source,
  fallback,
  enabled = true,
}: {
  source: string;
  fallback: string;
  enabled?: boolean;
}) {
  const metadata = useOgp(source, enabled);
  return <p>{metadata.data?.description || fallback}</p>;
}
/** source ごと外す。何が外れて何が残るかを確認ダイアログに並べてから実行する。 */
function RemoveSourceButton({
  source,
  removal,
  disabled,
  pending,
  onConfirm,
}: {
  source: string;
  removal: ExternalSourceDetailPayload["removal"];
  disabled: boolean;
  pending: boolean;
  onConfirm: () => void;
}) {
  const t = useT();
  const confirm = useConfirm();
  const details = [
    {
      label: t("detail.removeSourceSkills"),
      value: removal.remove.join(", ") || "—",
    },
    { label: t("detail.removeSourceDecks"), value: removal.decks },
  ];
  if (removal.keepVendor.length)
    details.push({
      label: t("detail.removeSourceVendor"),
      value: removal.keepVendor.join(", "),
    });
  return (
    <Button
      className="ml-auto"
      disabled={disabled}
      onClick={async () => {
        const ok = await confirm({
          title: t("detail.removeSourceTitle", { source }),
          body: t("detail.removeSourceConfirm"),
          details,
          confirmLabel: t("detail.removeSource"),
          tone: "danger",
        });
        if (ok) onConfirm();
      }}
    >
      {pendingLabel(pending, t("detail.removeSource"), t("common.processing"))}
    </Button>
  );
}

export function ExternalSourceDetailPage({ source }: { source: string }) {
  const t = useT();
  const q = useQuery({
    queryKey: ["external-source", source],
    queryFn: () => api.externalSource(source),
  });
  const actions = useExternalSourceActions(source, () => q.refetch());
  const applyGlobal = useExternalGlobal(source);
  // このページの update / remove / install / apply のどれかが走っている間は操作を止める。
  const detailBusy = useIsMutating() > 0;
  if (q.isPending) return <PageLoading variant="detail" />;
  if (q.isError)
    return (
      <PageError
        current="external-sources"
        message={errMessage(t, q.error) ?? ""}
      />
    );
  return (
    <ExternalSourceDetailView
      source={source}
      data={q.data}
      actions={actions}
      applyGlobal={applyGlobal}
      detailBusy={detailBusy}
    />
  );
}

function useExternalSourceActions(
  source: string,
  refetch: () => Promise<unknown>
) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const updateOne = useMutation({
    mutationFn: (skill: string) => api.updateSkill(skill),
    onSuccess: () => refetch(),
  });
  const updateAll = useMutation({
    mutationFn: () => api.updateAll(source),
    onSuccess: (data) => {
      if ("installed" in data)
        qc.setQueryData(["external-source", source], data);
    },
  });
  const remove = useMutation({
    mutationFn: (skill: string) => api.removeSkill(skill),
    onSuccess: async (data) => {
      qc.setQueryData(["external-sources"], data);
      // refetch を使うと失敗時にクエリが error 状態になり、一覧へ戻る前にエラー画面が一瞬出る。
      // 直接 API を叩いて反映することで、空になった source や失敗時も画面を飛ばさず一覧へ戻せる。
      try {
        const detail = await api.externalSource(source);
        if (detail.installed.length === 0) {
          navigate({ to: "/external-sources" });
        } else {
          qc.setQueryData(["external-source", source], detail);
        }
      } catch {
        navigate({ to: "/external-sources" });
      }
    },
  });
  const removeSource = useMutation({
    mutationFn: () => api.removeSource(source),
    onSuccess: (data) => {
      qc.setQueryData(["external-sources"], data);
      qc.removeQueries({ queryKey: ["external-source", source] });
      navigate({ to: "/external-sources" });
    },
    // 途中まで外れた 500 は lock 済みの一覧 body を持つ。捨てると一覧と実態がずれる。
    onError: (err) => {
      applyErrorBody(err, (body) =>
        qc.setQueryData(["external-sources"], body)
      );
      void refetch();
    },
  });
  const install = useMutation({
    mutationFn: ({
      skills,
      replace,
    }: {
      skills: string[];
      replace?: string[];
    }) => api.installExternal(source, skills, "", replace),
    onSuccess: () => refetch(),
  });
  return { updateOne, updateAll, remove, removeSource, install };
}

function useExternalGlobal(source: string) {
  const qc = useQueryClient();
  const applyGlobal = useMutation({
    mutationFn: (states: Record<string, Tristate>) => api.apply(states),
    onMutate: async (states) => {
      await qc.cancelQueries({ queryKey: ["external-source", source] });
      const prev = qc.getQueryData<ExternalSourceDetailPayload>([
        "external-source",
        source,
      ]);
      if (prev) {
        qc.setQueryData<ExternalSourceDetailPayload>(
          ["external-source", source],
          updateExternalGlobal(prev, states)
        );
      }
      return { prev };
    },
    onError: (_err, _states, ctx) => {
      if (ctx?.prev) qc.setQueryData(["external-source", source], ctx.prev);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["global"] });
      void qc.invalidateQueries({ queryKey: ["external-source", source] });
    },
  });
  return applyGlobal;
}

type ExternalSourceActions = ReturnType<typeof useExternalSourceActions>;
type ExternalGlobalAction = ReturnType<typeof useExternalGlobal>;

function ExternalSourceDetailView({
  source,
  data,
  actions,
  applyGlobal,
  detailBusy,
}: {
  source: string;
  data: ExternalSourceDetailPayload;
  actions: ExternalSourceActions;
  applyGlobal: ExternalGlobalAction;
  detailBusy: boolean;
}) {
  const t = useT();
  return (
    <WorkbenchShell
      title={data.source}
      overline={t("detail.overline", { source })}
      current="external-sources"
      screen="sources"
      decks={data.decks}
    >
      <ExternalSourceDetailStatus
        data={data}
        source={source}
        actions={actions}
        applyGlobal={applyGlobal}
      />
      <OgpBanner source={source} />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Link
          to="/external-sources"
          className="refined-button refined-button-secondary"
        >
          {t("detail.back")}
        </Link>
        {data.updatable.length ? (
          <Button
            variant="primary"
            disabled={detailBusy}
            onClick={() => actions.updateAll.mutate()}
          >
            <span className="[font-variant-numeric:tabular-nums]">
              {pendingLabel(
                actions.updateAll.isPending,
                t("detail.updateAll", { count: data.updatable.length }),
                t("common.updating")
              )}
            </span>
          </Button>
        ) : null}
        <RemoveSourceButton
          source={source}
          removal={data.removal}
          disabled={detailBusy}
          pending={actions.removeSource.isPending}
          onConfirm={() => actions.removeSource.mutate()}
        />
      </div>
      <ExternalGlobalToggle
        installed={data.installed}
        busy={detailBusy}
        onApply={applyGlobal.mutate}
      />
      <BusyRegion busy={detailBusy} className="external-installed-list">
        {data.installed.map((skill) => (
          <InstalledExternalCard
            key={skill.name}
            skill={skill}
            source={source}
            detailBusy={detailBusy}
            actions={actions}
            onGlobal={(on) =>
              applyGlobal.mutate({ [skill.name]: on ? "active" : "off" })
            }
          />
        ))}
      </BusyRegion>
      {data.available.length ? (
        <>
          <h2 className="mb-2 text-sm font-semibold text-[var(--color-ink-2)]">
            {t("detail.available")}
          </h2>
          <CheckboxList
            rows={data.available}
            source={source}
            prompt={errMessage(t, actions.install.error)}
            submitLabel={t("detail.installSelected")}
            busy={actions.install.isPending}
            onSubmit={(skills) => actions.install.mutate({ skills })}
          />
        </>
      ) : null}
      <ReplacementPanel
        rows={data.replaceable}
        source={data.source}
        busy={actions.install.isPending}
        onSubmit={(replace) =>
          actions.install.mutate({ skills: replace, replace })
        }
      />
    </WorkbenchShell>
  );
}

function ExternalSourceDetailStatus({
  data,
  source,
  actions,
  applyGlobal,
}: {
  data: ExternalSourceDetailPayload;
  source: string;
  actions: ExternalSourceActions;
  applyGlobal: ExternalGlobalAction;
}) {
  const t = useT();
  const { updateAll, updateOne, remove, removeSource, install } = actions;
  const errors = [
    updateOne.error,
    updateAll.error,
    remove.error,
    applyGlobal.error,
    removeSource.error,
  ];
  const message = [
    renderApiMessage(t, data.message),
    ...errors.map((error) => errMessage(t, error)),
  ].find(Boolean);
  const activity = externalSourceActivity({
    updateAll: updateAll.isPending,
    updateOne: updateOne.isPending,
    remove: remove.isPending,
    removeSource: removeSource.isPending,
    install: install.isPending,
    applyGlobal: applyGlobal.isPending,
  });
  return (
    <>
      <Message text={message} />
      <InstallFailure
        error={install.error}
        source={source}
        skills={install.variables?.skills ?? []}
      />
      <ActionStatus text={activity && t(activity)} />
    </>
  );
}

function ExternalGlobalToggle({
  installed,
  busy,
  onApply,
}: {
  installed: InstalledExternal[];
  busy: boolean;
  onApply: (states: Record<string, Tristate>) => void;
}) {
  const t = useT();
  const allGlobalRef = useRef<HTMLInputElement>(null);
  const activeCount = installed.filter(
    (skill) => skill.state === "active"
  ).length;
  const allActive = installed.length > 0 && activeCount === installed.length;
  const someActive = activeCount > 0 && !allActive;
  useEffect(() => {
    if (allGlobalRef.current) allGlobalRef.current.indeterminate = someActive;
  }, [someActive]);
  if (!installed.length) return null;
  return (
    <label className="mb-3 flex min-h-10 cursor-pointer items-center gap-2 rounded-[var(--radius-lg)] border border-[var(--color-rule)] bg-[var(--surface)] px-3 py-2.5 text-sm">
      <input
        ref={allGlobalRef}
        type="checkbox"
        checked={allActive}
        disabled={busy}
        onChange={(event) => {
          const states = externalGlobalSelection(
            installed,
            event.target.checked
          );
          if (Object.keys(states).length) onApply(states);
        }}
      />
      <span className="font-medium">{t("detail.allGlobalOn")}</span>
      <span className="text-[var(--color-ink-2)] [font-variant-numeric:tabular-nums]">
        ({activeCount}/{installed.length})
      </span>
    </label>
  );
}

function InstalledExternalCard({
  skill,
  source,
  detailBusy,
  actions,
  onGlobal,
}: {
  skill: InstalledExternal;
  source: string;
  detailBusy: boolean;
  actions: ExternalSourceActions;
  onGlobal: (on: boolean) => void;
}) {
  const t = useT();
  const confirm = useConfirm();
  return (
    <div className="refined-row external-installed-row">
      <div className="mb-1 flex flex-wrap items-center gap-3">
        <label className="flex cursor-pointer items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={skill.state === "active"}
            disabled={detailBusy}
            onChange={(e) => onGlobal(e.target.checked)}
          />
          <span className="text-[var(--color-ink-2)]">
            {t("detail.global")}
          </span>
        </label>
        <h2 className="m-0 text-base font-semibold">
          <SkillLink name={skill.name} source={source} />
        </h2>
      </div>
      <p className="m-0 mb-2 text-sm text-[var(--color-ink-2)]">
        {skill.description}
      </p>
      <div className="mb-2 font-[family-name:var(--font-mono)] text-xs text-[var(--color-ink-2)]">
        {skill.path} · {skill.state}
      </div>
      {skill.hasUpdate ? (
        <div className="mb-2">
          <span className="text-xs text-[var(--color-warn)]">
            {t("detail.hasUpdate")}
          </span>
          <div className="mt-2">
            <Button
              disabled={detailBusy}
              onClick={() => actions.updateOne.mutate(skill.name)}
            >
              {pendingLabel(
                actions.updateOne.isPending,
                t("detail.updateOne"),
                t("common.updating")
              )}
            </Button>
          </div>
        </div>
      ) : null}
      <Button
        disabled={detailBusy}
        onClick={async () => {
          const ok = await confirm({
            title: t("detail.removeTitle", { name: skill.name }),
            body: t("detail.removeConfirm"),
            confirmLabel: t("detail.remove"),
            tone: "danger",
          });
          if (ok) actions.remove.mutate(skill.name);
        }}
      >
        {pendingLabel(
          actions.remove.isPending,
          t("detail.remove"),
          t("common.processing")
        )}
      </Button>
    </div>
  );
}

export function DraftsPage() {
  const t = useT();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["drafts"], queryFn: () => api.drafts() });
  const run = useMutation({
    mutationFn: ({ action, skills }: { action: string; skills: string[] }) =>
      api.draftsAction(action, skills),
    onSuccess: (data) => qc.setQueryData(["drafts"], data),
    onError: (err) =>
      applyErrorBody(err, (body) => qc.setQueryData(["drafts"], body)),
  });

  if (q.isPending) return <PageLoading variant="list" />;
  if (q.isError) {
    return (
      <PageError current="drafts" message={errMessage(t, q.error) ?? ""} />
    );
  }
  const data = q.data;

  return (
    <WorkbenchShell
      title={t("drafts.title", {
        draft: data.rows.filter((row) => row.state === "draft").length,
        total: data.rows.length,
      })}
      overline={t("drafts.overline")}
      current="drafts"
      decks={data.decks}
      searchable
    >
      <Message
        text={renderApiMessage(t, data.message) || errMessage(t, run.error)}
      />
      <ActionStatus text={run.isPending ? t("status.draftOp") : undefined} />
      <div className="mb-3 rounded-[var(--radius-lg)] border border-[var(--color-rule)] bg-[var(--surface)] p-3 text-sm text-[var(--color-ink-2)] [text-wrap:pretty]">
        {t("drafts.help")}
      </div>
      {data.confirmSelected.length ? (
        <div className="mb-3 rounded-[var(--radius-lg)] border border-[var(--color-warn)] bg-[var(--color-warn-soft)] p-3">
          <p className="m-0 mb-2 text-sm">{t("drafts.confirmOverwrite")}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={run.isPending}
              onClick={() =>
                run.mutate({
                  action: "promote-force",
                  skills: data.confirmSelected,
                })
              }
            >
              {pendingLabel(
                run.isPending,
                t("drafts.promoteForce"),
                t("common.processing")
              )}
            </Button>
            <Button
              variant="primary"
              disabled={run.isPending}
              onClick={() =>
                run.mutate({
                  action: "install-force",
                  skills: data.confirmSelected,
                })
              }
            >
              {pendingLabel(
                run.isPending,
                t("drafts.installForce"),
                t("common.processing")
              )}
            </Button>
          </div>
        </div>
      ) : null}
      <SelectableSkills
        rows={data.rows}
        busy={run.isPending}
        actions={[
          {
            label: t("drafts.promote"),
            onClick: (skills) => run.mutate({ action: "promote", skills }),
          },
          {
            label: t("drafts.install"),
            primary: true,
            onClick: (skills) => run.mutate({ action: "install", skills }),
          },
        ]}
      />
    </WorkbenchShell>
  );
}

export function ProjectDeckPage({
  deckName,
  catalog,
}: {
  deckName: string;
  catalog: boolean;
}) {
  const t = useT();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [copied, setCopied] = useState(false);
  const q = useQuery({
    queryKey: ["project-deck", deckName, catalog],
    queryFn: () => api.projectDeck(deckName, catalog),
  });

  const action = useMutation({
    mutationFn: ({ act, skills }: { act: string; skills: string[] }) =>
      api.projectDeckAction(deckName, act, skills),
    onSuccess: (data) =>
      qc.setQueryData(["project-deck", deckName, catalog], data),
  });

  const preview = useMutation({
    mutationFn: (source: string) => api.previewExternal(source, deckName),
    onSuccess: (data) => {
      qc.setQueryData(["external-preview", deckName, data.source], data);
      navigate({
        to: "/external-preview",
        search: { source: data.source, deck: deckName },
      });
    },
  });

  if (q.isPending) return <PageLoading variant="list" />;
  if (q.isError) {
    return (
      <PageError
        current={`project:${deckName}`}
        message={errMessage(t, q.error) ?? ""}
      />
    );
  }
  const data = q.data;

  return (
    <WorkbenchShell
      title={t("deck.title", { deck: data.deckName })}
      overline={`Deck · ${deckName}`}
      current={`project:${deckName}`}
      decks={data.decks}
      searchable
    >
      <Message
        text={renderApiMessage(t, data.message) || errMessage(t, action.error)}
      />
      <ActionStatus
        text={
          action.isPending
            ? t("status.deckApply")
            : preview.isPending
              ? t("status.fetchCandidates")
              : undefined
        }
      />
      {data.installCommands.length ? (
        <div className="mb-4 rounded-[var(--radius-lg)] border border-[var(--color-rule)] bg-[var(--surface)] p-3 shadow-[var(--shadow-lift)]">
          <div className="mb-1 font-[family-name:var(--font-mono)] text-[10px] tracking-wide text-[var(--color-ink-2)]">
            {t("deck.installation")}
          </div>
          <pre className="m-0 overflow-x-auto text-xs whitespace-pre-wrap">
            {data.installCommands.map((c) => `$ ${c}`).join("\n")}
          </pre>
          <Button
            className="mt-2"
            onClick={() => {
              navigator.clipboard
                ?.writeText(data.installCommands.join("\n"))
                .then(() => setCopied(true))
                .catch(() => undefined);
            }}
          >
            {copied ? t("deck.copied") : t("deck.copy")}
          </Button>
        </div>
      ) : null}
      <div className="mb-3 flex flex-wrap gap-2">
        {catalog ? (
          <Link
            to="/project-decks/$deckName"
            params={{ deckName }}
            className="inline-flex min-h-10 items-center rounded-[var(--radius-sm)] border border-[var(--color-rule)] bg-[var(--surface)] px-2.5 py-1.5 text-sm transition-[background,border-color] duration-100 ease-out hover:border-[var(--color-rule-strong)] hover:bg-[var(--color-paper-2)]"
          >
            {t("deck.showOnly")}
          </Link>
        ) : (
          <Link
            to="/project-decks/$deckName"
            params={{ deckName }}
            search={{ catalog: true }}
            className="inline-flex min-h-10 items-center rounded-[var(--radius-sm)] border border-[var(--color-rule)] bg-[var(--surface)] px-2.5 py-1.5 text-sm transition-[background,border-color] duration-100 ease-out hover:border-[var(--color-rule-strong)] hover:bg-[var(--color-paper-2)]"
          >
            {t("global.addSkills")}
          </Link>
        )}
      </div>
      {catalog ? (
        <ExternalImportForm
          deck={deckName}
          onPreview={(s) => preview.mutate(s)}
          busy={preview.isPending}
        />
      ) : null}
      <SelectableSkills
        rows={data.rows}
        presetChecked
        busy={action.isPending}
        actions={
          catalog
            ? [
                {
                  label: t("deck.save"),
                  primary: true,
                  onClick: (skills) => action.mutate({ act: "save", skills }),
                },
              ]
            : [
                {
                  label: t("deck.apply"),
                  onClick: (skills) => action.mutate({ act: "apply", skills }),
                },
                {
                  label: t("deck.addGlobal"),
                  primary: true,
                  onClick: (skills) => action.mutate({ act: "merge", skills }),
                },
              ]
        }
      />
    </WorkbenchShell>
  );
}

export function SettingsPage() {
  const t = useT();
  const { settings, update } = useUiSettings();
  return (
    <WorkbenchShell
      title={t("settings.title")}
      overline={t("settings.overline")}
      sub={t("settings.sub")}
      current="settings"
    >
      <div className="grid max-w-[640px] gap-4">
        <section className="rounded-[var(--radius-lg)] border border-[var(--color-rule)] bg-[var(--surface)] p-4 shadow-[var(--shadow-lift)]">
          <h2 className="m-0 mb-1 text-sm font-semibold text-[var(--color-ink)]">
            {t("settings.language")}
          </h2>
          <p className="m-0 mb-3 text-xs text-[var(--color-ink-2)]">
            {t("settings.languageHelp")}
          </p>
          <SegmentedControl
            ariaLabel={t("settings.language")}
            value={settings.locale}
            onChange={(locale) => update({ locale })}
            options={[
              { value: "en", label: "English" },
              { value: "ja", label: "日本語" },
            ]}
          />
        </section>
        <section className="rounded-[var(--radius-lg)] border border-[var(--color-rule)] bg-[var(--surface)] p-4 shadow-[var(--shadow-lift)]">
          <h2 className="m-0 mb-1 text-sm font-semibold text-[var(--color-ink)]">
            {t("settings.viewDefault")}
          </h2>
          <p className="m-0 mb-3 text-xs text-[var(--color-ink-2)]">
            {t("settings.viewHelp")}
          </p>
          <SegmentedControl
            ariaLabel={t("settings.viewDefault")}
            value={settings.externalViewMode}
            onChange={(externalViewMode) => update({ externalViewMode })}
            options={viewModeOptions(t)}
          />
        </section>
      </div>
    </WorkbenchShell>
  );
}
