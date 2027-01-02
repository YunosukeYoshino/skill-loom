import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { WorkbenchMetadata } from "@shared/api-types";
import { UiSettingsProvider } from "@/settings/react";
import {
  CatalogMaintenanceButtons,
  setSidebarMaintenanceNotice,
} from "./catalog-maintenance";
import { WorkbenchShell, type WorkbenchShellProps } from "./ui";

const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

beforeAll(() => {
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: () => '{"locale":"en"}' },
  });
});

afterAll(() => {
  if (storage) Object.defineProperty(globalThis, "localStorage", storage);
  else Reflect.deleteProperty(globalThis, "localStorage");
});

const metadata: WorkbenchMetadata = {
  catalogName: "my-skills",
  globalCounts: { active: 2, off: 1, archive: 1, total: 4 },
  draftCount: 0,
  sourceCount: 1,
  deckCounts: { design: 3 },
  targets: [{ label: "Codex CLI", path: "/skills/codex", skills: ["alpha"] }],
  hermesProfiles: [],
  deckSkills: { design: ["alpha"] },
};

async function renderShell(
  props: Pick<
    WorkbenchShellProps,
    "current" | "screen" | "counts" | "decks" | "sidebar"
  >
) {
  const queryClient = new QueryClient();
  queryClient.setQueryData(["workbench"], metadata);
  queryClient.setQueryData(["projects"], {
    projects: [{ name: "studio", path: "/repos/studio" }],
    decks: [],
    inventory: [],
  });
  queryClient.setQueryData(["nodes"], {
    nodes: [{ id: "mbp-main", name: "MacBook Pro" }],
  });
  const rootRoute = createRootRoute();
  const route = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: () => (
      <WorkbenchShell
        title="Screen"
        decks={props.decks ?? ["design"]}
        {...props}
      >
        content
      </WorkbenchShell>
    ),
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([route]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  await router.load();
  const html = renderToStaticMarkup(
    <QueryClientProvider client={queryClient}>
      <UiSettingsProvider>
        <RouterProvider router={router} />
      </UiSettingsProvider>
    </QueryClientProvider>
  );
  const start = html.indexOf('<aside class="workbench-sidebar">');
  return html.slice(
    start,
    html.indexOf('<div class="workbench-surface">', start)
  );
}

const screens = [
  { current: "global", screen: "global", counts: metadata.globalCounts },
  { current: "projects" },
  { current: "external-sources", screen: "sources" },
  { current: "nodes" },
  { current: "project:design" },
  { current: "settings", decks: [] as string[] },
] as const;

for (const props of screens) {
  test(`${props.current} renders the unified sidebar and bottom icon bar`, async () => {
    const sidebar = await renderShell(props);
    expect(sidebar).toContain("Skill Loom");
    expect(sidebar).toContain("my-skills");
    expect(sidebar).toContain("2 / 4");
    expect(sidebar).toContain('style="width:50%"');
    expect(sidebar).toMatch(/Projects<small class="nav-count">1<\/small>/);
    expect(sidebar).toMatch(/Remote<small class="nav-count">1<\/small>/);
    expect(sidebar).toContain('aria-controls="create-deck-form"');
    expect(sidebar).toContain('href="/project-decks/design"');
    expect(sidebar).toContain('aria-label="Projected targets"');
    expect(sidebar).toContain('aria-label="Maintenance"');
    expect(sidebar).toContain('aria-label="Switch language (EN / JA)"');
    expect(sidebar).toContain('href="/settings"');
    expect(sidebar.match(/aria-current="page"/g)).toHaveLength(1);
  });
}

test("Settings preserves Project decks from metadata and renders the bottom icon bar", async () => {
  const sidebar = await renderShell({ current: "settings", decks: [] });
  expect(sidebar).toContain('href="/project-decks/design"');
  expect(sidebar).toContain('aria-label="Projected targets"');
  expect(sidebar).toContain('aria-label="Settings"');
  expect(sidebar).toContain('aria-current="page"');
});

test("Japanese locale renders Remote as リモート in the unified sidebar", async () => {
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: () => '{"locale":"ja"}' },
  });
  try {
    const sidebar = await renderShell({ current: "nodes" });
    expect(sidebar).toContain("リモート");
    expect(sidebar).toContain("グローバル投影");
    expect(sidebar).toContain('aria-label="設定"');
  } finally {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: { getItem: () => '{"locale":"en"}' },
    });
  }
});

test("the meter prefers the counts owned by the screen", async () => {
  const sidebar = await renderShell({
    current: "global",
    screen: "global",
    counts: { active: 1, off: 0, archive: 0, total: 1 },
  });
  expect(sidebar).toContain("1 / 1");
});

test("CatalogMaintenanceButtons includes custom, external, and restore actions", async () => {
  const queryClient = new QueryClient();
  const rootRoute = createRootRoute();
  const route = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: () => <CatalogMaintenanceButtons />,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([route]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  await router.load();
  const enHtml = renderToStaticMarkup(
    <QueryClientProvider client={queryClient}>
      <UiSettingsProvider>
        <RouterProvider router={router} />
      </UiSettingsProvider>
    </QueryClientProvider>
  );
  expect(enHtml).toContain("Check custom updates");
  expect(enHtml).toContain("Check external updates");
  expect(enHtml).toContain("Restore all");

  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: () => '{"locale":"ja"}' },
  });
  try {
    const jaHtml = renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <UiSettingsProvider>
          <RouterProvider router={router} />
        </UiSettingsProvider>
      </QueryClientProvider>
    );
    expect(jaHtml).toContain("カスタム更新を確認");
    expect(jaHtml).toContain("外部ソースの更新を確認");
    expect(jaHtml).toContain("すべて復元");
  } finally {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: { getItem: () => '{"locale":"en"}' },
    });
  }
});

test("custom sidebar stays scrollable and keeps the shared bottom icon bar", async () => {
  const sidebar = await renderShell({
    current: "global",
    sidebar: <aside>Custom workspace files</aside>,
  });
  expect(sidebar).toContain('class="side-nav-scroll"');
  expect(sidebar).toContain("Custom workspace files");
  expect(sidebar).toContain('aria-label="Projected targets"');
  expect(sidebar).toContain('aria-label="Maintenance"');
  expect(sidebar).toContain('href="/settings"');
});

test("sidebar bottom bar displays persisted maintenance notices even when closed", async () => {
  setSidebarMaintenanceNotice("Apply failed: skills CLI failed");
  try {
    const sidebar = await renderShell({ current: "global" });
    expect(sidebar).toContain('role="status"');
    expect(sidebar).toContain("Apply failed: skills CLI failed");
  } finally {
    setSidebarMaintenanceNotice("");
  }
});
