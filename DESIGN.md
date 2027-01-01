---
version: v3
name: Skill Loom Workbench
description: >-
  Visual system for the Skill Loom web UI — a light, calm, T3 Code-inspired
  local control plane for Agent Skills with a single refined system-blue
  accent, unified 1-row headers, a docked sidebar bottom icon bar, and
  optically calibrated EN/JA sans-serif typography.
colors:
  canvas: "#F4F6F9"
  surface: "#FFFFFF"
  paper-2: "#F7F9FB"
  paper-3: "#EDF1F7"
  ink: "#18202E"
  muted: "#59677B"
  border: "#DDE3EB"
  border-strong: "#C8D3E1"
  row-rule: "#EEF0F3"
  accent: "#135FCE"
  accent-hover: "#0F4EA9"
  accent-strong: "#124EA8"
  selected: "#E6EFFF"
  nav-current: "#DFEBFF"
  accent-ink: "#FFFFFF"
  success: "#0F7B5F"
  success-soft: "#ECFDF5"
  warn: "#D0901E"
  warn-soft: "#FEF4DF"
  warn-text: "#7E4B00"
  danger: "#CC272E"
  danger-soft: "#FFF1F2"
typography:
  display:
    fontFamily: '"Inter", "Instrument Sans Variable", -apple-system, BlinkMacSystemFont, "SF Pro Display", system-ui, sans-serif'
    fontFamilyJa: '"Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans JP", "Inter", system-ui, sans-serif'
    fontSize: 18px
    fontSizeJa: 16px
  body:
    fontFamily: '"Inter", "Instrument Sans Variable", -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif'
    fontFamilyJa: '"Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans JP", "Inter", system-ui, sans-serif'
    fontSize: 13px
    fontSizeJa: 12.5px
  mono:
    fontFamily: '"IBM Plex Mono", ui-monospace, "SF Mono", Menlo, Consolas, monospace'
    fontSize: 11px
rounded:
  sm: 6px
  md: 7px
  control: 8px
  lg: 10px
  panel: 14px
  pill: 999px
spacing:
  3xs: 0.25rem
  2xs: 0.5rem
  xs: 0.75rem
  sm: 1rem
  md: 1.5rem
  lg: 2rem
  xl: 3rem
components:
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.surface}"
    height: 32px
    rounded: "{rounded.control}"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    borderColor: "{colors.border}"
    height: 32px
    rounded: "{rounded.control}"
---

## Overview

Skill Loom is a local-first control plane that turns a private catalog of Agent Skills into a small, reproducible runtime projection. The v3 workbench takes cues from T3 Code: a quiet slate-paper shell (`#F4F6F9`), a crisp white elevated content surface (`#FFFFFF`), a single refined system-blue accent (`#135FCE`), and a unified chrome shared identically across every route.

## Colors

A single palette governs every route and component (no per-route color overrides).

- **Surfaces (`canvas`, `surface`, `paper-2`, `paper-3`):** `canvas` (`#F4F6F9`) frames the outer shell and sidebar; `surface` (`#FFFFFF`) holds the main rounded workbench panel and cards; `paper-2` (`#F7F9FB`) differentiates secondary toolbars and right-side inspectors; `paper-3` (`#EDF1F7`) carries count pills and muted tracks.
- **Ink & Borders (`ink`, `muted`, `border`, `border-strong`, `row-rule`):** `#18202E` for primary text, `#59677B` for metadata and icons, `#DDE3EB` for structural hairlines, and `#EEF0F3` for subtle row dividers.
- **Accent (`accent`, `accent-strong`, `selected`, `nav-current`):** `#135FCE` drives active indicators, focus rings, and selected left-edge warp bars; `#124EA8` keeps 4.5:1+ contrast on `#E6EFFF` (`selected`) and `#DFEBFF` (`nav-current`).
- **Status (`success`, `warn`, `danger`):** Tinted soft background + dark foreground pairs for badges and alerts.

## Typography (EN & JA Parity)

Both English and Japanese use clean sans-serif typography paired with `IBM Plex Mono` for skill names, paths, SHAs, and tabular counts.

- **EN (`html[lang="en"]`):** `Inter` — 18px/600 page titles (`-0.02em`), 13px nav/buttons/body, 12px table summaries, 10.5px uppercase mono section labels (`+0.09em`).
- **JA (`html[lang="ja"]`):** `Hiragino Sans` / `Noto Sans JP` — optically calibrated so CJK text never feels oversized or heavy: 16px/600 page titles (`-0.005em`), 12.5px nav/buttons/body (`font-weight: 400`, `line-height: 1.68`), 11.5px table summaries, and 10.5px non-uppercase section labels (`+0.05em`).

## Layout & Unified Chrome

Every route renders inside the same `WorkbenchShell`:

- **Sidebar (`236px`):** Brand lockup (`24px` WovenS + `16px` sans-serif), catalog badge (`32px`), scrollable Workspace navigation (Global skills, External, Drafts, Projects, Remote) + Project decks (always populated from `WorkbenchMetadata`), and a **docked `SidebarBottomBar`** (compact projection strip with an `8px` loom bar + 4-icon utility bar: Projected targets popover, Maintenance popover, 1-click EN/JA toggle, and Settings).
- **Header (`56px`, 1 row):** Consistent across all routes — menu trigger (`< 1080px`), page title + optional pill count badge on the left; bordered search field (`⌘K` + search icon always visible) and `32px` actions on the right.
- **Toolbar (`46px`) & Inspector (`368px`):** Secondary filter pills / tabs sit in a `#F7F9FB` strip below the header; detail inspectors live inside the workbench surface with a `1px` hairline left border and `#F7F9FB` surface.
- **Responsive breakpoints:**
  - `>= 1080px`: Persistent `236px` sidebar + right `368px` inspector.
  - `768px – 1079px` (Tablet / Narrow desktop): Sidebar collapses into header `≡` drawer; inspector docks cleanly below the list.
  - `< 768px` (Mobile): `48px` compact header, 5-tab `MobileTabBar` (Skills, External, Projects, Remote, Settings), left navigation drawer reusing the full `Sidebar`, and skill details presented in a bottom sheet modal.

## Do's and Don'ts

- Do consume tokens from `tokens.css` across all routes; never introduce per-route `:root` or heading-size overrides.
- Do keep `SidebarBottomBar` identical across every route so Settings, Projected targets, Maintenance, and Locale switching never appear or disappear on navigation.
- Do render skill names, SHAs, paths, and numeric counts in `IBM Plex Mono` with tabular numerals.
- Do keep touch targets comfortable via `@media (pointer: coarse)` while keeping desktop controls crisp at `32px` height.
