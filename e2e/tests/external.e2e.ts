import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "e2e";
import type { App, Screen } from "e2e";
import type { Browser } from "@e2e-dev/web";
import { describe, letSkillsCliSucceed, sandbox, test } from "./fixtures.ts";
import { cornerPoints, pixelsAt } from "./pixels.ts";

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

const candidateListCorners = async (app: App, browser: Browser) => {
  const list = await browser.evaluate(() => {
    const rows = document
      .querySelector('input[aria-label="ext-two"]')
      ?.closest("[data-selected]")?.parentElement;
    if (!rows) throw new Error("no candidate list");
    const { left, right, top, bottom } = rows.getBoundingClientRect();
    return { left, right, top, bottom };
  });
  const pixels = await pixelsAt(
    app,
    browser,
    [1, 3, 4].flatMap((inset) => cornerPoints(list, inset))
  );
  return {
    outside: pixels.slice(0, 4),
    line: pixels.slice(4, 8),
    focusRing: pixels.slice(8, 12),
  };
};

const holdInstall = async (browser: Browser) => {
  const { promise: released, resolve: release } = Promise.withResolvers<void>();
  const { promise: started, resolve: start } = Promise.withResolvers<void>();
  await browser.route(
    { method: "POST", url: "**/api/external/install" },
    async (route) => {
      start();
      await released;
      return route.fallback();
    }
  );
  return { release, started };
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

  test("keeps the rows inside the rounded corners of the candidate list", async ({
    app,
    browser,
    screen,
  }) => {
    const white = "255,255,255,255";
    const accent = "19,95,206,255";
    const allWhite = [white, white, white, white];
    await app.open(previewPath);
    await screen.getByRole("checkbox", "ext-two").waitFor();

    const unselected = await candidateListCorners(app, browser);
    expect(unselected.outside).toEqual(allWhite);
    expect(unselected.line).not.toContain(white);

    await screen.getByRole("button", "Select all").tap();
    const selected = await candidateListCorners(app, browser);
    expect(selected.outside).toEqual(allWhite);

    await screen.getByRole("searchbox", "Filter skills…").fill("ext-two");
    await expect(screen.getByRole("checkbox", "ext-one")).not.toBeVisible();
    await screen.getByRole("checkbox", "ext-two").focus();
    const focused = await candidateListCorners(app, browser);
    expect(focused.outside).toEqual(allWhite);
    expect(focused.focusRing).toEqual([accent, accent, accent, accent]);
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

  test("still names the new skill when the candidates reload meanwhile", async ({
    app,
    browser,
    screen,
  }) => {
    letSkillsCliSucceed();
    const install = await holdInstall(browser);
    await browser.clock.install();
    await app.open(previewPath);
    await pickExtThree(screen);
    await screen.getByRole("button", "Install and add to global").tap();
    await install.started;
    const placed = await fetch(new URL("/api/external/install", app.baseUrl), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source, skills: ["ext-three"] }),
    });
    expect(placed.status).toBe(200);
    await browser.clock.fastForward(6_000);
    await browser.evaluate(() =>
      window.dispatchEvent(new Event("visibilitychange"))
    );
    await expect
      .poll(() => screen.getByText("Installed · Active").count())
      .toBe(2);
    install.release();

    await expect(
      screen.getByText("Imported external skills: ext-three")
    ).toBeVisible();
    await expect(screen.getByText("Just imported")).toBeVisible();
  });

  test("stays on the page opened while the import was running", async ({
    app,
    browser,
    screen,
  }) => {
    letSkillsCliSucceed();
    const { globalCounts } = await appJson(app.baseUrl, "/api/workbench");
    const install = await holdInstall(browser);
    await openSourcePage(app, screen);
    await pickExtThree(screen);
    await screen.getByRole("button", "Install selected").tap();
    await install.started;
    await screen
      .getByRole("navigation", "Sections")
      .getByRole("link", "Global skills", { exact: false })
      .tap();
    await expect(
      screen.getByText(`${globalCounts.active} active`, { exact: false })
    ).toBeVisible();
    install.release();

    await expect(
      screen.getByText(`${globalCounts.active + 1} / ${globalCounts.total + 1}`)
    ).toBeVisible();
    expect(await browser.evaluate(() => window.location.pathname)).toBe(
      "/global"
    );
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

  test("drops a failed install when another source opens", async ({
    app,
    browser,
    screen,
  }) => {
    const detail = await appJson(
      app.baseUrl,
      `/api/external-sources/${encodeURIComponent(source)}`
    );
    await browser.route(
      { method: "GET", url: "**/api/external-sources/e2e-owner/other" },
      (route) =>
        route.fulfill({
          status: 200,
          json: { ...detail, source: "e2e-owner/other" },
        })
    );
    await openSourcePage(app, screen);
    await pickExtThree(screen);
    await screen.getByRole("button", "Install selected").tap();
    await expect(screen.getByText("The import failed.")).toBeVisible();

    await browser.evaluate(() => {
      window.history.pushState({}, "", "/external-sources/e2e-owner%2Fother");
      return true;
    });

    await expect(screen.getByRole("heading", "e2e-owner/other")).toBeVisible();
    await expect(screen.getByRole("checkbox", "ext-three")).toBeVisible();
    await expect(screen.getByRole("checkbox", "ext-three")).not.toBeChecked();
    await expect(screen.getByText("The import failed.")).not.toBeVisible();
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
