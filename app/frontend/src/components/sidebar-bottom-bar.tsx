import { useCallback, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import type { Counts } from "@shared/api-types";
import { useT, useUiSettings } from "@/settings/react";
import {
  CatalogMaintenanceButtons,
  setSidebarMaintenanceNotice,
  useDismissOnOutside,
  useSidebarMaintenanceNotice,
} from "./catalog-maintenance";
import { useWorkbenchMetadata } from "./workbench-metadata";

type UtilityPanel = "none" | "targets" | "maintenance";

function TargetsIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden>
      <path
        d="M8 2.2a5.8 5.8 0 1 0 0 11.6 5.8 5.8 0 0 0 0-11.6ZM8 5.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6ZM8 7.5a0.5 0.5 0 1 0 0 1 0.5 0.5 0 0 0 0-1Z"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function MaintenanceIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden>
      <path
        d="M13.5 8a5.5 5.5 0 1 1-1.35-3.6M13.5 2.8v2.6h-2.6"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SettingsIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 14 14" fill="none" aria-hidden>
      <path
        d="M7 4.9a2.1 2.1 0 1 0 0 4.2 2.1 2.1 0 0 0 0-4.2ZM7 1.6v1.7M7 10.7v1.7M1.6 7h1.7M10.7 7h1.7M3.2 3.2l1.2 1.2M9.6 9.6l1.2 1.2M10.8 3.2L9.6 4.4M4.4 9.6l-1.2 1.2"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function TargetsPopover() {
  const t = useT();
  const metadata = useWorkbenchMetadata().data;
  const targets = metadata?.targets ?? [];
  return (
    <section className="sidebar-popover" aria-label={t("nav.projectedTargets")}>
      <h3 className="sidebar-popover-title">{t("nav.projectedTargets")}</h3>
      {targets.length ? (
        <ul className="sidebar-targets-list">
          {targets.map((target) => (
            <li key={target.label}>
              <strong>{target.label}</strong>
              <span>{target.skills.length}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="m-0 text-xs text-[var(--muted)]">{t("common.loading")}</p>
      )}
    </section>
  );
}

function MaintenanceNoticeBanner({
  notice,
  onDismiss,
}: {
  notice: string;
  onDismiss: () => void;
}) {
  const t = useT();
  if (!notice) return null;
  return (
    <div role="status" className="sidebar-notice">
      <p>{notice}</p>
      <button type="button" aria-label={t("toast.dismiss")} onClick={onDismiss}>
        ×
      </button>
    </div>
  );
}

function SidebarUtilityArea({
  openPanel,
  current,
  notice,
  onClose,
  onClearNotice,
}: {
  openPanel: UtilityPanel;
  current: string;
  notice: string;
  onClose: () => void;
  onClearNotice: () => void;
}) {
  const t = useT();
  if (openPanel === "targets") return <TargetsPopover />;
  if (openPanel === "maintenance") {
    return (
      <section className="sidebar-popover" aria-label={t("nav.maintenance")}>
        <h3 className="sidebar-popover-title">{t("nav.maintenance")}</h3>
        <div className="sidebar-popover-actions">
          <CatalogMaintenanceButtons
            onChecked={onClose}
            onNotice={setSidebarMaintenanceNotice}
          />
          <MaintenanceNoticeBanner notice={notice} onDismiss={onClearNotice} />
        </div>
      </section>
    );
  }
  if (current === "settings") return null;
  return <MaintenanceNoticeBanner notice={notice} onDismiss={onClearNotice} />;
}

export function SidebarBottomBar({
  current,
  counts,
}: {
  current: string;
  counts?: Counts | null;
}) {
  const t = useT();
  const { settings, update } = useUiSettings();
  const metadata = useWorkbenchMetadata().data;
  const [openPanel, setOpenPanel] = useState<UtilityPanel>("none");
  const maintenanceNotice = useSidebarMaintenanceNotice();
  const rootRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpenPanel("none"), []);
  const clearNotice = useCallback(() => setSidebarMaintenanceNotice(""), []);
  const meterCounts = counts ?? metadata?.globalCounts;

  useDismissOnOutside(rootRef, openPanel !== "none", close);

  const togglePanel = (panel: Exclude<UtilityPanel, "none">) =>
    setOpenPanel((prev) => (prev === panel ? "none" : panel));

  const nextLocale = settings.locale === "ja" ? "en" : "ja";

  return (
    <div ref={rootRef} className="sidebar-bottom-bar">
      <SidebarUtilityArea
        openPanel={openPanel}
        current={current}
        notice={maintenanceNotice}
        onClose={close}
        onClearNotice={clearNotice}
      />
      {meterCounts ? (
        <section
          className="sidebar-projection-strip"
          aria-label={t("projection.title")}
        >
          <div className="sidebar-projection-row">
            <span className="sidebar-projection-label">
              <span className="sidebar-projection-dot" aria-hidden />
              {t("projection.compact")}
            </span>
            <span className="sidebar-projection-ratio">
              {meterCounts.active} / {meterCounts.total}
            </span>
          </div>
          <div className="sidebar-loom-bar" aria-hidden>
            <i
              style={{
                width: `${(100 * meterCounts.active) / Math.max(meterCounts.total, 1)}%`,
              }}
            />
          </div>
        </section>
      ) : null}
      <div
        className="sidebar-icon-bar"
        role="toolbar"
        aria-label={t("nav.settings")}
      >
        <button
          type="button"
          className="sidebar-icon-btn"
          aria-label={t("nav.projectedTargets")}
          title={t("nav.projectedTargets")}
          aria-expanded={openPanel === "targets"}
          onClick={() => togglePanel("targets")}
        >
          <TargetsIcon />
        </button>
        <button
          type="button"
          className="sidebar-icon-btn"
          aria-label={t("nav.maintenance")}
          title={t("nav.maintenance")}
          aria-expanded={openPanel === "maintenance"}
          onClick={() => togglePanel("maintenance")}
        >
          <MaintenanceIcon />
        </button>
        <button
          type="button"
          className="sidebar-icon-btn"
          aria-label={t("nav.switchLanguage")}
          title={t("nav.switchLanguage")}
          onClick={() => update({ locale: nextLocale })}
        >
          <span className="sidebar-locale-badge">
            {settings.locale.toUpperCase()}
          </span>
        </button>
        <Link
          to="/settings"
          className="sidebar-icon-btn"
          aria-label={t("nav.settings")}
          title={t("nav.settings")}
          aria-current={current === "settings" ? "page" : undefined}
        >
          <SettingsIcon />
        </Link>
      </div>
    </div>
  );
}
