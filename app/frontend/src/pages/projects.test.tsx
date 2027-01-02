import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { Project, ProjectList } from "@shared/project-types";
import { ConfirmProvider } from "@/components/dialog";
import { UiSettingsProvider } from "@/settings/react";
import {
  applyProjectRegistration,
  ProjectsPage,
  resolveSelectedProject,
} from "./projects";

test("project name input patterns use valid Unicode Sets syntax", async () => {
  const source = await Bun.file(
    new URL("./projects.tsx", import.meta.url)
  ).text();
  const patterns = [...source.matchAll(/\bpattern="([^"]+)"/g)];
  expect(patterns.length).toBeGreaterThan(0);
  for (const [, pattern] of patterns) {
    const projectName = new RegExp(`^(?:${pattern})$`, "v");
    for (const valid of ["a", "0", "my-project", "a" + "-".repeat(62) + "z"]) {
      expect(projectName.test(valid)).toBe(true);
    }
    for (const invalid of [
      "",
      "-project",
      "project-",
      "My-project",
      "a_b",
      "a".repeat(65),
    ]) {
      expect(projectName.test(invalid)).toBe(false);
    }
  }
});

async function renderProjects(projects: Project[]) {
  const queryClient = new QueryClient();
  queryClient.setQueryData(["projects"], {
    projects,
    decks: [],
    inventory: [],
  });
  const rootRoute = createRootRoute();
  const route = createRoute({
    getParentRoute: () => rootRoute,
    path: "/projects",
    component: ProjectsPage,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([route]),
    history: createMemoryHistory({ initialEntries: ["/projects"] }),
  });
  await router.load();
  return renderToStaticMarkup(
    <QueryClientProvider client={queryClient}>
      <UiSettingsProvider>
        <ConfirmProvider>
          <RouterProvider router={router} />
        </ConfirmProvider>
      </UiSettingsProvider>
    </QueryClientProvider>
  );
}

test("Projects starts with folder selection and keeps manual path entry available", async () => {
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: () => '{"locale":"en"}' },
  });
  try {
    const empty = await renderProjects([]);
    expect(empty).toContain("Choose folder…");
    expect(empty).toContain("Enter path manually");
    expect(empty).not.toContain("Project name");
    expect(empty).not.toContain("Deck (optional)");
    expect(empty).toContain("No projects registered.");

    const registered = await renderProjects([
      { name: "studio", path: "/repos/studio" },
    ]);
    expect(registered).toContain('title="/repos/studio"');
    expect(registered).toContain(">studio</span>");
    expect(registered).toContain('aria-current="true"');
    expect(registered).toContain('aria-label="Add a project"');
    expect(registered).toContain("Register project");
    expect(registered).not.toContain("Select a project");
    expect(registered).not.toContain("No projects registered.");
  } finally {
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});

test("registering while initial projects fetch is in flight cancels stale response and keeps the new project selected", async () => {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  let resolveStale!: (value: ProjectList) => void;
  let calls = 0;
  const queryFn = () => {
    calls += 1;
    if (calls === 1) {
      return new Promise<ProjectList>((resolve) => {
        resolveStale = resolve;
      });
    }
    return Promise.resolve<ProjectList>({
      projects: [
        { name: "alpha", path: "/repos/alpha" },
        { name: "zulu", path: "/repos/zulu" },
      ],
      inventory: [],
      decks: [],
    });
  };

  // Start an initial fetch with an empty cache and keep it in flight.
  const staleFetch = qc
    .fetchQuery({ queryKey: ["projects"], queryFn })
    .catch(() => null);
  expect(qc.getQueryData<ProjectList>(["projects"])).toBeUndefined();

  // Registration completes before the initial fetch settles.
  await applyProjectRegistration(qc, { name: "zulu", path: "/repos/zulu" });

  // Even when the pre-registration response arrives late, it must not overwrite cache or selection.
  resolveStale({
    projects: [{ name: "alpha", path: "/repos/alpha" }],
    inventory: [],
    decks: [],
  });
  await staleFetch;

  const cached = qc.getQueryData<ProjectList>(["projects"]);
  expect(cached?.projects.map((p) => p.name)).toContain("zulu");
  expect(
    resolveSelectedProject({
      selected: "zulu",
      adding: false,
      projects: cached?.projects ?? [],
      isFetching: false,
    })
  ).toBe("zulu");

  // While a refetch is in flight before the new project is in the list, keep selected intact.
  expect(
    resolveSelectedProject({
      selected: "zulu",
      adding: false,
      projects: [{ name: "alpha", path: "/repos/alpha" }],
      isFetching: true,
    })
  ).toBe("zulu");
});
