import type {
  ApiMessage,
  ApiNotice,
  ExternalCheckAllState,
} from "../shared/api-types";
import {
  collectExternalUpdateStatus,
  type SourceUpdateStatus,
} from "./domain/external";
import { loadLock, sortNames } from "./domain/inventory";

export type ExternalCheckSnapshot = {
  checkAll: ExternalCheckAllState;
  message: ApiMessage;
  updateStatusBySource: Record<string, SourceUpdateStatus>;
};

const idleCheck: ExternalCheckAllState = {
  status: "idle",
  startedAt: null,
  finishedAt: null,
};

let snapshot: ExternalCheckSnapshot = {
  checkAll: idleCheck,
  message: "",
  updateStatusBySource: {},
};

function notice(
  code: ApiNotice["code"],
  params?: ApiNotice["params"]
): ApiNotice {
  return params ? { code, params } : { code };
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function copyStatuses(
  statuses: Record<string, SourceUpdateStatus>
): Record<string, SourceUpdateStatus> {
  return Object.fromEntries(
    Object.entries(statuses).map(([source, status]) => [
      source,
      { ...status, updatable: [...(status.updatable ?? [])] },
    ])
  );
}

function statusErrors(statuses: Record<string, SourceUpdateStatus>): string[] {
  return Object.entries(statuses).flatMap(([source, status]) =>
    status.error ? [`${source}: ${status.error}`] : []
  );
}

function resultNotice(
  statuses: Record<string, SourceUpdateStatus>,
  errors: string[]
): ApiNotice {
  if (errors.length)
    return notice("api.checkFailed", {
      count: errors.length,
      detail: errors.slice(0, 3).join("; "),
    });
  const count = Object.values(statuses).reduce(
    (sum, status) =>
      sum + (status.checked ? (status.updatable?.length ?? 0) : 0),
    0
  );
  return count ? notice("api.updatesFound", { count }) : notice("api.upToDate");
}

function nextFinishedAt(): number {
  return Math.max(Date.now(), (snapshot.checkAll.finishedAt ?? 0) + 1);
}

async function runExternalCheck(startedAt: number): Promise<void> {
  try {
    const [statuses, errors] = await collectExternalUpdateStatus(loadLock());
    snapshot = {
      checkAll: { status: "idle", startedAt, finishedAt: nextFinishedAt() },
      message: resultNotice(statuses, errors),
      updateStatusBySource: copyStatuses(statuses),
    };
  } catch (error) {
    snapshot = {
      ...snapshot,
      checkAll: { status: "idle", startedAt, finishedAt: nextFinishedAt() },
      message: notice("api.updateCheckErrors", { detail: errorText(error) }),
    };
  }
}

export function startExternalCheckAll(): ExternalCheckAllState {
  if (snapshot.checkAll.status === "running") return { ...snapshot.checkAll };
  const startedAt = Date.now();
  snapshot = {
    ...snapshot,
    checkAll: { ...snapshot.checkAll, status: "running", startedAt },
  };
  void runExternalCheck(startedAt);
  return { ...snapshot.checkAll };
}

export function externalCheckSnapshot(): ExternalCheckSnapshot {
  return {
    checkAll: { ...snapshot.checkAll },
    message: snapshot.message,
    updateStatusBySource: copyStatuses(snapshot.updateStatusBySource),
  };
}

export function replaceExternalUpdateStatuses(
  statuses: Record<string, SourceUpdateStatus>
): void {
  const copied = copyStatuses(statuses);
  snapshot = {
    ...snapshot,
    message: resultNotice(copied, statusErrors(copied)),
    updateStatusBySource: copied,
  };
}

export function replaceExternalUpdateStatus(
  source: string,
  status: SourceUpdateStatus
): void {
  const statuses = {
    ...snapshot.updateStatusBySource,
    [source]: {
      ...status,
      updatable: sortNames(status.updatable ?? []),
    },
  };
  snapshot = {
    ...snapshot,
    message: snapshot.message
      ? resultNotice(statuses, statusErrors(statuses))
      : "",
    updateStatusBySource: statuses,
  };
}

export function invalidateExternalUpdateStatus(source: string): void {
  const statuses = copyStatuses(snapshot.updateStatusBySource);
  delete statuses[source];
  snapshot = { ...snapshot, message: "", updateStatusBySource: statuses };
}

export function resetExternalCheckStateForTest(): void {
  snapshot = {
    checkAll: idleCheck,
    message: "",
    updateStatusBySource: {},
  };
}
