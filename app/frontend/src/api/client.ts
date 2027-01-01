import type {
  DiscoverSearchPayload,
  ApiNotice,
  DraftsPayload,
  ExternalPreviewPayload,
  ExternalSourceDetailPayload,
  ExternalSourcesPayload,
  GlobalPayload,
  HermesSyncPreview,
  HermesSyncResult,
  OgpPayload,
  ProjectDeckPayload,
  SourcePins,
  Tristate,
  WorkbenchMetadata,
} from "@shared/api-types";
import type {
  Project,
  ProjectImportResult,
  ProjectList,
  ProjectPreview,
  ProjectStatus,
} from "@shared/project-types";
import type {
  NodeRecord,
  RegisterNodeRequest,
  RemoteOverviewResponse,
} from "@shared/remote-types";
import { recordInspections } from "./inspections";

export class ApiError extends Error {
  status: number;
  body: unknown;

  constructor(
    status: number,
    message: string,
    body: unknown,
    readonly notice?: ApiNotice
  ) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
    ...init,
  });
  const body = await responseBody(res);
  recordInspections(body);

  if (!res.ok) {
    const message = (body as { message?: unknown } | null)?.message;
    if (typeof message === "string")
      throw new ApiError(res.status, message, body);
    throw new ApiError(res.status, `Request failed (${res.status})`, body, {
      code: "api.requestFailed",
      params: { status: res.status },
    });
  }
  return body as T;
}

async function responseBody(res: Response): Promise<unknown> {
  const contentType = res.headers.get("content-type") || "";
  const text = await res.text();
  const trimmed = text.trimStart();
  const looksJson =
    contentType.includes("application/json") ||
    trimmed.startsWith("{") ||
    trimmed.startsWith("[");

  if (text.length > 0 && looksJson) return parseJsonResponse(res, text);
  if (res.ok) {
    // Vite 直叩きなどで SPA index（text/html）が 200 で返ると、旧実装は {} を成功扱いし
    // ExternalSourcesPage などが undefined.map で落ちていた。
    const isHtml = contentType.includes("text/html");
    const hint = isHtml
      ? "API returned HTML instead of JSON. Open the Skill Loom UI public port (skill-loom ui / --dev), not the Vite port."
      : `Unexpected non-JSON response (${res.status})`;
    throw new ApiError(
      res.status,
      hint,
      text.slice(0, 200),
      isHtml
        ? { code: "api.missingEndpoint" }
        : { code: "api.unexpectedResponse", params: { status: res.status } }
    );
  }

  return {};
}

function parseJsonResponse(res: Response, text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new ApiError(
      res.status,
      `Invalid JSON response (${res.status})`,
      text.slice(0, 200),
      { code: "api.invalidJson", params: { status: res.status } }
    );
  }
}

function hermesProfilePath(profile: string): string {
  return `/api/hermes/profiles/${encodeURIComponent(profile)}`;
}

function hermesSkillPath(name: string, profile: string): string {
  return `${hermesProfilePath(profile)}/skills/${encodeURIComponent(name)}`;
}

export const api = {
  workbench: () => request<WorkbenchMetadata>("/api/workbench"),
  installHermesSkill: (name: string, profile: string) =>
    request<{ installed: string; profile: string }>(
      hermesSkillPath(name, profile),
      { method: "POST" }
    ),
  uninstallHermesSkill: (name: string, profile: string) =>
    request<{ uninstalled: string; profile: string }>(
      hermesSkillPath(name, profile),
      { method: "DELETE" }
    ),
  setHermesExclusion: (name: string, profile: string, excluded: boolean) =>
    request<{ excluded: boolean }>(
      `${hermesProfilePath(profile)}/exclusions/${encodeURIComponent(name)}`,
      { method: "PUT", body: JSON.stringify({ excluded }) }
    ),
  previewHermesSync: (profile: string) =>
    request<HermesSyncPreview>(`${hermesProfilePath(profile)}/sync`),
  applyHermesSync: (profile: string, token: string) =>
    request<HermesSyncResult>(`${hermesProfilePath(profile)}/sync`, {
      method: "POST",
      body: JSON.stringify({ token }),
    }),
  sourcePins: () => request<SourcePins>("/api/source-pins"),
  importProjectSkill: (name: string, skill: string, category = "imported") =>
    request<ProjectImportResult>(
      `/api/projects/${encodeURIComponent(name)}/skills/${encodeURIComponent(skill)}/import`,
      { method: "POST", body: JSON.stringify({ category }) }
    ),
  projects: () => request<ProjectList>("/api/projects"),
  nodes: () => request<{ nodes: NodeRecord[] }>("/api/nodes"),
  remoteOverview: () => request<RemoteOverviewResponse>("/api/remote-overview"),
  registerNode: (input: RegisterNodeRequest) =>
    request<NodeRecord>("/api/nodes/register", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  assignNodeDeck: (id: string, deck: string) =>
    request<NodeRecord>(`/api/nodes/${encodeURIComponent(id)}/deck`, {
      method: "PUT",
      body: JSON.stringify({ deck }),
    }),
  unregisterNode: (id: string) =>
    request<{ removed: string }>(`/api/nodes/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
  pickProjectFolder: () =>
    request<{ path: string | null }>("/api/projects/pick-folder", {
      method: "POST",
    }),
  registerProject: (name: string, path: string, deck?: string) =>
    request<Project>("/api/projects", {
      method: "POST",
      body: JSON.stringify({ name, path, deck }),
    }),
  project: (name: string) =>
    request<ProjectStatus>(`/api/projects/${encodeURIComponent(name)}`),
  planProjectSync: (name: string, force: boolean) =>
    request<ProjectStatus>(`/api/projects/${encodeURIComponent(name)}/sync`, {
      method: "POST",
      body: JSON.stringify({ force, dryRun: true }),
    }),
  syncProject: (
    name: string,
    force: boolean,
    approvedRemovals: string[],
    revision?: string
  ) =>
    request<ProjectStatus>(`/api/projects/${encodeURIComponent(name)}/sync`, {
      method: "POST",
      body: JSON.stringify({ force, approvedRemovals, revision }),
    }),
  unregisterProject: (name: string) =>
    request<{ removed: string }>(`/api/projects/${encodeURIComponent(name)}`, {
      method: "DELETE",
    }),
  projectSkillPreview: (name: string, skill: string) =>
    request<ProjectPreview>(
      `/api/projects/${encodeURIComponent(name)}/skills/${encodeURIComponent(skill)}/preview`
    ),
  projectSkill: (
    name: string,
    skill: string,
    action: "install" | "update" | "remove",
    force = false,
    revision?: string
  ) =>
    request<ProjectStatus>(
      `/api/projects/${encodeURIComponent(name)}/skills/${encodeURIComponent(skill)}/${action}`,
      {
        method: "POST",
        body: JSON.stringify({
          force,
          revision,
          confirm: action === "remove" || Boolean(revision),
        }),
      }
    ),
  global: (catalog = false) =>
    request<GlobalPayload>(`/api/global${catalog ? "?catalog=1" : ""}`),

  apply: (states: Record<string, Tristate>) =>
    request<GlobalPayload>("/api/apply", {
      method: "POST",
      body: JSON.stringify({ states }),
    }),

  bulkOff: () =>
    request<GlobalPayload>("/api/bulk-off", {
      method: "POST",
      body: JSON.stringify({}),
    }),

  restoreAll: (confirm = false) =>
    request<GlobalPayload>("/api/all", {
      method: "POST",
      body: JSON.stringify({ confirm }),
    }),

  previewPreset: (name: string) =>
    request<GlobalPayload>(`/api/presets/${encodeURIComponent(name)}/preview`),

  savePreset: (name: string, overwrite = false, description = "") =>
    request<GlobalPayload>("/api/presets/save", {
      method: "POST",
      body: JSON.stringify({ name, overwrite, description }),
    }),

  applyPreset: (name: string, confirm = false) =>
    request<GlobalPayload>("/api/presets/apply", {
      method: "POST",
      body: JSON.stringify({ name, confirm }),
    }),

  restorePreset: (confirm = false) =>
    request<GlobalPayload>("/api/presets/restore", {
      method: "POST",
      body: JSON.stringify({ confirm }),
    }),

  deletePreset: (name: string) =>
    request<GlobalPayload>("/api/presets/delete", {
      method: "POST",
      body: JSON.stringify({ name }),
    }),

  checkCustomUpdates: () =>
    request<GlobalPayload>("/api/custom/check-updates", {
      method: "POST",
      body: JSON.stringify({}),
    }),

  updateCustomSkill: (skill: string) =>
    request<GlobalPayload>("/api/custom/update", {
      method: "POST",
      body: JSON.stringify({ skill }),
    }),

  updateAllCustomSkills: (skills?: string[]) =>
    request<GlobalPayload>("/api/custom/update-all", {
      method: "POST",
      body: JSON.stringify(skills ? { skills } : {}),
    }),

  externalSources: () =>
    request<ExternalSourcesPayload>("/api/external-sources"),

  externalSource: (source: string) =>
    request<ExternalSourceDetailPayload>(`/api/external-sources/${source}`),

  ogp: (source: string, signal?: AbortSignal) =>
    request<OgpPayload>(`/api/ogp/${source}`, { signal }),

  discoverSearch: (q: string) =>
    request<DiscoverSearchPayload>(
      `/api/discover-search?q=${encodeURIComponent(q)}`
    ),

  checkUpdates: (source: string) =>
    request<ExternalSourceDetailPayload>(
      "/api/external-sources/check-updates",
      {
        method: "POST",
        body: JSON.stringify({ source }),
      }
    ),

  checkAllUpdates: () =>
    request<ExternalSourcesPayload>("/api/external-sources/check-all-updates", {
      method: "POST",
      body: JSON.stringify({}),
    }),

  updateSkill: (skill: string) =>
    request<ExternalSourcesPayload>("/api/external-sources/update", {
      method: "POST",
      body: JSON.stringify({ skill }),
    }),

  updateAll: (source?: string) =>
    request<ExternalSourcesPayload | ExternalSourceDetailPayload>(
      "/api/external-sources/update-all",
      {
        method: "POST",
        body: JSON.stringify({ source: source || "" }),
      }
    ),

  removeSkill: (skill: string) =>
    request<ExternalSourcesPayload>("/api/external-sources/remove", {
      method: "POST",
      body: JSON.stringify({ skill }),
    }),

  removeSource: (source: string) =>
    request<ExternalSourcesPayload>("/api/external-sources/remove-source", {
      method: "POST",
      body: JSON.stringify({ source }),
    }),

  previewExternal: (source: string, deck = "") =>
    request<ExternalPreviewPayload>("/api/external/preview", {
      method: "POST",
      body: JSON.stringify({ source, deck }),
    }),

  installExternal: (
    source: string,
    skills: string[],
    deck = "",
    replace: string[] = []
  ) =>
    request<GlobalPayload | ProjectDeckPayload>("/api/external/install", {
      method: "POST",
      body: JSON.stringify({ source, skills, deck, replace }),
    }),

  addToDeck: (source: string, skills: string[], deck: string) =>
    request<ProjectDeckPayload>("/api/external/add-to-deck", {
      method: "POST",
      body: JSON.stringify({ source, skills, deck }),
    }),

  drafts: () => request<DraftsPayload>("/api/drafts"),

  draftsAction: (action: string, sources: string[]) =>
    request<DraftsPayload>(`/api/drafts/${action}`, {
      method: "POST",
      body: JSON.stringify({ sources }),
    }),

  projectDeck: (deckName: string, catalog = false) =>
    request<ProjectDeckPayload>(
      `/api/project-decks/${encodeURIComponent(deckName)}${catalog ? "?catalog=1" : ""}`
    ),

  createProjectDeck: (name: string, description = "") =>
    request<ProjectDeckPayload>("/api/project-decks", {
      method: "POST",
      body: JSON.stringify({ name, description }),
    }),

  projectDeckAction: (deckName: string, action: string, skills: string[]) =>
    request<ProjectDeckPayload>(
      `/api/project-decks/${encodeURIComponent(deckName)}/${action}`,
      {
        method: "POST",
        body: JSON.stringify({ skills }),
      }
    ),
};
