import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "e2e";
import type { Screen } from "e2e";
import { describe, sandbox, test } from "./fixtures.ts";

const demoPath = join(sandbox, "repos", "demo");

const registerByPath = async (
  screen: Screen,
  name: string,
  path = demoPath,
  deck?: string
) => {
  await screen.getByRole("button", "Enter path manually").tap();
  await screen.getByRole("textbox", "Absolute folder path").fill(path);
  await screen.getByRole("textbox", "Project name").fill(name);
  if (deck)
    await screen.getByRole("combobox", "Deck (optional)").selectOption(deck);
  await screen.getByRole("button", "Register").tap();
};

const include = (screen: Screen, skill: string) =>
  screen.getByRole("checkbox", `Include ${skill} in this project`).check();

const writeSkill = (name: string, description: string) => {
  const skillDir = join(sandbox, "catalog", "skills", "dev", name);
  mkdirSync(skillDir, { recursive: true });
  writeFileSync(
    join(skillDir, "SKILL.md"),
    `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`
  );
};

const manifestSkills = () =>
  Object.keys(
    JSON.parse(
      readFileSync(join(demoPath, ".agents", "skill-loom.json"), "utf8")
    ).skills
  ).sort();

const hasSkill = (skill: string) =>
  existsSync(join(demoPath, ".agents", "skills", skill, "SKILL.md"));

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
        browser.evaluate(() =>
          [...document.querySelectorAll("ul:has([aria-current])")].flatMap(
            (list) => {
              const outer = list.getBoundingClientRect();
              return [
                ...list.querySelectorAll(
                  ".workbench-project-row[aria-current]"
                ),
              ]
                .map((row) => row.getBoundingClientRect())
                .filter((inner) => inner.height > 0)
                .map(
                  (inner) =>
                    inner.top >= outer.top - 1 &&
                    inner.bottom <= outer.bottom + 1
                );
            }
          )
        )
      )
      .toEqual([true]);
  });

  for (const size of [
    { width: 1440, height: 900 },
    { width: 1280, height: 600 },
    { width: 1100, height: 600 },
  ])
    test(`shows the whole Apply changes button at ${size.width}x${size.height}`, async ({
      app,
      browser,
      screen,
    }) => {
      writeSkill(
        "alpha",
        "Use this skill to review code with care. ".repeat(12)
      );
      for (const index of [1, 2, 3, 4, 5, 6, 7, 8])
        writeSkill(`row-${index}`, "Fills the list.");
      await browser.setViewport(size);
      await app.open("/projects");
      await registerByPath(screen, "demo");
      for (const skill of ["alpha", "beta", "delta", "gamma"])
        await include(screen, skill);
      await expect(screen.getByText("4 add · 0 remove")).toBeVisible();

      expect(
        await browser.evaluate(() => {
          const button = [...document.querySelectorAll("button")].find(
            (element) => element.textContent === "Apply changes"
          );
          if (!button) return "missing";
          document
            .querySelectorAll("*")
            .forEach((element) => element.scrollTo(0, 0));
          if (window.innerWidth <= 1200)
            button.scrollIntoView({ block: "nearest" });
          const box = button.getBoundingClientRect();
          const reachable = [box.top + 2, box.bottom - 2].every((y) =>
            button.contains(
              document.elementFromPoint(box.left + box.width / 2, y)
            )
          );
          return reachable ? "whole" : "cut off";
        })
      ).toBe("whole");
      await screen.getByRole("button", "Apply changes").tap();
      await expect
        .poll(manifestSkills)
        .toEqual(["alpha", "beta", "delta", "gamma"]);
    });
});

describe("project deck sync", () => {
  test.beforeEach(async ({ app, screen }) => {
    await app.open("/projects");
    await registerByPath(screen, "demo", demoPath, "web");
    await screen.getByRole("heading", "demo").waitFor();
  });

  const applyBeta = async (screen: Screen) => {
    await include(screen, "beta");
    await screen.getByRole("button", "Apply changes").tap();
    await expect(screen.getByText("0 add · 0 remove")).toBeVisible();
    await expect.poll(() => hasSkill("beta")).toBe(true);
  };

  test("syncs without asking when nothing is removed", async ({ screen }) => {
    await screen.getByRole("button", "Sync deck").tap();

    await expect(
      screen
        .getByRole("table", "Project skills")
        .getByText(".agents/skills/alpha")
    ).toBeVisible();
    await expect(screen.getByRole("dialog")).not.toBeVisible();
    expect(hasSkill("alpha")).toBe(true);
    expect(manifestSkills()).toEqual(["alpha"]);
  });

  test("names the removed skills and removes them once confirmed", async ({
    screen,
  }) => {
    await applyBeta(screen);
    await screen.getByRole("button", "Sync deck").tap();
    const dialog = screen.getByRole("dialog", "Sync demo with web?");
    await expect(dialog.getByText("beta")).toBeVisible();
    expect(hasSkill("beta")).toBe(true);
    await dialog.getByRole("button", "Sync and remove").tap();

    await expect.poll(() => hasSkill("beta")).toBe(false);
    await expect.poll(manifestSkills).toEqual(["alpha"]);
    expect(hasSkill("alpha")).toBe(true);
  });

  test("changes nothing when the sync is cancelled", async ({ screen }) => {
    await applyBeta(screen);
    const manifestFile = join(demoPath, ".agents", "skill-loom.json");
    const manifestBefore = readFileSync(manifestFile, "utf8");
    await screen.getByRole("button", "Sync deck").tap();
    const dialog = screen.getByRole("dialog", "Sync demo with web?");
    await dialog.getByRole("button", "Cancel").tap();

    await expect(dialog).not.toBeVisible();
    await expect(screen.getByRole("button", "Sync deck")).toBeEnabled();
    expect(readFileSync(manifestFile, "utf8")).toBe(manifestBefore);
    expect(hasSkill("beta")).toBe(true);
    expect(hasSkill("alpha")).toBe(false);
  });

  test("asks again when the deck changes after the approval", async ({
    browser,
    screen,
  }) => {
    await screen.getByRole("button", "Sync deck").tap();
    await expect.poll(() => hasSkill("alpha")).toBe(true);
    await applyBeta(screen);
    let deckChanged = false;
    await browser.route(
      { method: "POST", url: "**/api/projects/demo/sync" },
      (route) => {
        const { dryRun } = JSON.parse(route.request.postData ?? "{}");
        if (!dryRun && !deckChanged) {
          deckChanged = true;
          writeFileSync(
            join(sandbox, "catalog", "project-decks", "web.json"),
            JSON.stringify({ skills: [] })
          );
        }
        return route.fallback();
      }
    );
    await screen.getByRole("button", "Sync deck").tap();
    const dialog = screen.getByRole("dialog", "Sync demo with web?");
    await expect(dialog.getByText("beta", { exact: true })).toBeVisible();
    await dialog.getByRole("button", "Sync and remove").tap();

    await expect(dialog.getByText("alpha, beta")).toBeVisible();
    expect(hasSkill("alpha")).toBe(true);
    expect(hasSkill("beta")).toBe(true);
    await dialog.getByRole("button", "Sync and remove").tap();
    await expect.poll(manifestSkills).toEqual([]);
  });
});
