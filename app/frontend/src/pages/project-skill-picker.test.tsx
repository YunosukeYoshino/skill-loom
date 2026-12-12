import { expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import type { ProjectStatus } from "@shared/project-types";
import { UiSettingsProvider } from "@/settings/react";
import {
  applyProjectSkillSelection,
  ProjectSkillPicker,
} from "./project-skill-picker";

test("selection reuses individual project operations and reports partial failures", async () => {
  const calls: string[][] = [];
  const failures = await applyProjectSkillSelection(
    { project: "studio", add: ["first", "second"], remove: ["old"] },
    async (project, name, action) => {
      calls.push([project, name, action]);
      if (name === "first") throw new Error("Unavailable");
    }
  );
  expect(calls).toEqual([
    ["studio", "first", "install"],
    ["studio", "second", "install"],
    ["studio", "old", "remove"],
  ]);
  expect([...failures]).toEqual([["first", "Unavailable"]]);
});

test("picker lists inventory and checks installed skills without selecting other inventory", () => {
  const status: ProjectStatus = {
    project: { name: "studio", path: "/repos/studio" },
    state: "ready",
    dirty: false,
    plan: [],
    skills: [
      {
        name: "installed",
        displayName: "Installed skill",
        description: "Project description",
        state: "managed",
        managed: true,
        globalActive: false,
        inventory: true,
        available: true,
        importable: false,
        locations: [".agents/skills/installed"],
        sourceVersion: null,
      },
    ],
  };
  const client = new QueryClient();
  client.setQueryData(["global", true], {
    rows: [{ name: "candidate", description: "Catalog description" }],
  });
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  let html: string;
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: () => '{"locale":"en"}' },
  });
  try {
    html = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <UiSettingsProvider>
          <ProjectSkillPicker
            status={status}
            inventory={["installed", "candidate"]}
            busy={false}
            onApply={async () => new Map()}
          />
        </UiSettingsProvider>
      </QueryClientProvider>
    );
  } finally {
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
  expect(html).toContain('type="search"');
  expect(html).toContain("Project description");
  expect(html).toContain("Catalog description");
  expect(html.match(/<input[^>]*checked=""/g)).toHaveLength(1);
  expect(html).toMatch(
    /<input[^>]*aria-label="[^"]*installed[^"]*"[^>]*checked=""/
  );
});
