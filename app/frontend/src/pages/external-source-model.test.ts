import { QueryClient } from "@tanstack/react-query";
import { expect, test } from "bun:test";
import type {
  ExternalSourceDetailPayload,
  InstalledExternal,
} from "../../../shared/api-types";
import {
  externalGlobalSelection,
  invalidateExternalSourceRelated,
  isExternalSourceDetail,
  syncExternalUpdateResult,
  updateExternalGlobal,
  externalSourceActivity,
  updatedSourcesFromError,
  writeSourcesList,
} from "./external-source-model";

const installed: InstalledExternal[] = ["active", "off", "archive"].map(
  (state, index) => ({
    name: `skill-${index}`,
    description: "example",
    path: "example",
    state: state as InstalledExternal["state"],
    hasUpdate: true,
    updateCommand: "update",
    managed: true,
  })
);

test("external source activity reports the first pending operation in the existing order", () => {
  const idle = {
    updateAll: false,
    updateOne: false,
    remove: false,
    removeSource: false,
    install: false,
    applyGlobal: false,
  };
  expect(externalSourceActivity(idle)).toBeUndefined();
  for (const [operation, message] of [
    ["updateAll", "status.updateSource"],
    ["updateOne", "status.updateSkill"],
    ["remove", "status.removing"],
    ["removeSource", "status.removing"],
    ["install", "status.installing"],
    ["applyGlobal", "status.applyingGlobal"],
  ] as const)
    expect(externalSourceActivity({ ...idle, [operation]: true })).toBe(
      message
    );
  expect(
    externalSourceActivity({
      ...idle,
      updateAll: true,
      remove: true,
      install: true,
    })
  ).toBe("status.updateSource");
  expect(
    externalSourceActivity({ ...idle, removeSource: true, install: true })
  ).toBe("status.removing");
});

test("bulk global changes include only skills whose active state changes", () => {
  expect(externalGlobalSelection(installed, true)).toEqual({
    "skill-1": "active",
    "skill-2": "active",
  });
  expect(externalGlobalSelection(installed, false)).toEqual({
    "skill-0": "off",
  });
  expect(externalGlobalSelection([], true)).toEqual({});
  expect(externalGlobalSelection([installed[0]!], true)).toEqual({});
});

test("optimistic global state preserves unrelated rows and only retains active update indicators", () => {
  const data: ExternalSourceDetailPayload = {
    page: "external-source",
    title: "example",
    message: "old",
    decks: ["deck"],
    source: "owner/repo",
    installed,
    available: [],
    replaceable: [],
    updatable: installed.map((skill) => skill.name),
    removal: { remove: [], keepVendor: [], decks: 1 },
  };
  const next = updateExternalGlobal(data, {
    "skill-0": "off",
    "skill-1": "active",
  });
  expect(next.installed.map((skill) => [skill.state, skill.hasUpdate])).toEqual(
    [
      ["off", false],
      ["active", true],
      ["archive", true],
    ]
  );
  expect(next.updatable).toEqual(["skill-1", "skill-2"]);
  expect(next.message).toBe("");
  expect(next.decks).toBe(data.decks);
  expect(next.installed[2]).toBe(data.installed[2]);
  expect(data.installed[0]!.state).toBe("active");
  expect(data.message).toBe("old");
});

const sourcesBody = {
  page: "external-sources",
  title: "External sources",
  message: "1 updated / 1 failed",
  decks: [],
  sources: [],
  totalUpdatable: 1,
  updateStatusBySource: {
    "owner/beta": { checked: true, updatable: ["beta"] },
  },
  checkAll: {
    status: "idle" as const,
    lastStartedAt: null,
    lastFinishedAt: null,
    completionId: null,
  },
};

test("updatedSourcesFromError returns the list a partial failure sends back", () => {
  expect(updatedSourcesFromError(sourcesBody)).toEqual(sourcesBody);
});

test("updatedSourcesFromError ignores bodies that would wipe update counts", () => {
  // 409 などの早期失敗: 更新状況が空の一覧
  expect(
    updatedSourcesFromError({ ...sourcesBody, updateStatusBySource: {} })
  ).toBeNull();
  // source 指定の Pull が返す詳細や、{detail} だけの応答
  expect(
    updatedSourcesFromError({ page: "external-source", message: "x" })
  ).toBeNull();
  expect(updatedSourcesFromError({ detail: "boom" })).toBeNull();
  expect(updatedSourcesFromError("boom")).toBeNull();
  expect(updatedSourcesFromError(null)).toBeNull();
});

test("writeSourcesList keeps its list when an older list fetch finishes later", async () => {
  const qc = new QueryClient();
  let finishFetch!: (value: unknown) => void;
  const stale = qc
    .fetchQuery({
      queryKey: ["external-sources"],
      queryFn: () =>
        new Promise((resolve) => {
          finishFetch = resolve;
        }),
    })
    .catch(() => undefined);
  await writeSourcesList(qc, sourcesBody as never);
  finishFetch({ ...sourcesBody, totalUpdatable: 0, updateStatusBySource: {} });
  await stale;
  expect(qc.getQueryData<unknown>(["external-sources"])).toEqual(sourcesBody);
});

const detailBody: ExternalSourceDetailPayload = {
  page: "external-source-detail",
  title: "owner/beta",
  message: [{ code: "api.updated", params: { names: "beta" } }],
  decks: [],
  source: "owner/beta",
  installed: [],
  available: [],
  replaceable: [],
  updatable: [],
  removal: { remove: [], keepVendor: [], decks: 0 },
};

test("isExternalSourceDetail distinguishes detail payloads from list or error bodies", () => {
  expect(isExternalSourceDetail(detailBody)).toBe(true);
  expect(isExternalSourceDetail(sourcesBody)).toBe(false);
  expect(isExternalSourceDetail({ detail: "boom" })).toBe(false);
  expect(isExternalSourceDetail(null)).toBe(false);
});

test("syncExternalUpdateResult updates detail cache and invalidates list, pins, and workbench", async () => {
  const qc = new QueryClient();
  qc.setQueryData(["external-sources"], sourcesBody);
  qc.setQueryData(["source-pins"], { "owner/beta": ["aaaaaaa"] });
  qc.setQueryData(["workbench"], { globalCounts: { active: 1, total: 2 } });

  await syncExternalUpdateResult(qc, detailBody, "owner/beta");

  expect(
    qc.getQueryData<ExternalSourceDetailPayload>([
      "external-source",
      "owner/beta",
    ])
  ).toEqual(detailBody);
  expect(qc.getQueryState(["external-sources"])?.isInvalidated).toBe(true);
  expect(qc.getQueryState(["source-pins"])?.isInvalidated).toBe(true);
  expect(qc.getQueryState(["workbench"])?.isInvalidated).toBe(true);
});

test("syncExternalUpdateResult writes sources list and invalidates cached detail, pins, and workbench", async () => {
  const qc = new QueryClient();
  qc.setQueryData(["external-source", "owner/beta"], detailBody);
  qc.setQueryData(["source-pins"], { "owner/beta": ["aaaaaaa"] });
  qc.setQueryData(["workbench"], { globalCounts: { active: 1, total: 2 } });

  await syncExternalUpdateResult(qc, sourcesBody as never);

  expect(qc.getQueryData<unknown>(["external-sources"])).toEqual(sourcesBody);
  expect(
    qc.getQueryState(["external-source", "owner/beta"])?.isInvalidated
  ).toBe(true);
  expect(qc.getQueryState(["source-pins"])?.isInvalidated).toBe(true);
  expect(qc.getQueryState(["workbench"])?.isInvalidated).toBe(true);
});

test("invalidateExternalSourceRelated invalidates requested scopes along with pins and workbench", () => {
  const qc = new QueryClient();
  qc.setQueryData(["external-sources"], sourcesBody);
  qc.setQueryData(["external-source", "owner/beta"], detailBody);
  qc.setQueryData(["global", false], { page: "global" });
  qc.setQueryData(["source-pins"], {});
  qc.setQueryData(["workbench"], {});

  invalidateExternalSourceRelated(qc, { list: true, global: true });

  expect(qc.getQueryState(["external-sources"])?.isInvalidated).toBe(true);
  expect(
    qc.getQueryState(["external-source", "owner/beta"])?.isInvalidated
  ).toBe(false);
  expect(qc.getQueryState(["global", false])?.isInvalidated).toBe(true);
  expect(qc.getQueryState(["source-pins"])?.isInvalidated).toBe(true);
  expect(qc.getQueryState(["workbench"])?.isInvalidated).toBe(true);
});
