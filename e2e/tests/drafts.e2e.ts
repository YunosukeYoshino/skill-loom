import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "e2e";
import { describe, sandbox, test } from "./fixtures.ts";

describe("drafts", () => {
  test.beforeEach(async ({ app, screen }) => {
    await app.open("/drafts");
    await screen.getByRole("checkbox", "draft-one").waitFor();
  });

  const lockedCustomSkills = (): string[] =>
    Object.keys(
      JSON.parse(
        readFileSync(join(sandbox, "catalog", "skills.lock.json"), "utf8")
      ).custom.skills
    );

  test("promotes a selected draft into the catalog", async ({ screen }) => {
    await screen.getByRole("checkbox", "draft-one").check();
    await screen
      .getByRole("group", "Bulk actions")
      .getByRole("button", "Promote draft")
      .tap();

    await expect(
      screen.getByText("Promoted drafts: draft-one", { exact: false })
    ).toBeVisible();
    await expect(screen.getByRole("checkbox", "draft-one")).toBeHidden();
    await expect.poll(lockedCustomSkills).toContain("draft-one");
    expect(existsSync(join(sandbox, "active", "draft-one"))).toBe(false);
  });

  test("promotes a draft and adds it to global skills", async ({ screen }) => {
    await screen.getByRole("checkbox", "draft-one").check();
    await screen
      .getByRole("group", "Bulk actions")
      .getByRole("button", "Promote and add to global")
      .tap();

    await expect(
      screen.getByText("Promoted and added to global skills: draft-one", {
        exact: false,
      })
    ).toBeVisible();
    await expect.poll(lockedCustomSkills).toContain("draft-one");
    await expect
      .poll(() => existsSync(join(sandbox, "active", "draft-one")))
      .toBe(true);
  });

  test("keeps promotion disabled until a draft is selected", async ({
    screen,
  }) => {
    await expect(
      screen
        .getByRole("group", "Bulk actions")
        .getByRole("button", "Promote draft")
    ).toBeDisabled();
    await expect(
      screen
        .getByRole("group", "Bulk actions")
        .getByRole("button", "Promote and add to global")
    ).toBeDisabled();
  });

  test("promotes the inspected draft without a bulk selection", async ({
    screen,
  }) => {
    await expect(screen.getByRole("link", "Open workspace")).toBeVisible();
    await screen
      .getByRole("group", "Promote this draft")
      .getByRole("button", "Promote draft")
      .tap();
    await expect.poll(lockedCustomSkills).toContain("draft-one");
    await expect(screen.getByRole("checkbox", "draft-one")).toBeHidden();
    expect(existsSync(join(sandbox, "active", "draft-one"))).toBe(false);
  });
});
