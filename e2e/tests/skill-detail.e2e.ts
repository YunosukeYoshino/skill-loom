import { expect } from "e2e";
import { describe, test } from "./fixtures.ts";

describe("skill detail", () => {
  test("opens a catalog skill as view only", async ({ app, screen }) => {
    await app.open("/skills/alpha");

    await expect(screen.getByRole("heading", "alpha/SKILL.md")).toBeVisible();
    await expect(screen.getByText("This skill is view only.")).toBeVisible();
  });

  test("renders the skill body in Preview", async ({ app, screen }) => {
    await app.open("/skills/alpha");
    const content = screen.getByRole("region", "Content and diff");

    await expect(screen.getByRole("button", "Preview")).toBeEnabled();
    await expect(content.getByRole("heading", "alpha")).toBeVisible();
    await expect(
      content.getByText("Use alpha in end-to-end tests.")
    ).toBeVisible();
  });
});

describe("header search", () => {
  test("narrows the global list to matching skills", async ({
    app,
    screen,
  }) => {
    await app.open("/global");
    const table = screen.getByRole("table", "Global skills");
    await table.waitFor();
    await screen.getByRole("searchbox", "Search skills").fill("gam");

    await expect(table.getByRole("row")).toHaveCount(2);
    await expect(table.getByRole("radiogroup", "gamma state")).toBeVisible();
  });
});
