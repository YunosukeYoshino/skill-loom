import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "e2e";
import { describe, sandbox, test } from "./fixtures.ts";

describe("presets", () => {
  test.beforeEach(async ({ app, screen }) => {
    await app.open("/global");
    await screen.getByRole("table", "Global skills").waitFor();
    await screen.getByRole("group").getByText("Presets").first().tap();
    await screen.getByRole("combobox", "Select a preset").waitFor();
  });

  const presetFile = (name: string) => join(sandbox, "presets", `${name}.json`);
  const presetSkills = (name: string): string[] =>
    JSON.parse(readFileSync(presetFile(name), "utf8")).skills;

  test("applies a saved preset after the preview", async ({ screen }) => {
    await screen.getByRole("button", "Apply").tap();
    const preview = screen.getByRole("dialog", "Apply preset “focus”");
    await expect(preview).toBeVisible();
    await preview.getByRole("button", "Run").tap();

    await expect(screen.getByText("Applied preset: focus")).toBeVisible();
    await expect(
      screen.getByRole("radiogroup", "gamma state").getByRole("radio", "Active")
    ).toBeChecked();
    await expect(
      screen.getByRole("radiogroup", "beta state").getByRole("radio", "Active")
    ).not.toBeChecked();
    await expect
      .poll(() => existsSync(join(sandbox, "active", "gamma")))
      .toBe(true);
  });

  test("leaves skills unchanged when the preview is cancelled", async ({
    screen,
  }) => {
    await screen.getByRole("button", "Apply").tap();
    const preview = screen.getByRole("dialog", "Apply preset “focus”");
    await preview.getByRole("button", "Cancel").tap();

    await expect(preview).toBeHidden();
    await expect(screen.getByText("3 active, 1 archive, 2 off")).toBeVisible();
    await expect(
      screen.getByRole("radiogroup", "gamma state").getByRole("radio", "Off")
    ).toBeChecked();
  });

  test("saves the active set as a new preset", async ({ screen }) => {
    await screen.getByRole("button", "Save").tap();
    await screen.getByRole("menuitem", "Save as new…").tap();
    const modal = screen.getByRole("dialog", "Save as new preset");
    await modal.getByRole("textbox", "New preset name").fill("daily");
    await modal.getByRole("button", "Save").tap();

    await expect(
      screen.getByText("Saved preset: daily (3 skills)")
    ).toBeVisible();
    await expect
      .poll(() => presetSkills("daily").sort())
      .toEqual(["alpha", "beta", "ext-one"]);
  });

  test("refuses to save a new preset under an existing name", async ({
    screen,
  }) => {
    await screen.getByRole("button", "Save").tap();
    await screen.getByRole("menuitem", "Save as new…").tap();
    const modal = screen.getByRole("dialog", "Save as new preset");
    await modal.getByRole("textbox", "New preset name").fill("focus");
    await modal.getByRole("button", "Save").tap();

    await expect(
      screen.getByText("Preset already exists: focus")
    ).toBeVisible();
    await expect
      .poll(() => presetSkills("focus").sort())
      .toEqual(["alpha", "gamma"]);
  });

  test("overwrites the selected preset with the active set", async ({
    screen,
  }) => {
    await screen.getByRole("button", "Save").tap();
    await screen.getByRole("menuitem", "Overwrite").tap();

    await expect(
      screen.getByText("Saved preset: focus (3 skills)")
    ).toBeVisible();
    await expect
      .poll(() => presetSkills("focus").sort())
      .toEqual(["alpha", "beta", "ext-one"]);
  });

  test("deletes the selected preset after confirmation", async ({ screen }) => {
    await screen.getByRole("button", "Delete").tap();
    const confirm = screen.getByRole("dialog", "Delete preset “focus”?");
    await confirm.getByRole("button", "Delete preset").tap();

    await expect(screen.getByText("Deleted preset: focus")).toBeVisible();
    await expect(
      screen.getByRole("combobox", "Select a preset")
    ).toBeDisabled();
    await expect.poll(() => existsSync(presetFile("focus"))).toBe(false);
  });

  test("keeps the preset when deletion is cancelled", async ({ screen }) => {
    await screen.getByRole("button", "Delete").tap();
    const confirm = screen.getByRole("dialog", "Delete preset “focus”?");
    await confirm.getByRole("button", "Keep preset").tap();

    await expect(confirm).toBeHidden();
    await expect
      .poll(() => screen.getByRole("combobox", "Select a preset").inputValue())
      .toBe("focus");
    expect(existsSync(presetFile("focus"))).toBe(true);
  });
});
