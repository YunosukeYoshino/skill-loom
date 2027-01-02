import { isApiMessage } from "@/api/messages";
import type { QueryClient } from "@tanstack/react-query";
import type {
  ExternalSourceDetailPayload,
  ExternalSourcesPayload,
  InstalledExternal,
  Tristate,
} from "../../../shared/api-types";

export function externalGlobalSelection(
  installed: InstalledExternal[],
  on: boolean
): Record<string, Tristate> {
  const state = on ? "active" : "off";
  return Object.fromEntries(
    installed
      .filter((skill) => (skill.state === "active") !== on)
      .map((skill) => [skill.name, state])
  );
}

export function updateExternalGlobal(
  data: ExternalSourceDetailPayload,
  states: Record<string, Tristate>
): ExternalSourceDetailPayload {
  return {
    ...data,
    message: "",
    installed: data.installed.map((skill) =>
      skill.name in states
        ? {
            ...skill,
            state: states[skill.name]!,
            hasUpdate:
              states[skill.name] === "active" ? skill.hasUpdate : false,
          }
        : skill
    ),
    updatable: data.updatable.filter((name) => states[name] !== "off"),
  };
}

export function externalSourceActivity(pending: {
  updateAll: boolean;
  updateOne: boolean;
  remove: boolean;
  removeSource: boolean;
  install: boolean;
  applyGlobal: boolean;
}) {
  const tasks = [
    { pending: pending.updateAll, text: "status.updateSource" },
    { pending: pending.updateOne, text: "status.updateSkill" },
    {
      pending: pending.remove || pending.removeSource,
      text: "status.removing",
    },
    { pending: pending.install, text: "status.installing" },
    { pending: pending.applyGlobal, text: "status.applyingGlobal" },
  ] as const;
  return tasks.find((task) => task.pending)?.text;
}

/**
 * update-all の失敗応答から、更新後の一覧を取り出す。
 *
 * 一部の skill だけ失敗した場合、サーバーは更新後の一覧を 500 で返す。これをキャッシュへ
 * 入れないと、一覧と残り件数が更新前のまま残る。
 * 409（実行中）などの早期失敗は更新状況を持たない一覧を返すので対象外にする。そのまま
 * 入れると残り件数が 0 に見えて、一括更新ボタンが消える。
 */
export function updatedSourcesFromError(
  body: unknown
): ExternalSourcesPayload | null {
  if (!body || typeof body !== "object") return null;
  const list = body as Partial<ExternalSourcesPayload>;
  if (
    list.page !== "external-sources" ||
    !Array.isArray(list.sources) ||
    typeof list.totalUpdatable !== "number" ||
    !isApiMessage(list.message) ||
    !list.updateStatusBySource ||
    typeof list.updateStatusBySource !== "object" ||
    Object.keys(list.updateStatusBySource).length === 0
  )
    return null;
  return list as ExternalSourcesPayload;
}

/**
 * 一覧キャッシュを書き換える。
 *
 * 先に実行中の一覧取得を取り消す。取り消さないと、遅れて届いた GET（更新状況を持たない）
 * が書いた結果を上書きし、残り件数が 0 に見えて一括更新ボタンが消える。
 */
export async function writeSourcesList(
  qc: QueryClient,
  list: ExternalSourcesPayload
): Promise<void> {
  await qc.cancelQueries({ queryKey: ["external-sources"] });
  qc.setQueryData(["external-sources"], list);
}

export function isExternalSourceDetail(
  value: unknown
): value is ExternalSourceDetailPayload {
  if (!value || typeof value !== "object") return false;
  const detail = value as Partial<ExternalSourceDetailPayload>;
  return (
    typeof detail.source === "string" &&
    Array.isArray(detail.installed) &&
    Array.isArray(detail.updatable)
  );
}

export function invalidateExternalSourceRelated(
  qc: QueryClient,
  options: { list?: boolean; detail?: boolean; global?: boolean } = {}
): void {
  if (options.list)
    void qc.invalidateQueries({ queryKey: ["external-sources"] });
  if (options.detail)
    void qc.invalidateQueries({ queryKey: ["external-source"] });
  if (options.global) void qc.invalidateQueries({ queryKey: ["global"] });
  void qc.invalidateQueries({ queryKey: ["source-pins"] });
  void qc.invalidateQueries({ queryKey: ["workbench"] });
}

export async function syncExternalUpdateResult(
  qc: QueryClient,
  data: ExternalSourcesPayload | ExternalSourceDetailPayload,
  source?: string
): Promise<void> {
  if ("sources" in data) {
    await writeSourcesList(qc, data);
    invalidateExternalSourceRelated(qc, { detail: true });
    return;
  }
  if (source && isExternalSourceDetail(data)) {
    await qc.cancelQueries({ queryKey: ["external-source", source] });
    qc.setQueryData(["external-source", source], data);
  } else {
    void qc.invalidateQueries({ queryKey: ["external-source"] });
  }
  invalidateExternalSourceRelated(qc, { list: true });
}
