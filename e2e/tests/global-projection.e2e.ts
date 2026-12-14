import { existsSync } from "node:fs";
import { join } from "node:path";
import { expect } from "e2e";
import { describe, sandbox, test } from "./fixtures.ts";

describe("global projection", () => {
  test.beforeEach(async ({ app, screen }) => {
    await app.open("/global");
    await screen.getByRole("table", "Global skills").waitFor();
  });

  const pendingSync = "Unsynced changes";
  const projected = (dir: "active" | "archive", skill: string) =>
    existsSync(join(sandbox, dir, skill));

  test("turns an off custom skill active on Sync", async ({ screen }) => {
    await screen
      .getByRole("radiogroup", "gamma state")
      .getByRole("radio", "Active")
      .check();
    await screen
      .getByRole("status")
      .filter({ hasText: pendingSync })
      .getByRole("button", "Sync")
      .tap();

    await expect(screen.getByText("Installed (1): gamma")).toBeVisible();
    await expect(screen.getByText("4 active, 1 archive, 1 off")).toBeVisible();
    await expect(
      screen.getByRole("radiogroup", "gamma state").getByRole("radio", "Active")
    ).toBeChecked();
    await expect.poll(() => projected("active", "gamma")).toBe(true);
  });

  test("archives an active custom skill on Sync", async ({ screen }) => {
    await screen
      .getByRole("radiogroup", "beta state")
      .getByRole("radio", "Archive")
      .check();
    await screen
      .getByRole("status")
      .filter({ hasText: pendingSync })
      .getByRole("button", "Sync")
      .tap();

    await expect(screen.getByText("Archived (1): beta")).toBeVisible();
    await expect(screen.getByText("2 active, 2 archive, 2 off")).toBeVisible();
    await expect(
      screen.getByRole("radiogroup", "alpha state").getByRole("radio", "Active")
    ).toBeChecked();
    await expect.poll(() => projected("archive", "beta")).toBe(true);
    await expect.poll(() => projected("active", "beta")).toBe(false);
  });

  test("turns an active custom skill off on Sync", async ({ screen }) => {
    await screen
      .getByRole("radiogroup", "beta state")
      .getByRole("radio", "Off")
      .check();
    await screen
      .getByRole("status")
      .filter({ hasText: pendingSync })
      .getByRole("button", "Sync")
      .tap();

    await expect(screen.getByText("Turned off (1): beta")).toBeVisible();
    await expect(screen.getByText("2 active, 1 archive, 3 off")).toBeVisible();
    await expect(
      screen.getByRole("radiogroup", "alpha state").getByRole("radio", "Active")
    ).toBeChecked();
    await expect.poll(() => projected("active", "beta")).toBe(false);
  });

  test("restores an archived skill on Sync", async ({ screen }) => {
    await screen
      .getByRole("radiogroup", "delta state")
      .getByRole("radio", "Active")
      .check();
    await screen
      .getByRole("status")
      .filter({ hasText: pendingSync })
      .getByRole("button", "Sync")
      .tap();

    await expect(screen.getByText("Restored (1): delta")).toBeVisible();
    await expect(screen.getByText("4 active, 0 archive, 2 off")).toBeVisible();
    await expect.poll(() => projected("active", "delta")).toBe(true);
  });

  test("discards unsynced changes on Reset", async ({ screen }) => {
    await screen
      .getByRole("radiogroup", "beta state")
      .getByRole("radio", "Off")
      .check();
    await screen
      .getByRole("status")
      .filter({ hasText: pendingSync })
      .getByRole("button", "Reset")
      .tap();

    await expect(
      screen.getByRole("radiogroup", "beta state").getByRole("radio", "Active")
    ).toBeChecked();
    await expect(
      screen.getByRole("status").filter({ hasText: pendingSync })
    ).toBeHidden();
    await expect.poll(() => projected("active", "beta")).toBe(true);
  });

  test("shows the skills CLI failure when an external skill cannot be installed", async ({
    screen,
  }) => {
    await screen
      .getByRole("radiogroup", "ext-two state")
      .getByRole("radio", "Active")
      .check();
    await screen
      .getByRole("status")
      .filter({ hasText: pendingSync })
      .getByRole("button", "Sync")
      .tap();

    await expect(
      screen.getByText("e2e: the skills CLI is stubbed", { exact: false })
    ).toBeVisible();
    await expect(screen.getByText("3 active, 1 archive, 2 off")).toBeVisible();
    await expect.poll(() => projected("active", "ext-two")).toBe(false);
  });

  test("turns every active skill off after confirming bulk off", async ({
    screen,
  }) => {
    await screen.getByText("Bulk actions").tap();
    await screen.getByRole("button", "Turn all off").tap();
    await screen
      .getByRole("dialog", "Turn all skills off")
      .getByRole("button", "Turn all off")
      .tap();

    await expect(
      screen.getByText("Turned off all active skills", { exact: false })
    ).toBeVisible();
    await expect(screen.getByText("0 active, 1 archive, 5 off")).toBeVisible();
    await expect.poll(() => projected("active", "alpha")).toBe(false);
  });

  test("keeps active skills when bulk off is cancelled", async ({ screen }) => {
    await screen.getByText("Bulk actions").tap();
    await screen.getByRole("button", "Turn all off").tap();
    await screen
      .getByRole("dialog", "Turn all skills off")
      .getByRole("button", "Cancel")
      .tap();

    await expect(
      screen.getByRole("dialog", "Turn all skills off")
    ).toBeHidden();
    await expect(screen.getByText("3 active, 1 archive, 2 off")).toBeVisible();
    await expect.poll(() => projected("active", "alpha")).toBe(true);
  });

  test("shows the restore plan before restoring all", async ({ screen }) => {
    await screen.getByRole("banner").getByText("Settings").tap();
    await screen.getByRole("button", "Restore all").tap();

    const dialog = screen.getByRole("dialog", "Restore all tracked skills?");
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
    await screen.getByRole("banner").getByText("Settings").tap();
    await screen.getByRole("button", "Restore all").tap();
    await screen
      .getByRole("dialog", "Restore all tracked skills?")
      .getByRole("button", "Restore all")
      .tap();

    await expect(
      screen.getByText("Apply failed: skills CLI failed", { exact: false })
    ).toBeVisible();
    await expect.poll(() => projected("active", "ext-two")).toBe(false);
  });

  test("filters the list to archived skills", async ({ screen }) => {
    await screen.getByRole("button", "Archive 1").tap();

    await expect(screen.getByRole("radiogroup", "delta state")).toBeVisible();
    await expect(screen.getByRole("radiogroup", "alpha state")).toBeHidden();
  });

  test("previews the previous active set from the bulk off toast", async ({
    screen,
  }) => {
    await screen.getByText("Bulk actions").tap();
    await screen.getByRole("button", "Turn all off").tap();
    await screen
      .getByRole("dialog", "Turn all skills off")
      .getByRole("button", "Turn all off")
      .tap();
    await screen.getByText("0 active, 1 archive, 5 off").waitFor();

    await screen.getByRole("button", "Restore previous").tap();

    const preview = screen.getByRole(
      "dialog",
      "Apply last active configuration"
    );
    await expect(preview).toBeVisible();
    await expect(preview.getByText("alpha, beta, ext-one")).toHaveCount(2);
  });

  test("reports the skills CLI failure when restoring the previous active set", async ({
    screen,
  }) => {
    await screen.getByText("Bulk actions").tap();
    await screen.getByRole("button", "Turn all off").tap();
    await screen
      .getByRole("dialog", "Turn all skills off")
      .getByRole("button", "Turn all off")
      .tap();
    await screen.getByText("0 active, 1 archive, 5 off").waitFor();
    await screen.getByRole("button", "Restore previous").tap();

    await screen
      .getByRole("dialog", "Apply last active configuration")
      .getByRole("button", "Run")
      .tap();

    await expect(
      screen.getByText("Restore failed: skills CLI failed", { exact: false })
    ).toBeVisible();
  });
});
