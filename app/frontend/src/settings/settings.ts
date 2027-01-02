/**
 * Web UI Settings — locale・External 表示既定・Pin をまとめて持つブラウザローカルな設定。
 * 永続化は単一 localStorage キー (`skill-loom.settings`) の JSON blob。
 * 旧 `external-sources-view-mode` は最初の読み込み時に blob へ移行して削除する。
 * storage は注入可能で、このモジュールは React なしで単体テストできる。
 */

export type UiLocale = "en" | "ja";
export type ExternalViewMode = "grid" | "list";
export type UiSettings = {
  locale: UiLocale;
  externalViewMode: ExternalViewMode;
  /** External 一覧で先頭に寄せる source。表示の好みなので Catalog ではなく端末に持つ。 */
  pinnedSources: string[];
};

export const SETTINGS_STORAGE_KEY = "skill-loom.settings";
export const LEGACY_VIEW_MODE_KEY = "external-sources-view-mode";

export const DEFAULT_SETTINGS: UiSettings = {
  locale: "en",
  externalViewMode: "grid",
  pinnedSources: [],
};

export interface SettingsStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const toLocale = (v: unknown): UiLocale | undefined =>
  v === "en" || v === "ja" ? v : undefined;
const toViewMode = (v: unknown): ExternalViewMode | undefined =>
  v === "grid" || v === "list" ? v : undefined;
const toStrings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

function readItem(storage: SettingsStorage, key: string): string | null {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

export function loadSettings(storage: SettingsStorage): UiSettings {
  let parsed: Record<string, unknown> = {};
  const raw = readItem(storage, SETTINGS_STORAGE_KEY);
  if (raw) {
    try {
      const json: unknown = JSON.parse(raw);
      if (json && typeof json === "object" && !Array.isArray(json)) {
        parsed = json as Record<string, unknown>;
      }
    } catch {
      /* 壊れた blob は無視して既定値へ */
    }
  }

  const legacy = readItem(storage, LEGACY_VIEW_MODE_KEY);

  const settings: UiSettings = {
    locale: toLocale(parsed.locale) ?? DEFAULT_SETTINGS.locale,
    externalViewMode:
      toViewMode(parsed.externalViewMode) ??
      toViewMode(legacy) ??
      DEFAULT_SETTINGS.externalViewMode,
    pinnedSources: toStrings(parsed.pinnedSources),
  };

  // 旧キーが残っていれば新 blob を書き戻してから削除し、二重管理を残さない。
  // 書き込めない環境では旧キーを残し、次回読み込み時に移行をやり直す。
  if (legacy !== null) {
    try {
      storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
      storage.removeItem(LEGACY_VIEW_MODE_KEY);
    } catch {
      /* ignore */
    }
  }
  return settings;
}

export function saveSettings(
  storage: SettingsStorage,
  settings: UiSettings
): void {
  try {
    storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    /* ignore */
  }
}

/**
 * External Sources の実効 view — URL ?view= があればそれが勝ち、
 * なければ Settings の既定値を使う。
 */
export function resolveExternalView(
  urlView: string | undefined,
  settings: UiSettings
): ExternalViewMode {
  return toViewMode(urlView) ?? settings.externalViewMode;
}

/**
 * Pin した source を先頭に寄せる。どちらの側も元の並び（名前順）を保つ。
 * 外した source の Pin は storage に残っていても、ここで一致しないだけで害はない。
 */
export function pinnedFirst<T extends { source: string }>(
  rows: T[],
  pinned: string[]
): T[] {
  const set = new Set(pinned);
  return [
    ...rows.filter((row) => set.has(row.source)),
    ...rows.filter((row) => !set.has(row.source)),
  ];
}

/* ======================================================================
 * メッセージカタログ — 依存を増やさない型付きマップ。
 * en が正本で全キーを持ち、ja は欠けたキーを en にフォールバックする。
 * ドメイン用語 (Catalog / Projection / Deck / global / tristate …) は
 * CONTEXT.md の語彙を保つため両ロケールで同じ表記を維持する。
 * ====================================================================== */

const en = {
  "tristate.active": "Active",
  "tristate.all": "All",
  "workspace.upstreamMissing": "Not found upstream",
  "tristate.archive": "Archive",
  "tristate.off": "Off",
  "api.invalidJson": "Invalid JSON response ({status})",
  "api.unexpectedResponse": "Unexpected non-JSON response ({status})",
  "projection.title": "Global projection",
  "projection.compact": "Projection",
  "projection.activeSkills": "Active skills",
  "projection.availability": "Available to local agents",
  "global.syncHelp": "Changes apply on Sync",
  "global.projectionStateHelp":
    "{state}. Actual links. Targets are shared; change the skill state and Sync to project.",
  "workspace.frontmatter": "Frontmatter",
  "workspace.noFrontmatter": "No frontmatter",
  "workspace.askCodex": "Ask Codex",
  "workspace.fork": "Fork",
  "workspace.resume": "Resume work",
  "workspace.editor": "Editor",
  "workspace.diff": "Diff",
  "workspace.preview": "Preview",
  "workspace.files": "{count} files",
  "workspace.conflicts": "{count} conflicts",
  "workspace.overline": "Skill · {kind}",
  "workspace.kind.custom": "Custom",
  "workspace.kind.external": "External",
  "workspace.kind.vendor": "Vendor",
  "workspace.kind.draft": "Draft",
  "workspace.kind.untracked": "Untracked",
  "project.claudeDocs": "Claude Code docs",
  "project.codexDocs": "Codex docs",
  "project.state.managed": "Managed",
  "project.state.drifted": "Locally modified",
  "project.state.unmanaged": "Unmanaged",
  "project.state.conflict": "Conflict",
  "project.state.unavailable": "Unavailable",
  "project.state.missing": "Missing",
  "project.action.add": "Add",
  "project.action.update": "Update",
  "project.action.remove": "Remove",
  "project.action.skip": "Skip",
  "project.reason.unsafe": "Unsafe skill path",
  "project.reason.conflict": "Conflicts with an unmanaged skill",
  "project.reason.unchanged": "Unchanged",
  "inspection.title": "Skill inspection (SkillSpector)",
  "inspection.dismiss": "Dismiss inspection results",
  "inspection.finding":
    "{skill}: {severity} {category}: {rule} ×{count} {example}",
  "inspection.none":
    "{skill}: no findings reported (this does not prove safety)",
  "inspection.incomplete":
    "{skill}: inspection incomplete [{status}]: files not inspected: {uninspected}, files partly inspected: {partial}. {details}",
  "inspection.report": "{skill} details: {path}",
  "inspection.notInstalled":
    "Not inspected: {skills}. SkillSpector {version} is not installed.",
  "inspection.versionMismatch":
    "Not inspected: {skills}. SkillSpector {version} is required, but {found} was found.",
  "inspection.timeout":
    "Not inspected: {skills}. No result within {seconds} seconds.",
  "inspection.missing": "Not inspected: {skills}. No installed copy found.",
  "inspection.failed":
    "Not inspected: {skills}. SkillSpector failed ({detail}).",
  "inspection.install": "Install:",
  "inspection.again": "Inspect again:",
  "inspection.osv":
    "The inspection sends dependency names and versions to OSV.dev unless SKILLSPECTOR_OSV_DB_PATH is set.",
  "api.searchFailed": "Search failed: {detail}",
  "api.ogpFailed": "Could not fetch repository metadata: {detail}",
  "api.diagnostic": "{detail}",
  "api.requestFailed": "Request failed ({status})",
  "api.updatesFound": "Update check complete: {count} skills have updates",
  "api.upToDate": "Update check complete: everything is up to date",
  "api.checkFailed": "Could not check {count} sources: {detail}",
  "api.updated": "Updated: {names}",
  "api.updateUnchanged": "Unchanged (CLI reported up to date): {names}",
  "api.updateFailedNames": "Failed to update: {names}",
  "api.updateCheckErrors": "Could not check for updates: {detail}",
  "api.updateComplete": "Update complete",
  "api.recheckFailed": "Could not recheck for updates: {detail}",
  "api.bulkOff": "Turned off all active skills ({count}): {names}",
  "api.confirm": "Please confirm",
  "api.confirmRestore": "Please confirm (skipping {count}: {names})",
  "api.restoredWithSkips":
    "Restored previous active set (skipped {count}: {names})",
  "api.draftInstalled":
    "Promoted and added to global skills: {names}{commitNote}",
  "api.draftPromoted": "Promoted drafts: {names}{commitNote}",
  "api.draftConflict":
    "Confirmation required: {names} are already registered or their destinations exist.",
  "api.replaced": "Replaced: {names}",
  "api.unignored": "Removed {count} skills from the ignore list",
  "api.installedGlobal":
    "Added external skills to global skills: {names}{commitNote}",
  "api.installedExternal": "Imported external skills: {names}{commitNote}",
  "api.addedToDeck": "Added to deck: {names} ({count} skills){commitNote}",
  "api.noChanges": "No changes",
  "api.projectionRestored": "Restored ({count}): {names}",
  "api.projectionInstalled": "Installed ({count}): {names}",
  "api.projectionArchived": "Archived ({count}): {names}",
  "api.projectionRemoved": "Turned off ({count}): {names}",
  "api.projectionWillArchive": "To archive ({count}): {names}",
  "api.projectionWillRestore": "To restore ({count}): {names}",
  "api.projectionWillInstall": "To install ({count}): {names}",
  "api.pickDrafts": "Select the drafts to promote",
  "api.pickUpdate": "Select a skill to update",
  "api.noUpdateTargets": "No skills to update",
  "api.pickRemove": "Select a skill to remove",
  "api.pickRemoveSource": "Select a source to remove",
  "api.noSkillFile": "No SKILL.md found",
  "api.pickImport": "Select the skills to import",
  "api.pickDeckImport": "Select the skills to add to the deck",
  "api.notCustom": "Not a custom skill: {names}",
  "api.notDeployed": "Cannot update a skill that is not deployed: {name}",
  "api.notActive": "Cannot update an inactive skill: {name}",
  "api.updateFailed": "Update failed: {detail}",
  "api.invalidSkillName": "Invalid skill name: {name}",
  "api.removeFailed": "Removal failed: {detail}",
  "api.sourceNotRegistered": "Source not registered: {source}",
  "api.removeSourceFailed": "Could not remove source: {detail}",
  "api.candidateFailed": "Could not fetch candidate skills: {detail}",
  "api.importFailed": "Import failed: {detail}",
  "api.deckImportFailed": "Could not add skills to deck: {detail}",
  "api.externalConflict":
    "A skill with the same name already exists. Archive the Custom skill to replace it, or fork or remove the existing skill: {names}",
  "sources.title": "External sources",
  "sources.counts": "{repositories} repositories, {skills} skills",
  "sources.fetchAll": "Fetch all",
  "sources.add": "Add source",
  "sources.all": "All {count}",
  "sources.updates": "Updates {count}",
  "sources.pinnedTab": "Pinned {count}",
  "sources.lastSync": "Last sync {time}",
  "sources.notFetched": "Not checked yet",
  "sources.repository": "Repository",
  "sources.skills": "Skills",
  "sources.status": "Status",
  "sources.action": "Action",
  "sources.imported": "{count} imported",
  "sources.pinned": "Pinned",
  "api.sourceUpToDate": "Up to date",
  "api.sourceCheckFailed": "Could not check for updates",
  "api.sourceUpdates": "Updates available: {count}",
  "sources.notChecked": "Not checked",
  "sources.pull": "Pull updates ({count})",
  "sources.browse": "Browse ({count})",
  "sources.detected": "Skill updates detected: {count}",
  "sources.fetched": "Fetched, no changes",
  "sources.pullFinished": "Update request finished",
  "sources.allSources": "All sources",
  "sources.recentSyncs": "Recent syncs",
  "sources.manualFetch": "Manual fetch",
  "sources.noSyncs": "No syncs yet. Fetch all to check upstream.",
  "sources.filter": "Filter sources",
  "sources.registered": "Registered repositories",
  "global.title": "Global skills",
  "global.catalogTitle": "Catalog",
  "global.counts": "{active} active, {archive} archive, {off} off",
  "global.sync": "Sync",
  "detail.overline": "External · {source}",
  "detail.global": "Global",
  "preview.sourceTitle": "Import external skills · {source}",
  "drafts.title": "Draft skills · draft {draft} · total {total}",
  "deck.title": "{deck} deck",
  "deck.installation": "Installation",
  // nav / chrome
  "nav.aria": "Sections",
  "nav.workspace": "Workspace",
  "nav.global": "Global skills",
  "nav.external": "External",
  "nav.drafts": "Drafts",
  "nav.decks": "Project decks",
  "nav.projects": "Projects",
  "nav.nodes": "Remote",
  "nav.newDeck": "+ Deck",
  "nav.mobile.global": "Skills",
  "nav.mobile.external": "External",
  "nav.mobile.projects": "Projects",
  "nav.mobile.nodes": "Remote",
  "nav.mobile.settings": "Settings",
  "nav.maintenance": "Maintenance",
  "nav.switchLanguage": "Switch language (EN / JA)",
  "nodes.title": "Remote",
  "nodes.subtitle": "Plane 1 Tailnet Hub and Plane 2 Read-Only Remote MCP",
  "nodes.tabs.aria": "Remote architecture planes",
  "nodes.tabs.plane1": "Plane 1 · Tailnet Nodes",
  "nodes.tabs.plane2": "Plane 2 · Remote MCP",
  "nodes.copy": "Copy",
  "nodes.copied": "Copied",
  "nodes.empty":
    "No nodes registered yet. Register a machine or run skill-loom connect register.",
  "nodes.kpi.registered": "Registered Nodes",
  "nodes.kpi.registeredSub": "{local} local · {remote} remote",
  "nodes.kpi.inSync": "In Sync",
  "nodes.kpi.verifiedSub": "SHA-256 verified",
  "nodes.kpi.drift": "Drift Protected",
  "nodes.kpi.noDrift": "No local drift",
  "nodes.kpi.guard": "Hub Guard",
  "nodes.kpi.guardSub": "All /api/* routes guarded",
  "nodes.plane1.heading": "Connected Machines & Runtimes",
  "nodes.plane1.desc":
    "Changing a node's Deck emits an SSE event so watching front PCs reconcile automatically.",
  "nodes.plane1.sseLive": "SSE Hub Live",
  "nodes.form.open": "+ Register Node",
  "nodes.form.name": "Node name",
  "nodes.form.kind": "Kind",
  "nodes.form.deck": "Assigned Deck",
  "nodes.form.register": "Register",
  "nodes.table.caption": "Registered Skill Loom remote nodes",
  "nodes.table.node": "Node",
  "nodes.table.kind": "Kind",
  "nodes.table.deck": "Assigned Deck",
  "nodes.table.deckAria": "Assigned deck for {node}",
  "nodes.table.revision": "Revision",
  "nodes.table.status": "Status",
  "nodes.status.synced": "Synced",
  "nodes.status.drift": "Drift ({count})",
  "nodes.status.error": "Error",
  "nodes.status.pending": "Awaiting sync",
  "nodes.inspector.aria": "Selected node details",
  "nodes.inspector.applied": "{count} skills applied",
  "nodes.inspector.unregister": "Unregister",
  "nodes.inspector.driftDetail":
    "Locally modified skills protected from overwrite: {skills}",
  "nodes.confirm.unregisterTitle": "Unregister node {node}?",
  "nodes.confirm.unregisterBody":
    "Removes the node registration from the Hub. Local skill files on that machine are left untouched.",
  "nodes.feedback.registered": "Registered node: {node}",
  "nodes.feedback.deckUpdated":
    "Assigned {node} to {deck} and pushed SSE update.",
  "nodes.feedback.unregistered": "Unregistered node: {node}",
  "nodes.mcp.surface": "Server Surface",
  "nodes.mcp.exposed": "Exposed Skills",
  "nodes.mcp.exposedDecks": "{count} decks allowlisted",
  "nodes.mcp.auth": "Auth & Discovery",
  "nodes.mcp.allowHeading": "Deck Allowlist (MY_SKILLS_MCP_DECKS)",
  "nodes.mcp.allowDesc":
    "Only explicitly allowlisted decks are exposed to remote agents (fail-closed). Toggles below update the launch command preview.",
  "nodes.mcp.toggleDeck": "Allow {deck} on Remote MCP",
  "nodes.mcp.draftsBlocked":
    "Unpromoted drafts and symlink escapes are blocked unconditionally (CWE-22).",
  "nodes.mcp.alwaysBlocked": "Always Blocked",
  "nodes.mcp.sepDesc": "Static SHA-256 skill manifests with subscribe: false.",
  "nodes.mcp.restDesc":
    "GET /v1/decks, /v1/skills, and /v1/blobs/:sha256 with XSS sandbox headers.",
  "nodes.mcp.snippetsHeading": "Client Connection Snippets",
  "nodes.mcp.snippetsDesc":
    "Ready-to-use configuration tailored to each agent client's protocol support.",
  "nodes.mcp.endpointLabel": "MCP Endpoint",
  "nodes.mcp.launchLabel": "Server Launch Command",
  "sources.updateBanner":
    "{count} skill updates available across {repos} repositories",
  "sources.showUpdatesOnly": "Show updates only",
  "projects.registerAction": "Register project",
  "nav.settings": "Settings",
  "nav.open": "Open navigation",
  "search.aria": "Search skills",
  "search.placeholder": "Search skills…",
  "search.repositories": "Filter repositories...",
  "search.skills": "Search skills…",
  "nav.projectedTargets": "Projected targets",
  "filter.placeholder": "Filter skills…",
  "common.skipToContent": "Skip to content",
  "common.loading": "Loading…",
  "common.processing": "Working…",
  "common.retry": "Retry",
  "api.missingEndpoint":
    "The running Skill Loom server does not have this API yet. Restart Skill Loom after updating, and open its public UI port.",
  "workbench.metadataFailed":
    "Could not compute sidebar counts and projected targets:",
  "common.cancel": "Cancel",
  "common.save": "Save",
  "common.delete": "Delete",
  "common.apply": "Apply",
  "common.create": "Create",
  "common.creating": "Creating…",
  "common.run": "Run",
  "common.selectAll": "Select all",
  "common.clearAll": "Clear all",
  "common.checking": "Checking…",
  "common.updating": "Updating…",
  "common.noMatches": "No matching skills",
  "toast.dismiss": "Dismiss",

  // error chrome
  "error.title": "Failed to load",
  "error.hint":
    "Open another screen from the nav, or reload the page. In development, make sure you opened the public URL printed at startup (Skill Loom UI), not the Vite internal port.",
  "error.routeTitle": "Something went wrong",
  "error.fallback": "An unexpected error occurred.",
  "error.notFound": "Not found",
  "error.notFoundMessage": "The requested page was not found.",

  // deck create form
  "deckForm.label": "New deck name",
  "deckForm.placeholder": "e.g. frontend deck name…",

  // external import form
  "import.aria": "Source for external skills",
  "import.placeholder": "owner/repo or GitHub URL…",
  "import.fetch": "Fetch candidates",
  "import.fetching": "Fetching…",

  // skills.sh discover
  "discover.title": "Discover on skills.sh",
  "discover.placeholder": "Search skills.sh…",
  "discover.empty": "No skills matched",

  // view toggle
  "view.aria": "View mode",
  "view.grid": "Grid",
  "view.list": "List",

  // custom updates panel
  "custom.newerSource": "Newer source ({count})",
  "custom.newerSourceBadge": "Newer source",
  "custom.updateAll": "Update all with updates ({count})",
  "custom.updateOne": "Update",
  "custom.diffNote": "SKILL.md matches. Other files have changes.",
  "custom.upToDate": "Up to date",
  "custom.upToDateBody": "Every custom skill matches its source.",

  // presets panel
  "preset.title": "Presets",
  "preset.selectAria": "Select a preset",
  "preset.none": "No saved presets",
  "preset.overwrite": "Overwrite",
  "preset.saveAs": "Save as new…",
  "preset.saveAsTitle": "Save as new preset",
  "preset.saveAsBody": "Snapshots the current Active set under a new name.",
  "preset.restoreLast": "Restore previous",
  "preset.deleteConfirm": "Delete preset “{name}”?",
  "preset.deleteBody":
    "Only the saved snapshot is removed. Current skills stay as they are.",
  "preset.deleteAction": "Delete preset",
  "preset.keep": "Keep preset",
  "preset.newName": "New preset name",
  "preset.newPlaceholder": "e.g. dev-and-writing…",
  "preset.applyNamed": "Apply preset “{name}”",
  "preset.applyLast": "Apply last active configuration",
  "preset.becomeActive": "become active",
  "preset.becomeArchive": "become archive",
  "preset.becomeOff": "become off",
  "preset.willInstall": "will be installed",
  "preset.restoreSkip": "restore skipped",
  "preset.unresolved": "unresolved",
  "preset.noChanges": "No changes",

  // busy status lines (ActionStatus)
  "status.checkSource": "Checking for source updates…",
  "status.updatingSkills": "Updating skills…",
  "status.bulkOff": "Turning off all active skills…",
  "status.applying": "Applying changes…",
  "status.fetchCandidates": "Fetching external skill candidates…",
  "status.preset": "Running preset operation…",
  "status.addingSelected": "Adding selected skills…",
  "status.checkSources": "Checking external sources for updates…",
  "status.updateSources": "Updating all skills with updates…",
  "status.updateSource": "Updating this source…",
  "status.updateSkill": "Updating skill…",
  "status.removing": "Removing from management…",
  "status.installing": "Installing skill…",
  "status.applyingGlobal": "Applying global on/off…",
  "status.draftOp": "Running draft operation…",
  "status.deckApply": "Applying deck changes…",
  "status.restoreAll": "Restoring all tracked skills…",

  // global page
  "global.catalogOverline": "Catalog · candidates",
  "global.projectionOverline": "Projection · tristate",
  "global.catalogSub": "Add external skills",
  "global.backToGlobal": "Back to global",
  "global.addSkills": "Add skills",
  "global.checkUpdates": "Check custom updates",
  "global.checkExternalUpdates": "Check external updates",
  "global.restoreAll": "Restore all",
  "global.restoreAllConfirm": "Restore all tracked skills?",

  // add skills dialog
  "addSkills.body":
    "Search skills.sh or enter a GitHub repository to fetch Skill candidates. Nothing is installed until you pick them on the next screen.",
  "addSkills.orRepo": "Or enter owner/repo or a GitHub URL",
  "addSkills.hint": "e.g. anthropics/skills or https://github.com/owner/repo",

  // external preview page
  "preview.title": "External skills",
  "preview.noSource": "No source specified",
  "preview.overline": "Catalog · external preview",
  "preview.backToCatalog": "Back to catalog",
  "preview.addDeckOnly": "Add to deck only",
  "preview.installAdd": "Install and add",
  "preview.installGlobal": "Install and add to global",
  "preview.installed": "Installed · {state}",
  "install.failed": "The import failed.",
  "install.failedNext":
    "Your selection is kept. Check your connection and the source, then retry.",
  "install.failedDetails": "Error details",
  "install.justImported": "Just imported",
  "install.nothingNew":
    "Nothing new was added. The selected skills were already installed.",

  // external sources page
  "sources.overline": "Catalog · external sources",
  "sources.checkAll": "Check all for updates",
  "sources.updateAll": "Update all with updates ({count})",
  "sources.empty": "No external sources yet. Add one from “Add skills”.",
  "sources.pin": "Pin {source} to the top",
  "sources.unpin": "Unpin {source}",

  // external source detail page
  "detail.back": "Back to sources",
  "detail.openGithub": "Opens in a new tab",
  "detail.updateAll": "Update all in this source ({count})",
  "detail.allGlobalOn": "All global on",
  "detail.hasUpdate": "Update available",
  "detail.updateOne": "Update",
  "detail.removeConfirm":
    "Remove from management? Applies to global remove, skills.lock.json, and project-decks.",
  "detail.removeTitle": "Remove “{name}” from management?",
  "detail.removeSource": "Remove this source",
  "detail.removeSourceTitle": "Remove “{source}” from management?",
  "detail.removeSourceConfirm":
    "Every skill from this source is removed: global remove, skills.lock.json, and project-decks.",
  "detail.removeSourceSkills": "Skills to remove",
  "detail.removeSourceDecks": "Project decks affected",
  "detail.removeSourceVendor": "Vendor skills kept",
  "detail.remove": "Remove from management",
  "detail.available": "Available to install",
  "detail.installSelected": "Install selected",
  "replace.title": "Approval needed ({count})",
  "replace.body":
    "An existing skill already uses these names. Choose which one to keep for each selected skill. State (Active/Archive) and deck membership carry over.",
  "replace.keep": "Keep existing",
  "replace.replace": "Replace",
  "replace.existing": "Existing",
  "replace.incoming": "Incoming",
  "replace.unknownSource": "Unknown (outside Inventory)",
  "replace.customSource":
    "Custom (archived; removed from the Catalog on replace)",
  "replace.decks": "decks: {count}",
  "replace.submit": "Apply choices",

  // drafts page
  "drafts.overline": "Catalog · drafts",
  "drafts.help":
    "Promoting a draft performs official placement and lock registration. Adding to global also applies to ~/.agents/skills.",
  "drafts.confirmOverwrite":
    "The selected drafts are already registered or their destination already exists. Continue only if you want to overwrite.",
  "drafts.promoteForce": "Overwrite and promote",
  "drafts.installForce": "Overwrite and add to global",
  "drafts.promote": "Promote draft",
  "drafts.install": "Promote and add to global",

  // project deck page
  "deck.copy": "Copy commands",
  "deck.copied": "Copied",
  "deck.showOnly": "Show deck only",
  "deck.save": "Save deck",
  "deck.apply": "Apply this deck",
  "deck.addGlobal": "Add to global",

  // settings page
  "settings.title": "Settings",
  "settings.overline": "Web UI · settings",
  "settings.sub": "UI preferences saved in this browser",
  "settings.appearance": "Display & locale",
  "settings.language": "Language",
  "settings.languageHelp": "Language for Web UI text. Applies immediately.",
  "settings.viewDefault": "External default view",
  "settings.viewHelp": "Used when the URL has no view parameter.",
  "settings.catalogGroup": "Catalog & targets",
  "settings.activeCatalog": "Active catalog",
  "settings.maintenanceGroup": "Maintenance",
  "settings.maintenanceTitle": "Catalog maintenance",
  "settings.maintenanceHelp":
    "Check custom skills and external sources for updates, or restore all tracked skills.",
} as const;

export type MessageKey = keyof typeof en;

export type MessageCatalog = Partial<Record<MessageKey, string>>;

const ja: MessageCatalog = {
  "tristate.active": "有効",
  "tristate.all": "すべて",
  "workspace.upstreamMissing": "上流で見つかりません",
  "tristate.archive": "アーカイブ",
  "tristate.off": "無効",
  "api.invalidJson": "無効な JSON レスポンスです（{status}）",
  "api.unexpectedResponse": "JSON ではないレスポンスを受信しました（{status}）",
  "projection.title": "グローバル投影",
  "projection.compact": "グローバル投影",
  "projection.activeSkills": "有効なスキル",
  "projection.availability": "ローカルエージェントが利用可能",
  "global.syncHelp": "変更は「同期」で反映",
  "global.projectionStateHelp":
    "{state}。実際のリンク状態です。投影先は共有され、状態の変更は「同期」で反映します。",
  "workspace.frontmatter": "フロントマター",
  "workspace.noFrontmatter": "フロントマターがありません",
  "workspace.askCodex": "Codex に聞く",
  "workspace.fork": "フォーク",
  "workspace.resume": "作業を再開",
  "workspace.editor": "エディター",
  "workspace.diff": "差分",
  "workspace.preview": "プレビュー",
  "workspace.files": "ファイル {count} 件",
  "workspace.conflicts": "競合 {count} 件",
  "workspace.overline": "スキル · {kind}",
  "workspace.kind.custom": "カスタム",
  "workspace.kind.external": "外部",
  "workspace.kind.vendor": "ベンダー",
  "workspace.kind.draft": "下書き",
  "workspace.kind.untracked": "管理対象外",
  "project.claudeDocs": "Claude Code のドキュメント",
  "project.codexDocs": "Codex のドキュメント",
  "project.state.managed": "管理対象",
  "project.state.drifted": "ローカル変更あり",
  "project.state.unmanaged": "管理対象外",
  "project.state.conflict": "競合",
  "project.state.unavailable": "取得不可",
  "project.state.missing": "見つかりません",
  "project.action.add": "追加",
  "project.action.update": "更新",
  "project.action.remove": "削除",
  "project.action.skip": "スキップ",
  "project.reason.unsafe": "安全でないスキルのパス",
  "project.reason.conflict": "管理対象外のスキルと競合",
  "project.reason.unchanged": "変更なし",
  "inspection.title": "スキルの検査（SkillSpector）",
  "inspection.dismiss": "検査結果を閉じる",
  "inspection.finding":
    "{skill}: {severity} {category}: {rule} ×{count} {example}",
  "inspection.none":
    "{skill}: 指摘は報告されていません（安全の証明ではありません）",
  "inspection.incomplete":
    "{skill}: 検査しきれていません [{status}]: 未検査のファイル {uninspected} 件、一部だけ検査したファイル {partial} 件。{details}",
  "inspection.report": "{skill} の詳細: {path}",
  "inspection.notInstalled":
    "検査していません: {skills}。SkillSpector {version} が入っていません。",
  "inspection.versionMismatch":
    "検査していません: {skills}。SkillSpector {version} が必要ですが、{found} が見つかりました。",
  "inspection.timeout":
    "検査していません: {skills}。{seconds} 秒以内に結果が出ませんでした。",
  "inspection.missing":
    "検査していません: {skills}。導入された実体が見つかりません。",
  "inspection.failed":
    "検査していません: {skills}。SkillSpector が失敗しました（{detail}）。",
  "inspection.install": "導入:",
  "inspection.again": "再検査:",
  "inspection.osv":
    "検査では、依存パッケージの名前と版を OSV.dev に送ります（SKILLSPECTOR_OSV_DB_PATH を設定したときを除く）。",
  "api.searchFailed": "検索に失敗しました: {detail}",
  "api.ogpFailed": "リポジトリの情報を取得できませんでした: {detail}",
  "api.diagnostic": "{detail}",
  "api.requestFailed": "リクエストに失敗しました（{status}）",
  "api.updatesFound": "更新確認完了: {count} 件のスキルに更新があります",
  "api.upToDate": "更新確認完了: すべて最新です",
  "api.checkFailed": "{count} 件のソースの確認に失敗しました: {detail}",
  "api.updated": "更新済み: {names}",
  "api.updateUnchanged": "未反映（CLI では最新）: {names}",
  "api.updateFailedNames": "更新失敗: {names}",
  "api.updateCheckErrors": "更新確認に失敗しました: {detail}",
  "api.updateComplete": "更新完了",
  "api.recheckFailed": "再確認に失敗しました: {detail}",
  "api.bulkOff": "すべての有効なスキルを無効化しました（{count} 件）: {names}",
  "api.confirm": "確認してください",
  "api.confirmRestore": "確認してください（{count} 件をスキップ: {names}）",
  "api.restoredWithSkips":
    "直前の有効構成を復元しました（{count} 件をスキップ: {names}）",
  "api.draftInstalled":
    "下書きを正式登録してグローバルに追加しました: {names}{commitNote}",
  "api.draftPromoted": "下書きを正式登録しました: {names}{commitNote}",
  "api.draftConflict":
    "確認が必要です: {names} は既に登録済みか、配置先が存在します。",
  "api.replaced": "置き換え: {names}",
  "api.unignored": "{count} 件のスキルを無視リストから外しました",
  "api.installedGlobal":
    "外部スキルをグローバルに追加しました: {names}{commitNote}",
  "api.installedExternal": "外部スキルを取り込みました: {names}{commitNote}",
  "api.addedToDeck": "デッキに追加しました: {names}（{count} 件）{commitNote}",
  "api.noChanges": "変更がありません",
  "api.projectionRestored": "復元しました（{count} 件）: {names}",
  "api.projectionInstalled": "インストールしました（{count} 件）: {names}",
  "api.projectionArchived": "アーカイブしました（{count} 件）: {names}",
  "api.projectionRemoved": "無効化しました（{count} 件）: {names}",
  "api.projectionWillArchive": "アーカイブ対象（{count} 件）: {names}",
  "api.projectionWillRestore": "復元対象（{count} 件）: {names}",
  "api.projectionWillInstall": "インストール対象（{count} 件）: {names}",
  "api.pickDrafts": "正式登録する下書きを選択してください",
  "api.pickUpdate": "更新するスキルを選択してください",
  "api.noUpdateTargets": "更新対象のスキルはありません",
  "api.pickRemove": "管理から外すスキルを選択してください",
  "api.pickRemoveSource": "管理から外すソースを選択してください",
  "api.noSkillFile": "SKILL.md が見つかりませんでした",
  "api.pickImport": "取り込むスキルを選択してください",
  "api.pickDeckImport": "デッキに追加するスキルを選択してください",
  "api.notCustom": "カスタムスキルではありません: {names}",
  "api.notDeployed": "展開されていないため更新できません: {name}",
  "api.notActive": "有効でないため更新できません: {name}",
  "api.updateFailed": "更新に失敗しました: {detail}",
  "api.invalidSkillName": "無効なスキル名です: {name}",
  "api.removeFailed": "削除に失敗しました: {detail}",
  "api.sourceNotRegistered": "登録されていないソースです: {source}",
  "api.removeSourceFailed": "ソースの削除に失敗しました: {detail}",
  "api.candidateFailed": "候補のスキルを取得できませんでした: {detail}",
  "api.importFailed": "取り込みに失敗しました: {detail}",
  "api.deckImportFailed": "デッキにスキルを追加できませんでした: {detail}",
  "api.externalConflict":
    "同名のスキルが既に存在します。Custom スキルはアーカイブすると置き換えられます。それ以外は既存のスキルをフォークするか、管理から外してください: {names}",
  "sources.title": "外部ソース",
  "sources.counts": "リポジトリ {repositories} 件、スキル {skills} 件",
  "sources.fetchAll": "すべて確認",
  "sources.add": "ソースを追加",
  "sources.all": "すべて {count}",
  "sources.updates": "更新あり {count}",
  "sources.pinnedTab": "固定済み {count}",
  "sources.lastSync": "最終確認 {time}",
  "sources.notFetched": "未確認",
  "sources.repository": "リポジトリ",
  "sources.skills": "スキル",
  "sources.status": "状態",
  "sources.action": "操作",
  "sources.imported": "登録済み {count} 件",
  "sources.pinned": "固定済み",
  "api.sourceUpToDate": "最新",
  "api.sourceCheckFailed": "更新を確認できませんでした",
  "api.sourceUpdates": "更新可能: {count} 件",
  "sources.notChecked": "未確認",
  "sources.pull": "更新する（{count} 件）",
  "sources.browse": "表示（{count} 件）",
  "sources.detected": "スキルの更新を検出: {count} 件",
  "sources.fetched": "確認済み、変更なし",
  "sources.pullFinished": "更新処理が終了しました",
  "sources.allSources": "すべてのソース",
  "sources.recentSyncs": "最近の同期",
  "sources.manualFetch": "手動確認",
  "sources.noSyncs":
    "同期はまだありません。「すべて確認」で上流を確認できます。",
  "sources.filter": "ソースの絞り込み",
  "sources.registered": "登録済みリポジトリ",
  "global.title": "グローバルスキル",
  "global.catalogTitle": "カタログ",
  "global.counts": "有効 {active} 件、アーカイブ {archive} 件、無効 {off} 件",
  "global.sync": "同期",
  "detail.overline": "外部ソース · {source}",
  "detail.global": "グローバル",
  "preview.sourceTitle": "外部スキルを取り込む · {source}",
  "drafts.title": "下書きスキル · 下書き {draft} 件 · 全 {total} 件",
  "deck.title": "{deck} デッキ",
  "deck.installation": "インストール",
  "nav.aria": "セクション",
  "nav.workspace": "ワークスペース",
  "nav.global": "グローバルスキル",
  "nav.external": "外部ソース",
  "nav.drafts": "下書き",
  "nav.decks": "プロジェクトデッキ",
  "nav.projects": "プロジェクト",
  "nav.nodes": "リモート",
  "nav.newDeck": "＋ デッキ",
  "nav.mobile.global": "スキル",
  "nav.mobile.external": "外部",
  "nav.mobile.projects": "プロジェクト",
  "nav.mobile.nodes": "リモート",
  "nav.mobile.settings": "設定",
  "nav.maintenance": "メンテナンス",
  "nav.switchLanguage": "言語を切り替え（EN / JA）",
  "nodes.title": "リモート",
  "nodes.subtitle": "Plane 1 Tailnet Hub と Plane 2 読み取り専用 Remote MCP",
  "nodes.tabs.aria": "リモート管理プレーン",
  "nodes.tabs.plane1": "Plane 1 · Tailnet ノード",
  "nodes.tabs.plane2": "Plane 2 · Remote MCP",
  "nodes.copy": "コピー",
  "nodes.copied": "コピー済み",
  "nodes.empty":
    "登録済みノードがありません。ノードを登録するか skill-loom connect register を実行してください。",
  "nodes.kpi.registered": "登録ノード",
  "nodes.kpi.registeredSub": "ローカル {local} · リモート {remote}",
  "nodes.kpi.inSync": "同期済み",
  "nodes.kpi.verifiedSub": "SHA-256 検証済み",
  "nodes.kpi.drift": "Drift 保護",
  "nodes.kpi.noDrift": "ローカル差分なし",
  "nodes.kpi.guard": "Hub 認証",
  "nodes.kpi.guardSub": "全 /api/* を保護",
  "nodes.plane1.heading": "接続マシン・ランタイム",
  "nodes.plane1.desc":
    "Deck を切り替えると SSE イベントが配信され、watch 中のフロント PC が自動で差分同期します。",
  "nodes.plane1.sseLive": "SSE Hub 稼働中",
  "nodes.form.open": "＋ ノード登録",
  "nodes.form.name": "ノード名",
  "nodes.form.kind": "種別",
  "nodes.form.deck": "割当 Deck",
  "nodes.form.register": "登録",
  "nodes.table.caption": "登録済み Skill Loom リモートノード一覧",
  "nodes.table.node": "ノード",
  "nodes.table.kind": "種別",
  "nodes.table.deck": "割当 Deck",
  "nodes.table.deckAria": "{node} の割当 Deck",
  "nodes.table.revision": "リビジョン",
  "nodes.table.status": "ステータス",
  "nodes.status.synced": "同期済み",
  "nodes.status.drift": "Drift ({count})",
  "nodes.status.error": "エラー",
  "nodes.status.pending": "同期待ち",
  "nodes.inspector.aria": "選択中ノードの詳細",
  "nodes.inspector.applied": "{count} スキル適用済み",
  "nodes.inspector.unregister": "登録解除",
  "nodes.inspector.driftDetail": "ローカル改変を保護中のスキル: {skills}",
  "nodes.confirm.unregisterTitle": "ノード {node} の登録を解除しますか？",
  "nodes.confirm.unregisterBody":
    "Hub からノード登録のみを削除します。端末上のスキルファイルは削除されません。",
  "nodes.feedback.registered": "ノードを登録しました: {node}",
  "nodes.feedback.deckUpdated":
    "{node} を {deck} へ切り替え、SSE 通知を送信しました。",
  "nodes.feedback.unregistered": "ノード登録を解除しました: {node}",
  "nodes.mcp.surface": "公開サーフェス",
  "nodes.mcp.exposed": "公開スキル数",
  "nodes.mcp.exposedDecks": "{count} Deck を許可中",
  "nodes.mcp.auth": "認証・ディスカバリ",
  "nodes.mcp.allowHeading": "公開許可 Deck (MY_SKILLS_MCP_DECKS)",
  "nodes.mcp.allowDesc":
    "明示的に許可した Deck のみ外部エージェントへ公開されます（fail-closed）。下のトグルで起動コマンドのプレビューを切り替えます。",
  "nodes.mcp.toggleDeck": "{deck} を Remote MCP へ公開",
  "nodes.mcp.draftsBlocked":
    "未昇格の下書きと symlink 逸脱は常にブロックされます（CWE-22）。",
  "nodes.mcp.alwaysBlocked": "常時ブロック",
  "nodes.mcp.sepDesc":
    "SHA-256 付きの静的マニフェスト配信（subscribe: false 固定）。",
  "nodes.mcp.restDesc":
    "GET /v1/decks・/v1/skills・/v1/blobs/:sha256（XSS sandbox ヘッダ付与）。",
  "nodes.mcp.snippetsHeading": "クライアント接続スニペット",
  "nodes.mcp.snippetsDesc":
    "各エージェントの対応プロトコルに合わせた接続設定をコピーできます。",
  "nodes.mcp.endpointLabel": "MCP エンドポイント",
  "nodes.mcp.launchLabel": "サーバー起動コマンド",
  "sources.updateBanner":
    "{count} 件のスキル更新があります（{repos} リポジトリ）",
  "sources.showUpdatesOnly": "更新ありだけ表示",
  "projects.registerAction": "プロジェクトを登録",
  "nav.settings": "設定",
  "nav.open": "ナビゲーションを開く",
  "search.aria": "スキルを検索",
  "search.placeholder": "スキルを検索…",
  "search.repositories": "リポジトリを絞り込み…",
  "search.skills": "スキルを絞り込み…",
  "nav.projectedTargets": "投影先",
  "filter.placeholder": "スキルを絞り込む…",
  "common.skipToContent": "本文へスキップ",
  "common.loading": "読み込み中…",
  "common.processing": "処理中…",
  "common.retry": "再試行",
  "api.missingEndpoint":
    "起動中の Skill Loom サーバーにこの API がまだありません。更新後に Skill Loom を再起動し、公開 UI のポートで開いてください。",
  "workbench.metadataFailed": "サイドバーの件数と投影先を集計できませんでした:",
  "common.cancel": "キャンセル",
  "common.save": "保存",
  "common.delete": "削除",
  "common.apply": "適用",
  "common.create": "作成",
  "common.creating": "作成中…",
  "common.run": "実行",
  "common.selectAll": "すべて選択",
  "common.clearAll": "すべて解除",
  "common.checking": "確認中…",
  "common.updating": "更新中…",
  "common.noMatches": "一致するスキルがありません",
  "toast.dismiss": "閉じる",

  "error.title": "読み込みに失敗しました",
  "error.hint":
    "ナビから別の画面へ移動するか、ページを再読み込みしてください。開発時は Vite の内部ポートではなく、起動ログの公開 URL（Skill Loom UI）を開いているか確認してください。",
  "error.routeTitle": "問題が発生しました",
  "error.fallback": "予期しないエラーが発生しました。",
  "error.notFound": "ページが見つかりません",
  "error.notFoundMessage": "指定されたページが見つかりませんでした。",

  "deckForm.label": "新しいデッキの名前",
  "deckForm.placeholder": "例: frontend",

  "import.aria": "外部スキルの追加元",
  "import.placeholder": "owner/repo または GitHub URL…",
  "import.fetch": "候補を取得",
  "import.fetching": "取得中…",

  "discover.title": "skills.sh で探す",
  "discover.placeholder": "skills.sh を検索…",
  "discover.empty": "一致するスキルがありません",

  "view.aria": "表示モード",
  "view.grid": "グリッド",
  "view.list": "リスト",

  "custom.newerSource": "正本が新しい ({count})",
  "custom.newerSourceBadge": "正本が新しい",
  "custom.updateAll": "更新があるスキルをすべて更新（{count} 件）",
  "custom.updateOne": "更新する",
  "custom.diffNote": "SKILL.md は一致。他ファイルに差分があります。",
  "custom.upToDate": "最新です",
  "custom.upToDateBody": "すべてのカスタムスキルがソースと一致しています。",

  "preset.title": "プリセット",
  "preset.selectAria": "プリセットを選択",
  "preset.none": "保存済みプリセットなし",
  "preset.overwrite": "上書き保存",
  "preset.saveAs": "別名で保存…",
  "preset.saveAsTitle": "新しいプリセットとして保存",
  "preset.saveAsBody": "現在の有効構成に名前を付けて保存します。",
  "preset.restoreLast": "直前に戻す",
  "preset.deleteConfirm": "プリセット “{name}” を削除しますか？",
  "preset.deleteBody":
    "保存済みのスナップショットだけを削除します。現在のスキル構成はそのままです。",
  "preset.deleteAction": "プリセットを削除",
  "preset.keep": "残す",
  "preset.newName": "新しいプリセット名",
  "preset.newPlaceholder": "例: 開発・執筆 などの名前…",
  "preset.applyNamed": "プリセット “{name}” を適用",
  "preset.applyLast": "直前の有効構成を適用",
  "preset.becomeActive": "有効になります",
  "preset.becomeArchive": "アーカイブされます",
  "preset.becomeOff": "無効になります",
  "preset.willInstall": "インストールされます",
  "preset.restoreSkip": "復元スキップ",
  "preset.unresolved": "解決できないスキル",
  "preset.noChanges": "変更はありません",

  "status.checkSource": "正本の更新を確認しています…",
  "status.updatingSkills": "スキルを更新しています…",
  "status.bulkOff": "アクティブなスキルをすべてオフにしています…",
  "status.applying": "変更を反映しています…",
  "status.fetchCandidates": "外部スキルの候補を取得しています…",
  "status.preset": "プリセット操作を実行しています…",
  "status.addingSelected": "選択したスキルを追加しています…",
  "status.checkSources": "外部ソースの更新を確認しています…",
  "status.updateSources": "更新があるスキルを一括更新しています…",
  "status.updateSource": "このソースを一括更新しています…",
  "status.updateSkill": "スキルを更新しています…",
  "status.removing": "管理から外しています…",
  "status.installing": "スキルをインストールしています…",
  "status.applyingGlobal": "グローバルの有効・無効を反映しています…",
  "status.draftOp": "下書きを処理しています…",
  "status.deckApply": "デッキの変更を反映しています…",
  "status.restoreAll": "すべてのスキルを復元しています…",

  "global.catalogOverline": "カタログ · 追加候補",
  "global.projectionOverline": "投影 · 有効／無効／アーカイブ",
  "global.catalogSub": "外部スキルの追加",
  "global.backToGlobal": "グローバルスキルに戻る",
  "global.addSkills": "スキルを追加",
  "addSkills.body":
    "skills.sh で探すか、GitHub リポジトリを指定してスキルの候補を取得します。候補を選ぶまでインストールされません。",
  "addSkills.orRepo": "または owner/repo・GitHub URL を入力",
  "addSkills.hint":
    "例: anthropics/skills または https://github.com/owner/repo",
  "global.checkUpdates": "カスタム更新を確認",
  "global.checkExternalUpdates": "外部ソースの更新を確認",
  "global.restoreAll": "すべて復元",
  "global.restoreAllConfirm": "トラック中のスキルをすべて復元しますか?",

  "preview.title": "外部スキル",
  "preview.noSource": "ソースが指定されていません",
  "preview.overline": "カタログ · 外部スキルのプレビュー",
  "preview.backToCatalog": "カタログに戻る",
  "preview.addDeckOnly": "デッキにだけ追加",
  "preview.installAdd": "インストールして追加",
  "preview.installGlobal": "グローバルにインストール",
  "preview.installed": "導入済み · {state}",

  "install.failed": "取り込みに失敗しました。",
  "install.failedNext":
    "選択はそのまま残っています。通信の状態と取り込み元を確かめて、再試行してください。",
  "install.failedDetails": "エラーの詳細",
  "install.justImported": "今回追加",
  "install.nothingNew":
    "新しく追加したスキルはありません。選んだスキルは導入済みでした。",

  "sources.overline": "カタログ · 外部ソース",
  "sources.checkAll": "すべて更新を確認",
  "sources.updateAll": "更新があるスキルをすべて更新（{count} 件）",
  "sources.empty": "外部ソースがありません。「ソースを追加」から追加できます。",
  "sources.pin": "{source} を先頭に固定",
  "sources.unpin": "{source} の固定を解除",

  "detail.back": "外部ソースに戻る",
  "detail.openGithub": "新しいタブで開く",
  "detail.updateAll": "このソースのスキルをすべて更新（{count} 件）",
  "detail.allGlobalOn": "すべてグローバルで有効化",
  "detail.hasUpdate": "更新あり",
  "detail.updateOne": "更新する",
  "detail.removeConfirm":
    "管理から外しますか？ グローバル環境、skills.lock.json、project-decks に反映されます。",
  "detail.removeTitle": "“{name}” を管理から外しますか？",
  "detail.removeSource": "このソースを管理から外す",
  "detail.removeSourceTitle": "“{source}” を管理から外しますか？",
  "detail.removeSourceConfirm":
    "このソースのすべてのスキルを管理から外します。グローバル環境、skills.lock.json、project-decks に反映されます。",
  "detail.removeSourceSkills": "管理から外すスキル",
  "detail.removeSourceDecks": "影響を受けるプロジェクトデッキ",
  "detail.removeSourceVendor": "保持されるベンダースキル",
  "detail.remove": "管理から外す",
  "detail.available": "インストール可能",
  "detail.installSelected": "選択したスキルをインストール",
  "replace.title": "承認が必要 ({count})",
  "replace.body":
    "同名のスキルが既にあります。スキルごとに残す方を選んでください。有効・アーカイブの状態とデッキの所属は引き継がれます。",
  "replace.keep": "既存を残す",
  "replace.replace": "置き換える",
  "replace.existing": "既存",
  "replace.incoming": "取り込み側",
  "replace.unknownSource": "不明（管理対象外）",
  "replace.customSource":
    "Custom（アーカイブ中。置き換えるとカタログから外れる）",
  "replace.decks": "デッキ {count} 件",
  "replace.submit": "選択を反映して取り込む",

  "drafts.overline": "カタログ · 下書き",
  "drafts.help":
    "下書きを正式登録すると、所定の場所に配置され、skills.lock.json に登録されます。グローバルに追加すると ~/.agents/skills にも反映されます。",
  "drafts.confirmOverwrite":
    "選択した下書きは既に登録済みか、配置先が存在します。上書きする場合だけ続行してください。",
  "drafts.promoteForce": "上書きして正式登録",
  "drafts.installForce": "上書きしてグローバルに追加",
  "drafts.promote": "正式登録",
  "drafts.install": "正式登録してグローバルに追加",

  "deck.copy": "コマンドをコピー",
  "deck.copied": "コピーしました",
  "deck.showOnly": "デッキだけ表示",
  "deck.save": "デッキを保存",
  "deck.apply": "このデッキを適用",
  "deck.addGlobal": "グローバルに追加",

  "settings.title": "設定",
  "settings.overline": "設定",
  "settings.sub": "このブラウザに保存される UI 設定",
  "settings.appearance": "表示・ローカライズ",
  "settings.language": "表示言語",
  "settings.languageHelp":
    "画面のテキストとタイポグラフィ設定に即座に反映されます。",
  "settings.viewDefault": "外部ソースの既定表示",
  "settings.viewHelp":
    "URL で表示形式（view）を指定していない場合に使われます。",
  "settings.catalogGroup": "カタログ・投影先",
  "settings.activeCatalog": "アクティブカタログ",
  "settings.maintenanceGroup": "メンテナンス",
  "settings.maintenanceTitle": "カタログ一括操作",
  "settings.maintenanceHelp":
    "カスタムスキル・外部ソースの更新チェックや、トラック中スキルの復元を実行します。",
};

export const MESSAGES: Record<UiLocale, MessageCatalog> = { en, ja };

export type MessageParams = Record<string, string | number>;

function isDev(): boolean {
  const viteDev = import.meta.env?.DEV;
  if (typeof viteDev === "boolean") return viteDev;
  return (
    typeof process === "undefined" || process.env?.NODE_ENV !== "production"
  );
}

/**
 * アクティブ locale で key を解決する。ja に無いキーは en にフォールバックし、
 * en にも無ければキー文字列を返す。欠けているキーは開発時に console.warn する。
 */
export function translate(
  locale: UiLocale,
  key: MessageKey,
  params?: MessageParams,
  catalogs: Record<UiLocale, MessageCatalog> = MESSAGES
): string {
  const localized = catalogs[locale]?.[key];
  if (isDev() && localized === undefined) {
    console.warn(
      `[skill-loom] missing translation: locale="${locale}" key="${key}"`
    );
  }
  const template = localized ?? catalogs.en[key] ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match
  );
}
