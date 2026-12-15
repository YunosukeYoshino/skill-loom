import { expect } from "e2e";
import { describe, test } from "./fixtures.ts";

describe("settings", () => {
  test.beforeEach(async ({ app, screen }) => {
    await app.open("/settings");
    await screen.getByRole("group", "Language").waitFor();
  });

  test("switches the UI language and keeps it after reload", async ({
    app,
    screen,
  }) => {
    await screen.getByRole("button", "日本語").tap();
    await expect(screen.getByRole("heading", "設定")).toBeVisible();

    await app.open("/global");
    await expect(screen.getByRole("heading", "グローバルスキル")).toBeVisible();
  });

  test("remembers the external default view", async ({ app, screen }) => {
    await screen.getByRole("button", "List").tap();
    await app.open("/settings");

    await expect
      .poll(() =>
        screen.getByRole("button", "List").getAttribute("aria-pressed")
      )
      .toBe("true");
    await expect
      .poll(() =>
        screen.getByRole("button", "Grid").getAttribute("aria-pressed")
      )
      .toBe("false");
  });
});
