import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "e2e";
import { describe, sandbox, test } from "./fixtures.ts";

describe("project deck", () => {
  const deckFile = (name: string) =>
    join(sandbox, "catalog", "project-decks", `${name}.json`);
  const active = (skill: string) => existsSync(join(sandbox, "active", skill));

  test("applies the deck as the active set", async ({ app, screen }) => {
    await app.open("/project-decks/web");
    await screen.getByRole("button", "Apply this deck").tap();

    await expect(screen.getByText("Applied: active target 1")).toBeVisible();
    await expect.poll(() => active("alpha")).toBe(true);
    await expect.poll(() => active("beta")).toBe(false);
  });

  test("adds the deck skills on top of the active set", async ({
    app,
    screen,
  }) => {
    await app.open("/project-decks/web");
    await screen.getByRole("button", "Add to global").tap();

    await expect(screen.getByText("Applied: active target 3")).toBeVisible();
    expect(active("alpha")).toBe(true);
    expect(active("beta")).toBe(true);
  });

  test("saves catalog skills into the deck", async ({ app, screen }) => {
    await app.open("/project-decks/web?catalog=true");
    await screen.getByRole("checkbox", "gamma").check();
    await screen.getByRole("button", "Save deck").tap();

    await expect(screen.getByText("Saved deck: 2 direct skills")).toBeVisible();
    await expect
      .poll(() => JSON.parse(readFileSync(deckFile("web"), "utf8")).skills)
      .toEqual(["alpha", "gamma"]);
  });

  test("clears and restores the selection before applying it", async ({
    app,
    screen,
  }) => {
    await app.open("/project-decks/web");
    await screen.getByRole("button", "Clear all").tap();
    await expect(screen.getByRole("checkbox", "alpha")).not.toBeChecked();
    await expect(screen.getByRole("button", "Apply this deck")).toBeDisabled();

    await screen.getByRole("button", "Select all").tap();
    await expect(screen.getByRole("checkbox", "alpha")).toBeChecked();
    await expect(screen.getByRole("button", "Add to global")).toBeEnabled();
  });

  test("copies the install commands", async ({ app, browser, screen }) => {
    await browser.addInitScript(() => {
      navigator.clipboard.writeText = (text) => {
        document.documentElement.dataset.copied = text;
        return Promise.resolve();
      };
    });
    await app.open("/project-decks/web");
    await screen.getByRole("button", "Copy commands").tap();

    await expect(screen.getByRole("button", "Copied")).toBeVisible();
    expect(
      await browser.evaluate(
        () => document.documentElement.dataset.copied ?? null
      )
    ).toContain("alpha");
  });

  test("states that the install commands cover the whole deck", async ({
    app,
    screen,
  }) => {
    await app.open("/project-decks/web");
    await expect(screen.getByText("Entire deck (1 skill)")).toBeVisible();

    await screen.getByRole("button", "Clear all").tap();
    await expect(screen.getByRole("checkbox", "alpha")).not.toBeChecked();
    await expect(screen.getByText("Entire deck (1 skill)")).toBeVisible();
  });

  test("opens a deck from the Projects sidebar", async ({ app, screen }) => {
    await app.open("/projects");
    await screen
      .getByRole("navigation", "Sections")
      .getByRole("link", "web", { exact: false })
      .tap();

    await expect(screen.getByRole("heading", "web deck")).toBeVisible();
  });

  test("creates an empty deck from the sidebar", async ({ app, screen }) => {
    await app.open("/global");
    await screen.getByRole("button", "+ Deck").tap();
    await screen.getByRole("textbox", "New deck name").fill("mobile");
    await screen.getByRole("button", "Create").tap();

    await expect(screen.getByRole("heading", "mobile deck")).toBeVisible();
    await expect.poll(() => existsSync(deckFile("mobile"))).toBe(true);
  });

  test("refuses a deck name that already exists", async ({ app, screen }) => {
    await app.open("/global");
    await screen.getByRole("button", "+ Deck").tap();
    await screen.getByRole("textbox", "New deck name").fill("web");
    await screen.getByRole("button", "Create").tap();

    await expect(
      screen.getByText("Project deck already exists: web")
    ).toBeVisible();
    await expect(screen.getByRole("heading", "Global skills")).toBeVisible();
  });
});
