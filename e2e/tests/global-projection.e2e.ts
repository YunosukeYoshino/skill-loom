import { existsSync } from "node:fs";
import { join } from "node:path";
import { expect } from "e2e";
import { describe, sandbox, test } from "./fixtures.ts";
import {
  bulkOff,
  cellWidths,
  changeState,
  focusedRowPixels,
  openRestoreAll,
  pendingChanges,
  previewRestorePrevious,
  selectedRowPixels,
  stateRadio,
  tabThroughRowsBothWays,
} from "./global-page.ts";

describe("global projection", () => {
  test.beforeEach(async ({ app, screen }) => {
    await app.open("/global");
    await screen.getByRole("table", "Global skills").waitFor();
  });

  const projected = (dir: "active" | "archive", skill: string) =>
    existsSync(join(sandbox, dir, skill));

  test("shows an unavailable description without reactivating an external skill", async ({
    screen,
  }) => {
    await screen.getByRole("button", "ext-one").tap();
    const details = screen.getByRole("complementary", "Skill details");
    await expect(details.getByText("E2E external skill one")).toBeVisible();
    await changeState(screen, "ext-one", "Off");
    await expect(details.getByText("No description available.")).toBeVisible();
    await expect(stateRadio(screen, "ext-one", "Off")).toBeChecked();
    expect(projected("active", "ext-one")).toBe(false);
  });

  test("turns an off custom skill active on Sync", async ({ screen }) => {
    await changeState(screen, "gamma", "Active");

    await expect(screen.getByText("Installed (1): gamma")).toBeVisible();
    await expect(screen.getByText("4 active, 1 archive, 1 off")).toBeVisible();
    await expect(stateRadio(screen, "gamma", "Active")).toBeChecked();
    await expect.poll(() => projected("active", "gamma")).toBe(true);
  });

  test("archives an active custom skill on Sync", async ({ screen }) => {
    await changeState(screen, "beta", "Archive");

    await expect(screen.getByText("Archived (1): beta")).toBeVisible();
    await expect(screen.getByText("2 active, 2 archive, 2 off")).toBeVisible();
    await expect(stateRadio(screen, "alpha", "Active")).toBeChecked();
    await expect.poll(() => projected("archive", "beta")).toBe(true);
    await expect.poll(() => projected("active", "beta")).toBe(false);
  });

  test("turns an active custom skill off on Sync", async ({ screen }) => {
    await changeState(screen, "beta", "Off");

    await expect(screen.getByText("Turned off (1): beta")).toBeVisible();
    await expect(screen.getByText("2 active, 1 archive, 3 off")).toBeVisible();
    await expect(stateRadio(screen, "alpha", "Active")).toBeChecked();
    await expect.poll(() => projected("active", "beta")).toBe(false);
  });

  test("restores an archived skill on Sync", async ({ screen }) => {
    await changeState(screen, "delta", "Active");

    await expect(screen.getByText("Restored (1): delta")).toBeVisible();
    await expect(screen.getByText("4 active, 0 archive, 2 off")).toBeVisible();
    await expect.poll(() => projected("active", "delta")).toBe(true);
  });

  test("discards unsynced changes on Reset", async ({ screen }) => {
    await changeState(screen, "beta", "Off", "Reset");

    await expect(stateRadio(screen, "beta", "Active")).toBeChecked();
    await expect(pendingChanges(screen)).toBeHidden();
    await expect.poll(() => projected("active", "beta")).toBe(true);
  });

  test("shows the skills CLI failure when an external skill cannot be installed", async ({
    screen,
  }) => {
    await changeState(screen, "ext-two", "Active");

    await expect(
      screen.getByText("e2e: the skills CLI is stubbed", { exact: false })
    ).toBeVisible();
    await expect(screen.getByText("3 active, 1 archive, 2 off")).toBeVisible();
    await expect.poll(() => projected("active", "ext-two")).toBe(false);
  });

  test("turns every active skill off after confirming bulk off", async ({
    screen,
  }) => {
    await bulkOff(screen, "Turn all off");

    await expect(
      screen.getByText("Turned off all active skills", { exact: false })
    ).toBeVisible();
    await expect(screen.getByText("0 active, 1 archive, 5 off")).toBeVisible();
    await expect.poll(() => projected("active", "alpha")).toBe(false);
  });

  test("keeps active skills when bulk off is cancelled", async ({ screen }) => {
    await bulkOff(screen, "Cancel");

    await expect(
      screen.getByRole("dialog", "Turn all skills off")
    ).toBeHidden();
    await expect(screen.getByText("3 active, 1 archive, 2 off")).toBeVisible();
    await expect.poll(() => projected("active", "alpha")).toBe(true);
  });

  test("shows the restore plan before restoring all", async ({ screen }) => {
    const dialog = await openRestoreAll(screen);

    await expect(
      dialog.getByText("To restore (1): delta", { exact: false })
    ).toBeVisible();
    await expect(
      dialog.getByText("To install (2): ext-two, gamma", { exact: false })
    ).toBeVisible();
  });

  test("reports the skills CLI failure when restore all cannot install an external skill", async ({
    screen,
  }) => {
    const dialog = await openRestoreAll(screen);
    await dialog.getByRole("button", "Restore all").tap();

    await expect(
      screen.getByText("Apply failed: skills CLI failed", { exact: false })
    ).toBeVisible();
    await expect.poll(() => projected("active", "ext-two")).toBe(false);
  });

  test("keeps an active skill in the inspector until Sync", async ({
    screen,
  }) => {
    await screen.getByRole("button", "Active 3").tap();
    await screen.getByRole("button", "beta").tap();
    const details = screen.getByRole("radiogroup", "beta details state");
    await details.getByRole("radio", "Off").check();
    await expect(stateRadio(screen, "beta", "Off")).toBeChecked();
    await details.getByRole("radio", "Active").check();
    await expect(pendingChanges(screen)).toBeHidden();
  });

  test("filters the list to archived skills", async ({ screen }) => {
    await screen.getByRole("button", "Archive 1").tap();

    await expect(screen.getByRole("radiogroup", "delta state")).toBeVisible();
    await expect(screen.getByRole("radiogroup", "alpha state")).toBeHidden();
  });

  test("previews the previous active set from the bulk off toast", async ({
    screen,
  }) => {
    const preview = await previewRestorePrevious(screen);

    await expect(preview).toBeVisible();
    await expect(preview.getByText("alpha, beta, ext-one")).toHaveCount(2);
  });

  test("reports the skills CLI failure inside the restore preview", async ({
    screen,
  }) => {
    const preview = await previewRestorePrevious(screen);
    await preview.getByRole("button", "Run").tap();

    await expect(
      preview
        .getByRole("alert")
        .getByText("Restore failed: skills CLI failed", { exact: false })
    ).toBeVisible();
  });

  test("fills the selected row flush without curved corner artifacts", async ({
    app,
    browser,
    screen,
  }) => {
    const selected = "230,239,255,255";
    const flushSelectedRow = {
      corners: [selected, selected, selected, selected],
      leftEdge: selected,
    };
    await screen.getByRole("button", "delta").tap();
    expect(await selectedRowPixels(app, browser)).toEqual(flushSelectedRow);

    await screen
      .getByRole("complementary", "Skill details")
      .getByRole("radio", "Archive")
      .focus();
    expect(await selectedRowPixels(app, browser)).toEqual(flushSelectedRow);
  });

  const accent = "19,95,206,255";
  const unbrokenFocusRing = {
    corners: [accent, accent, accent, accent],
    edges: { top: [accent], bottom: [accent], left: [accent], right: [accent] },
  };

  test("orders active skills first, followed by off and archive alphabetically", async ({
    browser,
  }) => {
    const names = await browser.evaluate(() =>
      [...document.querySelectorAll(".nordic-global .skill-select")].map(
        (el) => el.textContent
      )
    );
    expect(names).toEqual([
      "alpha",
      "beta",
      "ext-one",
      "ext-two",
      "gamma",
      "delta",
    ]);
  });

  test("draws an unbroken focus ring on an unselected row", async ({
    app,
    browser,
    screen,
  }) => {
    await stateRadio(screen, "beta", "Active").press("Tab");
    await screen.getByRole("button", "ext-one", { pressed: false }).waitFor();

    expect(await focusedRowPixels(app, browser)).toEqual(unbrokenFocusRing);
  });

  test("draws an unbroken focus ring on the selected row", async ({
    app,
    browser,
    screen,
  }) => {
    await screen.getByRole("button", "delta").press("Enter");
    await screen.getByRole("button", "delta", { pressed: true }).waitFor();

    expect(await focusedRowPixels(app, browser)).toEqual(unbrokenFocusRing);
  });

  test("keeps the cells in place when a row takes focus", async ({
    browser,
    screen,
  }) => {
    const unfocused = await cellWidths(browser, "ext-one");
    await stateRadio(screen, "beta", "Active").press("Tab");

    await expect(screen.getByRole("button", "ext-one")).toBeFocused();
    expect(await cellWidths(browser, "ext-one")).toEqual(unfocused);
  });

  for (const width of [1440, 1200, 900, 390]) {
    test(`keeps the focused row clear of the fixed bars at ${width}px`, async ({
      app,
      browser,
      screen,
    }) => {
      const everyStopVisible = { hidden: [], stops: 12 };
      const bothWays = { down: everyStopVisible, up: everyStopVisible };
      await browser.setViewport({ width, height: 460 });
      await app.open("/global");
      expect(await tabThroughRowsBothWays(browser, screen)).toEqual(bothWays);

      await stateRadio(screen, "beta", "Off").check();
      await pendingChanges(screen).waitFor();
      expect(await tabThroughRowsBothWays(browser, screen)).toEqual(bothWays);
    });
  }
});
