/**
 * SPA API のレスポンス payload 組み立て。
 *
 * `ui/payloads.py` の移植。キーの並びまで含めて移行前と一致させる（JSON の
 * オブジェクトキーは挿入順で出るので、並びが変わると差分に見えてしまう）。
 */

import type {
  Counts,
  ApiMessage,
  ApiNotice,
  DraftsPayload,
  ExternalCheckAllState,
  ExternalPreviewPayload,
  ExternalSourceDetailPayload,
  ExternalSourcesPayload,
  GlobalPayload,
  ProjectDeckPayload,
  InstalledExternal,
  ReplaceableSkill,
  SkillRow,
} from "@shared/api-types";
import {
  listProjectDecks,
  loadDeck,
  projectDeckInstallCommands,
} from "./domain/decks";
import { draftRows } from "./domain/drafts";
import {
  activeExternalSkillNames,
  externalSourceRemovalPlan,
  externalSourceStatusNotice,
  externalSourceSummary,
  externalSkillUpdateCommand,
  projectDeckCount,
  resolveExternalCandidatesMapping,
  type ResolvedExternalCandidate,
  skillHasRemoteUpdate,
  type SourceUpdateStatus,
} from "./domain/external";
import { activeDir, archiveDir } from "./domain/config";
import type { ExternalCandidate } from "./infrastructure/github";
import { normalizeGithubSource } from "./infrastructure/github";
import {
  allSkillNames,
  globalTristateRows,
  installedNames,
  type Lock,
  managedActiveSkills,
  skillDescription,
  skillProjectionState,
  skillRows,
  sortNames,
  type TristateRow,
  visibleInstalledNames,
} from "./domain/inventory";
import { hasPreviousPreset, listUserPresets } from "./domain/presets";

function shellCommandText(command: string[]): string {
  return command
    .map((value) => {
      if (value === "") return "''";
      if (!/[^\w@%+=:,./-]/.test(value)) return value;
      return `'${value.replaceAll("'", `'"'"'`)}'`;
    })
    .join(" ");
}

function deckNames(): string[] {
  return listProjectDecks();
}

function countsDict(
  mainRows: TristateRow[],
  archivedRows: TristateRow[]
): Counts {
  return {
    active: mainRows.filter((row) => row.selection === "active").length,
    off: mainRows.filter((row) => row.selection === "off").length,
    archive: archivedRows.length,
    total: mainRows.length + archivedRows.length,
  };
}

type GlobalPayloadOptions = {
  showCatalog?: boolean;
  customUpdatesChecked?: boolean;
  customUpdatable?: GlobalPayload["customUpdatable"];
};

export function globalPayload(
  lock: Lock,
  message: ApiMessage = "",
  options: GlobalPayloadOptions = {}
): GlobalPayload {
  const decks = deckNames();

  // catalog 表示は tristate ではなく「全 skill のカタログ」を返す別形。
  if (options.showCatalog) {
    return {
      page: "global",
      title: "Global skills",
      message,
      decks,
      showCatalog: true,
      rows: skillRows(lock, undefined, allSkillNames(lock)),
      archivedRows: [],
      counts: null,
      customUpdatesChecked: false,
      customUpdatable: [],
      presets: listUserPresets(),
      hasPreviousPreset: hasPreviousPreset(),
      hasManagedActive: managedActiveSkills(lock).size > 0,
    };
  }

  const [mainRows, archivedRows] = globalTristateRows(lock);
  return {
    page: "global",
    title: "Global skills",
    message,
    decks,
    showCatalog: false,
    rows: mainRows,
    archivedRows,
    counts: countsDict(mainRows, archivedRows),
    customUpdatesChecked: options.customUpdatesChecked ?? false,
    customUpdatable: options.customUpdatable ?? [],
    presets: listUserPresets(),
    hasPreviousPreset: hasPreviousPreset(),
    hasManagedActive: managedActiveSkills(lock).size > 0,
  };
}

// ---- 外部 source（#70 で移植）----

/** 置き換えられない衝突だけをメッセージにする。置き換えられるものは行として別に出す。 */
function withBlockedConflicts(
  message: ApiMessage,
  mapping: ResolvedExternalCandidate[]
): ApiMessage {
  const conflicts = blockedConflictMessage(mapping);
  if (!conflicts.length) return message;
  if (!message) return conflicts;
  const existing =
    typeof message === "string"
      ? [{ code: "api.diagnostic" as const, params: { detail: message } }]
      : Array.isArray(message)
        ? message
        : [message];
  return [...existing, ...conflicts];
}

function blockedConflictMessage(
  mapping: ResolvedExternalCandidate[]
): ApiNotice[] {
  const blocked = mapping.flatMap((row) =>
    row.conflict && !row.replaces ? [row.conflict] : []
  );
  return blocked.length
    ? [{ code: "api.externalConflict", params: { names: blocked.join(", ") } }]
    : [];
}

/**
 * 承認待ちの置き換え行。既存側は手元の実体と deck から、取り込み側は候補から組み立てる。
 * 名前は変わらないので、既存側の状態と deck 所属は置き換え後もそのまま引き継がれる。
 */
function replaceableRows(
  lock: Lock,
  ownerRepo: string,
  mapping: ResolvedExternalCandidate[]
): ReplaceableSkill[] {
  const active = installedNames(activeDir());
  const archived = installedNames(archiveDir());
  return mapping.flatMap(({ candidate, deployName, replaces }) =>
    replaces
      ? [
          {
            name: deployName,
            category: candidate.path || ownerRepo,
            description: candidate.description ?? "",
            existing: {
              source: replaces.source,
              ...(replaces.custom ? { custom: true as const } : {}),
              state: skillProjectionState(deployName, active, archived),
              decks: projectDeckCount(deployName),
              description: skillDescription(lock, deployName),
            },
          },
        ]
      : []
  );
}

/**
 * source 一覧。更新確認は済んでいるものだけ `checked` が立ち、バッジもそこから決まる。
 * 一覧を開くだけで GitHub を叩かないのは意図的で、確認は明示操作に限る。
 */
export function externalSourcesPayload(
  lock: Lock,
  message: ApiMessage = "",
  updateStatusBySource: Record<string, SourceUpdateStatus> = {},
  checkAll: ExternalCheckAllState = {
    status: "idle",
    lastStartedAt: null,
    lastFinishedAt: null,
    completionId: null,
  }
): ExternalSourcesPayload {
  const rows = externalSourceSummary(lock).map((row) => {
    const status = updateStatusBySource[row.source];
    return {
      ...row,
      statusLabel: externalSourceStatusNotice(status),
      updatable: (status?.updatable ?? []).filter((name) =>
        row.skills.includes(name)
      ),
      checked: Boolean(status?.checked),
      error: status?.error ?? null,
    };
  });
  return {
    page: "external-sources",
    title: "External sources",
    message,
    decks: deckNames(),
    sources: rows,
    totalUpdatable: rows.reduce(
      (total, row) => total + (row.checked ? row.updatable.length : 0),
      0
    ),
    updateStatusBySource,
    checkAll,
  };
}

/**
 * source 1 件の詳細。install 済みと未 install を分けて返す。
 *
 * lock には居るのに候補一覧に出てこない skill（upstream から消えた等）も、
 * lock 側の情報だけで install 済みとして出す。ここで落とすと管理から外す導線も消える。
 */
export async function externalSourceDetailPayload(
  lock: Lock,
  source: string,
  candidates: ExternalCandidate[],
  message: ApiMessage = ""
): Promise<ExternalSourceDetailPayload> {
  const ownerRepo = normalizeGithubSource(source);
  const installed = Object.fromEntries(
    Object.entries(lock.external ?? {}).filter(
      ([, meta]) => meta.source === ownerRepo
    )
  );

  const candidateByUpstream = new Map<string, ExternalCandidate>(
    candidates.map((candidate) => [candidate.name, candidate])
  );
  const matchedUpstreams = new Set<string>();

  const installedSkills: InstalledExternal[] = [];
  const availableRows: SkillRow[] = [];
  const updatableSkills: string[] = [];
  const activeExternal = activeExternalSkillNames(lock);
  const archivedExternal = new Set(
    [...visibleInstalledNames(lock, archiveDir())].filter(
      (name) => name in installed
    )
  );

  for (const name of sortNames(Object.keys(installed))) {
    const meta = installed[name];
    const upstreamName = meta?.installSkill ?? name;
    matchedUpstreams.add(upstreamName);
    const candidate = candidateByUpstream.get(upstreamName) ??
      candidateByUpstream.get(name) ?? {
        name: upstreamName,
        description: skillDescription(lock, name),
        path: meta?.skillPath ?? "",
      };
    const hasUpdate =
      activeExternal.has(name) &&
      (await skillHasRemoteUpdate(name, candidate, upstreamName));
    if (hasUpdate) updatableSkills.push(name);

    installedSkills.push({
      name,
      description: candidate.description ?? "",
      path: candidate.path ?? "",
      state: skillProjectionState(name, activeExternal, archivedExternal),
      hasUpdate,
      updateCommand: hasUpdate
        ? shellCommandText(externalSkillUpdateCommand(name, lock))
        : "",
      managed: true,
    });
  }

  const availableMapping = resolveExternalCandidatesMapping(
    lock,
    ownerRepo,
    sortNames(candidateByUpstream.keys())
      .filter((name) => !matchedUpstreams.has(name))
      .map((name) => candidateByUpstream.get(name) as ExternalCandidate)
  );
  for (const { candidate, deployName, conflict } of availableMapping) {
    if (conflict) continue;
    availableRows.push({
      name: deployName,
      category: candidate.path || ownerRepo,
      description: candidate.description ?? "",
      source: "external",
      state: "missing",
      checked: false,
    });
  }

  return {
    page: "external-source-detail",
    title: ownerRepo,
    message: withBlockedConflicts(message, availableMapping),
    decks: deckNames(),
    source: ownerRepo,
    installed: installedSkills,
    available: availableRows,
    replaceable: replaceableRows(lock, ownerRepo, availableMapping),
    updatable: updatableSkills,
    removal: externalSourceRemovalPlan(lock, ownerRepo),
  };
}

// ---- draft（#72 で移植）----

/**
 * draft 一覧。`confirmSelected` が空でなければ、フロントは「既に正式登録済み」の
 * 確認パネルを出して force 付きで押し直させる。
 */
export function draftsPayload(
  lock: Lock,
  message: ApiMessage = "",
  confirmSelected: string[] = []
): DraftsPayload {
  const rows = draftRows(lock);
  const draftCount = rows.filter((row) => row.state === "draft").length;
  return {
    page: "drafts",
    title: `Draft skills · draft ${draftCount} · total ${rows.length}`,
    message,
    decks: deckNames(),
    rows,
    confirmSelected: sortNames(confirmSelected),
  };
}

// ---- project deck（#73 で移植）----

/**
 * deck 1 枚の payload。
 *
 * カタログ表示のときだけ全 skill を並べ、それ以外は deck の skill だけを出す。
 * 既定でチェックが付くのは「deck に居て、かつ今 active なもの」に限る。
 * deck に居るだけでチェックを付けると、まだ入れていない skill が入っているように見える。
 */
export function projectDeckPayload(
  lock: Lock,
  deckName: string,
  message: ApiMessage = "",
  options: { showCatalog?: boolean } = {}
): ProjectDeckPayload {
  const showCatalog = options.showCatalog ?? false;
  const [, skills] = loadDeck(deckName, new Set(), true);
  const skillSet = new Set(skills);
  const rows = showCatalog
    ? skillRows(lock, skillSet, allSkillNames(lock))
    : skillRows(
        lock,
        new Set(
          [...skillSet].filter((name) =>
            visibleInstalledNames(lock, activeDir()).has(name)
          )
        ),
        skillSet
      );
  return {
    page: "project-deck",
    title: `${capitalize(deckName)} deck`,
    message,
    decks: deckNames(),
    deckName,
    showCatalog,
    rows,
    installCommands: projectDeckInstallCommands(lock, skills),
    skillNames: sortNames(skillSet),
  };
}

/**
 * 取り込み前の確認画面。source の候補を、手元の projection 状態と突き合わせて出す。
 *
 * `category` 欄には候補のリポジトリ内パスを載せる（同名 skill が複数階層にある source で、
 * どれを取るのか区別できないため）。パスの分からない候補は source 名で代用する。
 */
export function externalPreviewPayload(
  lock: Lock,
  deckName: string,
  source: string,
  candidates: ExternalCandidate[],
  message: ApiMessage = ""
): ExternalPreviewPayload {
  const ownerRepo = normalizeGithubSource(source);
  const active = visibleInstalledNames(lock, activeDir());
  const archived = visibleInstalledNames(lock, archiveDir());
  const resolved = resolveExternalCandidatesMapping(
    lock,
    ownerRepo,
    candidates
  );

  return {
    page: "external-preview",
    title: ownerRepo,
    message: withBlockedConflicts(message, resolved),
    decks: deckNames(),
    deckName,
    source: ownerRepo,
    rows: resolved
      .filter((row) => !row.conflict)
      .map(({ candidate, deployName }) => ({
        name: deployName,
        category: candidate.path ?? ownerRepo,
        description: candidate.description ?? "",
        source: "external",
        state: active.has(deployName)
          ? "active"
          : archived.has(deployName)
            ? "archive"
            : "missing",
        checked: false,
      })),
    replaceable: replaceableRows(lock, ownerRepo, resolved),
  };
}

/** Python の `str.capitalize()`。先頭だけ大文字にして、残りは小文字に潰す。 */
function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1).toLowerCase();
}
