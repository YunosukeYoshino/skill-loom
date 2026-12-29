import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "e2e";
import type { Screen } from "e2e";
import { describe, sandbox, test } from "./fixtures.ts";

const demoPath = join(sandbox, "repos", "demo");

const registerByPath = async (
  screen: Screen,
  name: string,
  path = demoPath
) => {
  await screen.getByRole("button", "Enter path manually").tap();
  await screen.getByRole("textbox", "Absolute folder path").fill(path);
  await screen.getByRole("textbox", "Project name").fill(name);
  await screen.getByRole("button", "Register").tap();
};

describe("projects", () => {
  test.beforeEach(async ({ app, screen }) => {
    await app.open("/projects");
    await screen.getByText("No projects registered.").waitFor();
  });

  test("registers a folder by path with a deck", async ({ screen }) => {
    await screen.getByRole("button", "Enter path manually").tap();
    await screen.getByRole("textbox", "Absolute folder path").fill(demoPath);
    await screen.getByRole("textbox", "Project name").fill("demo");
    await screen.getByRole("combobox", "Deck (optional)").selectOption("web");
    await screen.getByRole("button", "Register").tap();

    await expect(screen.getByRole("heading", "demo")).toBeVisible();
    await expect(screen.getByRole("table", "Project skills")).toBeVisible();
  });

  test("rejects a folder that is already registered", async ({ screen }) => {
    await registerByPath(screen, "demo");
    await screen.getByRole("heading", "demo").waitFor();
    await screen.getByRole("button", "Add a project").tap();
    await registerByPath(screen, "demo-again");

    await expect(
      screen.getByText("Project path already registered", { exact: false })
    ).toBeVisible();
  });

  test("fills the form from the folder picker", async ({
    folderPicker,
    screen,
  }) => {
    folderPicker.reply({ status: 200, json: { path: demoPath } });
    await screen.getByRole("button", "Choose folder…").tap();

    await expect
      .poll(() => screen.getByRole("textbox", "Project name").inputValue())
      .toBe("demo");
    await screen.getByRole("button", "Register").tap();
    await expect(screen.getByRole("heading", "demo")).toBeVisible();
  });

  test("explains when the folder picker is unavailable", async ({ screen }) => {
    await screen.getByRole("button", "Choose folder…").tap();

    await expect(
      screen.getByText(
        "Folder selection is only available on macOS. Enter the path manually."
      )
    ).toBeVisible();
  });

  test("adds a catalog skill to the project", async ({ screen }) => {
    await registerByPath(screen, "demo");
    await screen.getByRole("checkbox", "Include beta in this project").check();
    await expect(screen.getByText("1 add · 0 remove")).toBeVisible();
    await screen.getByRole("button", "Apply changes").tap();

    await expect(
      screen
        .getByRole("table", "Project skills")
        .getByText(".agents/skills/beta")
    ).toBeVisible();
    await expect(screen.getByText("0 add · 0 remove")).toBeVisible();
    expect(
      existsSync(join(demoPath, ".agents", "skills", "beta", "SKILL.md"))
    ).toBe(true);
  });

  test("switches projects from the sidebar", async ({ screen }) => {
    const secondPath = join(sandbox, "repos", "second");
    mkdirSync(secondPath);
    await registerByPath(screen, "demo");
    await screen.getByRole("heading", "demo").waitFor();
    await screen.getByRole("button", "Add a project").tap();
    await registerByPath(screen, "second", secondPath);
    await expect(screen.getByRole("heading", "second")).toBeVisible();

    await screen.getByRole("button", "demo").tap();
    await expect(screen.getByRole("heading", "demo")).toBeVisible();
  });

  test("unregisters a project and keeps its files", async ({ screen }) => {
    await registerByPath(screen, "demo");
    await screen.getByRole("button", "Unregister (keep files)").tap();

    await expect(screen.getByText("No projects registered.")).toBeVisible();
    expect(existsSync(demoPath)).toBe(true);
  });
});

describe("projects in a small window", () => {
  test("keeps the selected project inside the sidebar list", async ({
    app,
    browser,
    screen,
  }) => {
    for (const index of [1, 2, 3, 4, 5, 6]) {
      const path = join(sandbox, "repos", `repo-${index}`);
      mkdirSync(path);
      writeFileSync(
        join(sandbox, "projects", `repo-${index}.json`),
        JSON.stringify({ name: `repo-${index}`, path })
      );
    }
    await app.open("/projects");
    await screen.getByRole("button", "Add a project").tap();
    await registerByPath(screen, "zulu");
    await expect(screen.getByRole("heading", "zulu")).toBeVisible();

    await expect
      .poll(() =>
        browser.evaluate(() => {
          const row = [
            ...document.querySelectorAll(
              ".workbench-project-row[aria-current]"
            ),
          ].find((element) => element.getClientRects().length > 0);
          const list = row?.closest("ul");
          if (!row || !list) return "no selected row";
          const inner = row.getBoundingClientRect();
          const outer = list.getBoundingClientRect();
          return inner.top >= outer.top - 1 && inner.bottom <= outer.bottom + 1
            ? "inside"
            : "outside";
        })
      )
      .toBe("inside");
  });
});
