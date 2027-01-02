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
import type { Project } from "@shared/project-types";
import { ConfirmProvider } from "@/components/dialog";
import { UiSettingsProvider } from "@/settings/react";
import { ProjectsPage } from "./projects";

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
