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
  props: Pick<WorkbenchShellProps, "current" | "screen" | "counts">
) {
  const queryClient = new QueryClient();
  queryClient.setQueryData(["workbench"], metadata);
  queryClient.setQueryData(["projects"], {
    projects: [{ name: "studio", path: "/repos/studio" }],
    decks: [],
    inventory: [],
  });
  const rootRoute = createRootRoute();
  const route = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: () => (
      <WorkbenchShell title="Screen" decks={["design"]} {...props}>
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
  return html.slice(start, html.indexOf("</aside>", start));
}

const screens = [
  { current: "global", screen: "global", counts: metadata.globalCounts },
  { current: "projects" },
  { current: "external-sources", screen: "sources" },
  { current: "project:design" },
] as const;

for (const props of screens) {
  test(`${props.current} renders the shared sidebar`, async () => {
    const sidebar = await renderShell(props);
    expect(sidebar).toContain("Skill Loom");
    expect(sidebar).toContain("my-skills");
    expect(sidebar).toContain("2 / 4");
    expect(sidebar).toContain('style="width:50%"');
    expect(sidebar).toMatch(/Projects<small class="nav-count">1<\/small>/);
    expect(sidebar).toContain('aria-controls="create-deck-form"');
    expect(sidebar).toContain('href="/project-decks/design"');
    expect(sidebar).toContain('href="/settings"');
    expect(sidebar.match(/aria-current="page"/g)).toHaveLength(1);
  });
}

test("Settings and projected targets stay reachable outside Global", async () => {
  const [global, ...others] = await Promise.all(screens.map(renderShell));
  expect(global).not.toContain("Codex 1");
  for (const sidebar of others) {
    expect(sidebar).toContain("Codex 1");
    expect(sidebar).toMatch(/<\/svg>Settings<\/a>/);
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
