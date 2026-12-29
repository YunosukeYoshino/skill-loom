/**
 * API レスポンス型の単一の source of truth。
 *
 * サーバ（`server/`）とフロントエンド（`frontend/src/`）の双方がここを import する。
 * 片方だけを変えられないようにするための配置なので、フロント側にコピーを作らない。
 */

export type ApiNotice = {
  code: `api.${string}`;
  params?: Record<string, string | number>;
};

export type ApiMessage = string | ApiNotice | ApiNotice[];

export type Tristate = "off" | "active" | "archive";

export type SkillRow = {
  name: string;
  category: string;
  description: string;
  source: string;
  state: string;
  checked?: boolean;
  selection?: Tristate;
  can_activate?: boolean;
};

export type Counts = {
  active: number;
  off: number;
  archive: number;
  total: number;
};

export type WorkbenchMetadata = {
  targets: { label: string; path: string; skills: string[] }[];
  hermesProfiles: {
    name: string;
    path: string;
    skills: string[];
    excluded: string[];
    managed: string[];
  }[];
  globalCounts: Counts;
  sourceCount: number;
  draftCount: number;
  catalogName: string;
  deckSkills: Record<string, string[]>;
  deckCounts: Record<string, number>;
};

export interface HermesSyncPreview {
  add: string[];
  notInstallable: string[];
  excluded: string[];
  remove: string[];
  skipped: string[];
  token: string;
}

export interface HermesSyncResult {
  added: string[];
  removed: string[];
  errors: { name: string; message: string }[];
}

/** source ごとの pin commit。未固定の source は空配列。 */
export type SourcePins = Record<string, string[]>;

export type CustomUpdatable = {
  name: string;
  state: string;
  repoPath: string;
  skillDiff: string;
  otherChangedFiles: string[];
};

export type GlobalPayload = {
  page: string;
  title: string;
  message: ApiMessage;
  decks: string[];
  showCatalog: boolean;
  rows: SkillRow[];
  archivedRows: SkillRow[];
  counts: Counts | null;
  customUpdatesChecked?: boolean;
  customUpdatable?: CustomUpdatable[];
  presets?: PresetSummary[];
  hasPreviousPreset?: boolean;
  hasManagedActive?: boolean;
  presetPreview?: PresetPreview;
};

export type PresetSummary = {
  name: string;
  description: string;
  skillCount: number;
  updatedAt: string;
};

export type PresetPreview = {
  name: string;
  description: string;
  skills: string[];
  preview: {
    active: string[];
    archive: string[];
    off: string[];
    install: string[];
    unresolved: string[];
  };
  blocked: boolean;
};

export type ExternalSource = {
  source: string;
  owner: string;
  repo: string;
  sourceUrl: string;
  skills: string[];
  statusLabel: ApiNotice | null;
  updatable: string[];
  checked: boolean;
  /** 未確認・確認成功はどちらも null。移行前が `None` を出していたので undefined にはしない。 */
  error: string | null;
};

export type OgpPayload = {
  source: string;
  title: string | null;
  description: string | null;
  image: string | null;
};

export type DiscoverSource = {
  source: string;
  installs: number;
  skills: { skillId: string; name: string; installs: number }[];
};

export type DiscoverSearchPayload = {
  results: DiscoverSource[];
  message?: ApiMessage;
};

export type ExternalCheckAllState = {
  status: "idle" | "running";
  lastStartedAt: number | null;
  lastFinishedAt: number | null;
  completionId: number | null;
};

export type ExternalSourcesPayload = {
  page: string;
  title: string;
  message: ApiMessage;
  decks: string[];
  sources: ExternalSource[];
  totalUpdatable: number;
  updateStatusBySource: Record<
    string,
    { checked?: boolean; updatable?: string[]; error?: string }
  >;
  checkAll: ExternalCheckAllState;
};

export type InstalledExternal = {
  name: string;
  description: string;
  path: string;
  /** Global projection: active | off | archive */
  state: Tristate;
  hasUpdate: boolean;
  updateCommand: string;
  managed: boolean;
};

/**
 * 承認すれば既存と置き換えて取り込める衝突（ADR 0003）。`existing.source: null` は取得元不明、
 * `existing.custom` は Archive 中の Custom skill。
 */
export type ReplaceableSkill = {
  name: string;
  category: string;
  description: string;
  existing: {
    source: string | null;
    custom?: true;
    state: Tristate;
    decks: number;
    description: string;
  };
};

export type ExternalSourceDetailPayload = {
  page: string;
  title: string;
  message: ApiMessage;
  decks: string[];
  source: string;
  installed: InstalledExternal[];
  available: SkillRow[];
  replaceable: ReplaceableSkill[];
  updatable: string[];
  /** source ごと外すときの内訳。`keepVendor` は Vendor 版が残る skill。 */
  removal: { remove: string[]; keepVendor: string[]; decks: number };
};

export type DraftsPayload = {
  page: string;
  title: string;
  message: ApiMessage;
  decks: string[];
  rows: SkillRow[];
  /** 確認待ちの draft の source。force 付きでそのまま送り返す。 */
  confirmSelected: string[];
};

export type ProjectDeckPayload = {
  page: string;
  title: string;
  message: ApiMessage;
  decks: string[];
  deckName: string;
  showCatalog: boolean;
  rows: SkillRow[];
  installCommands: string[];
  skillNames: string[];
};

export type ExternalPreviewPayload = {
  page: string;
  title: string;
  message: ApiMessage;
  decks: string[];
  deckName: string;
  source: string;
  rows: SkillRow[];
  replaceable: ReplaceableSkill[];
};
