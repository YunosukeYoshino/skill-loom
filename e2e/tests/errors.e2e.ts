import { expect } from "e2e";
import { describe, test } from "./fixtures.ts";

describe("error pages", () => {
  test("shows the not found page for an unknown path", async ({
    app,
    screen,
  }) => {
    await app.open("/no-such-page");

    await expect(screen.getByRole("heading", "Not found")).toBeVisible();
    await expect(
      screen.getByText("The requested page was not found.")
    ).toBeVisible();
  });

  test("shows the load failure when the global list cannot be read", async ({
    app,
    browser,
    screen,
  }) => {
    await browser.route({ method: "GET", url: "**/api/global" }, (route) =>
      route.fulfill({
        status: 500,
        json: { message: "e2e: global list unavailable" },
      })
    );

    await app.open("/global");

    await expect(screen.getByRole("heading", "Failed to load")).toBeVisible();
    await expect(
      screen.getByText("e2e: global list unavailable")
    ).toBeVisible();
  });
});
