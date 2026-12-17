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
  lastStartedAt: null,
  lastFinishedAt: null,
  completionId: null,
};

let snapshot: ExternalCheckSnapshot = {
  checkAll: idleCheck,
  message: "",
  updateStatusBySource: {},
};
let resultRevision = 0;
let completionCounter = 0;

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

function writeResultSnapshot(next: ExternalCheckSnapshot): void {
  snapshot = next;
  resultRevision += 1;
}

function completedCheck(startedAt: number): ExternalCheckAllState {
  completionCounter += 1;
  return {
    status: "idle",
    lastStartedAt: startedAt,
    lastFinishedAt: Date.now(),
    completionId: completionCounter,
  };
}

function finishWithoutApplying(): void {
  snapshot = {
    ...snapshot,
    checkAll: { ...snapshot.checkAll, status: "idle" },
  };
}

async function runExternalCheck(
  startedAt: number,
  startedRevision: number
): Promise<void> {
  try {
    const [statuses, errors] = await collectExternalUpdateStatus(loadLock());
    if (startedRevision !== resultRevision) {
      finishWithoutApplying();
      return;
    }
    writeResultSnapshot({
      checkAll: completedCheck(startedAt),
      message: resultNotice(statuses, errors),
      updateStatusBySource: copyStatuses(statuses),
    });
  } catch (error) {
    if (startedRevision !== resultRevision) {
      finishWithoutApplying();
      return;
    }
    writeResultSnapshot({
      ...snapshot,
      checkAll: completedCheck(startedAt),
      message: notice("api.updateCheckErrors", { detail: errorText(error) }),
    });
  }
}

export function startExternalCheckAll(): ExternalCheckAllState {
  if (snapshot.checkAll.status === "running") return { ...snapshot.checkAll };
  const startedAt = Date.now();
  snapshot = {
    ...snapshot,
    checkAll: {
      ...snapshot.checkAll,
      status: "running",
      lastStartedAt: startedAt,
    },
  };
  void runExternalCheck(startedAt, resultRevision);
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
  writeResultSnapshot({
    ...snapshot,
    message: resultNotice(copied, statusErrors(copied)),
    updateStatusBySource: copied,
  });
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
  writeResultSnapshot({
    ...snapshot,
    message: snapshot.message
      ? resultNotice(statuses, statusErrors(statuses))
      : "",
    updateStatusBySource: statuses,
  });
}

export function invalidateExternalUpdateStatus(source: string): void {
  const statuses = copyStatuses(snapshot.updateStatusBySource);
  delete statuses[source];
  writeResultSnapshot({
    ...snapshot,
    message: "",
    updateStatusBySource: statuses,
  });
}

export function resetExternalCheckStateForTest(): void {
  snapshot = {
    checkAll: idleCheck,
    message: "",
    updateStatusBySource: {},
  };
  resultRevision = 0;
  completionCounter = 0;
}
