import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "e2e";
import type { Screen } from "e2e";
import { describe, letSkillsCliSucceed, sandbox, test } from "./fixtures.ts";

const source = "e2e-owner/e2e-skills";
const previewPath = `/external-preview?source=${encodeURIComponent(source)}`;

const appJson = async (baseUrl: string | undefined, path: string) => {
  const response = await fetch(new URL(path, baseUrl));
  return response.json();
};

const openSourcePage = async (
  app: { open: (path: string) => Promise<unknown> },
  screen: Screen
) => {
  await app.open(`/external-sources/${encodeURIComponent(source)}`);
  await screen.getByRole("heading", "ext-one").waitFor();
};

const fetchCandidates = async (screen: Screen) => {
  await screen.getByRole("button", "Add skills").tap();
  const dialog = screen.getByRole("dialog", "Add skills");
  await dialog
    .getByRole("textbox", "Or enter owner/repo or a GitHub URL")
    .fill(source);
  await dialog.getByRole("button", "Fetch candidates").tap();
};

const pickExtThree = async (screen: Screen) => {
  await screen.getByRole("checkbox", "ext-three").check();
};

describe("external skills", () => {
  test("fetches candidates from Add skills", async ({ app, screen }) => {
    await app.open("/global");
    await fetchCandidates(screen);

    await expect(
      screen.getByRole("heading", `Import external skills · ${source}`)
    ).toBeVisible();
    await expect(screen.getByRole("checkbox", "ext-three")).toBeVisible();
  });

  test("marks the candidates that are already installed", async ({
    app,
    screen,
  }) => {
    await app.open(previewPath);

    await expect(screen.getByText("Installed · Active")).toBeVisible();
    await expect(screen.getByText("Installed · Off")).toBeVisible();
    expect(
      await screen.getByText("Installed ·", { exact: false }).count()
    ).toBe(2);
  });

  test("explains a failed install and retries the same selection", async ({
    app,
    screen,
  }) => {
    await app.open(previewPath);
    await pickExtThree(screen);
    await screen.getByRole("button", "Install and add to global").tap();

    const failure = screen.getByRole("alert");
    await expect(failure.getByText("The import failed.")).toBeVisible();
    const stubOutput = failure.getByText("e2e: the skills CLI is stubbed", {
      exact: false,
    });
    await expect(stubOutput).not.toBeVisible();
    await failure.getByText("Error details").tap();
    await expect(stubOutput).toBeVisible();
    await expect(screen.getByRole("checkbox", "ext-three")).toBeChecked();
    await expect(screen.getByRole("checkbox", "ext-one")).not.toBeChecked();

    letSkillsCliSucceed();
    await failure.getByRole("button", "Retry").tap();
    await expect(
      screen.getByText("Imported external skills: ext-three")
    ).toBeVisible();
    expect(existsSync(join(sandbox, "active", "ext-three", "SKILL.md"))).toBe(
      true
    );
  });

  test("lands on the imported skill and refreshes the counts", async ({
    app,
    screen,
  }) => {
    letSkillsCliSucceed();
    const { globalCounts } = await appJson(app.baseUrl, "/api/workbench");
    const before = `${globalCounts.active} / ${globalCounts.total}`;
    const after = `${globalCounts.active + 1} / ${globalCounts.total + 1}`;
    await app.open("/global");
    await expect(screen.getByText(before)).toBeVisible();
    await fetchCandidates(screen);
    await pickExtThree(screen);
    await screen.getByRole("button", "Install and add to global").tap();

    await expect(screen.getByRole("heading", "ext-three")).toBeVisible();
    await expect(
      screen.getByText("Imported external skills: ext-three")
    ).toBeVisible();
    await expect(screen.getByText("Just imported")).toBeVisible();
    await expect(screen.getByText(after)).toBeVisible();
    await expect(
      screen.getByRole("region", "Skill inspection (SkillSpector)")
    ).toBeVisible();

    await screen
      .getByRole("navigation", "Sections")
      .getByRole("link", "Global skills", { exact: false })
      .tap();
    await expect(
      screen.getByText(`${globalCounts.active + 1} active`, { exact: false })
    ).toBeVisible();
    await expect(screen.getByText(after)).toBeVisible();
  });

  test("names only the new skill when the selection was partly installed", async ({
    app,
    screen,
  }) => {
    letSkillsCliSucceed();
    await app.open(previewPath);
    await screen.getByRole("checkbox", "ext-one").check();
    await pickExtThree(screen);
    await screen.getByRole("button", "Install and add to global").tap();

    await expect(
      screen.getByText("Imported external skills: ext-three")
    ).toBeVisible();
    expect(await screen.getByText("Just imported").count()).toBe(1);
    expect(existsSync(join(sandbox, "active", "ext-one", "SKILL.md"))).toBe(
      true
    );
  });

  test("says that nothing is new when the selection was installed", async ({
    app,
    screen,
  }) => {
    letSkillsCliSucceed();
    await app.open(previewPath);
    await screen.getByRole("checkbox", "ext-one").check();
    await screen.getByRole("button", "Install and add to global").tap();

    await expect(
      screen.getByText("Nothing new was added.", { exact: false })
    ).toBeVisible();
    await expect(screen.getByText("Just imported")).not.toBeVisible();
  });

  test("adds a candidate to a deck without installing", async ({
    app,
    screen,
  }) => {
    await app.open(`${previewPath}&deck=web`);
    await pickExtThree(screen);
    await screen.getByRole("button", "Add to deck only").tap();

    await expect(
      screen.getByText("Added to deck: ext-three (2 skills)")
    ).toBeVisible();
    await expect(screen.getByRole("checkbox", "ext-three")).toBeChecked();
    await expect
      .poll(() =>
        readFileSync(
          join(sandbox, "catalog", "project-decks", "web.json"),
          "utf8"
        ).includes("ext-three")
      )
      .toBe(true);
  });
});

describe("external sources", () => {
  test("pins a source to the top", async ({ app, screen }) => {
    await app.open("/external-sources");
    await screen.getByRole("button", `Pin ${source} to the top`).tap();

    await expect(screen.getByRole("button", `Unpin ${source}`)).toBeVisible();
    await expect(screen.getByRole("button", "Pinned 1")).toBeVisible();
  });

  test("lists upstream updates after Fetch all", async ({
    app,
    browser,
    screen,
  }) => {
    const listed = await appJson(app.baseUrl, "/api/external-sources");
    await browser.route(
      { method: "POST", url: "**/api/external-sources/check-all-updates" },
      (route) =>
        route.fulfill({
          status: 200,
          json: {
            ...listed,
            sources: listed.sources.map((row: object) => ({
              ...row,
              checked: true,
              updatable: ["ext-one"],
            })),
          },
        })
    );
    await app.open("/external-sources");
    await screen.getByRole("button", "Fetch all").tap();

    await expect(screen.getByText("Skill updates detected: 1")).toBeVisible();
    await expect(screen.getByRole("button", "Updates 1")).toBeVisible();
  });

  test("reports the skills CLI failure when turning a source skill on", async ({
    app,
    screen,
  }) => {
    await openSourcePage(app, screen);
    await screen.getByRole("checkbox", "All global on (1/2)").tap();

    await expect(
      screen.getByText("e2e: the skills CLI is stubbed", { exact: false })
    ).toBeVisible();
    await expect(
      screen.getByRole("checkbox", "All global on (1/2)")
    ).not.toBeChecked();
  });

  test("installs an available skill from the source page", async ({
    app,
    screen,
  }) => {
    letSkillsCliSucceed();
    const { globalCounts } = await appJson(app.baseUrl, "/api/workbench");
    await openSourcePage(app, screen);
    await pickExtThree(screen);
    await screen.getByRole("button", "Install selected").tap();

    await expect(screen.getByText("Just imported")).toBeVisible();
    await expect(
      screen.getByText(`${globalCounts.active + 1} / ${globalCounts.total + 1}`)
    ).toBeVisible();
  });

  test("turns a source skill off globally", async ({ app, screen }) => {
    const { globalCounts } = await appJson(app.baseUrl, "/api/workbench");
    await openSourcePage(app, screen);
    await expect(
      screen.getByText(`${globalCounts.active} / ${globalCounts.total}`)
    ).toBeVisible();
    await screen.getByRole("checkbox", "Global").first().uncheck();

    await expect(
      screen.getByRole("checkbox", "All global on (0/2)")
    ).toBeVisible();
    await expect
      .poll(() => existsSync(join(sandbox, "active", "ext-one")))
      .toBe(false);
    await expect(
      screen.getByText(`${globalCounts.active - 1} / ${globalCounts.total}`)
    ).toBeVisible();
  });
});
