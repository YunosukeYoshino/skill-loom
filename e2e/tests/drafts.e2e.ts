import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "e2e";
import type { Screen } from "e2e";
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

  test("promotes a draft and adds it to global skills", async ({
    app,
    screen,
  }) => {
    const { globalCounts } = await fetch(
      new URL("/api/workbench", app.baseUrl)
    ).then((response) => response.json());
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
    await expect(
      screen.getByText(`${globalCounts.active + 1} / ${globalCounts.total + 1}`)
    ).toBeVisible();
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

  test("keeps the inspected draft after promoting another draft", async ({
    app,
    screen,
  }) => {
    for (const name of ["draft-two", "draft-three"]) {
      const dir = join(sandbox, "catalog", "drafts", "skills", "ideas", name);
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, "SKILL.md"),
        `---\nname: ${name}\ndescription: E2E draft ${name}\n---\n\n# ${name}\n`
      );
    }
    await app.open("/drafts");
    await screen.getByRole("button", "draft-two").tap();
    const details = screen.getByRole("complementary", "Draft details");
    await expect(details.getByRole("heading", "draft-two")).toBeVisible();

    await screen.getByRole("checkbox", "draft-one").check();
    await screen
      .getByRole("group", "Bulk actions")
      .getByRole("button", "Promote draft")
      .tap();

    await expect(screen.getByRole("checkbox", "draft-one")).toBeHidden();
    await expect(details.getByRole("heading", "draft-two")).toBeVisible();
  });

  test("forgets the check of a promoted draft", async ({ app, screen }) => {
    const writeDraft = (dirName: string, name: string) => {
      const dir = join(
        sandbox,
        "catalog",
        "drafts",
        "skills",
        "ideas",
        dirName
      );
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, "SKILL.md"),
        `---\nname: ${name}\ndescription: E2E draft ${name}\n---\n\n# ${name}\n`
      );
    };
    writeDraft("draft-two", "draft-two");
    await app.open("/drafts");
    await screen.getByRole("checkbox", "draft-one").check();
    await screen
      .getByRole("group", "Bulk actions")
      .getByRole("button", "Promote draft")
      .tap();
    await screen
      .getByRole("checkbox", "draft-one")
      .waitFor({ state: "hidden" });
    writeDraft("draft-one", "draft-reborn");

    await screen.getByRole("button", "draft-two").tap();
    await screen
      .getByRole("group", "Promote this draft")
      .getByRole("button", "Promote draft")
      .tap();

    await expect(
      screen.getByRole("checkbox", "draft-reborn")
    ).not.toBeChecked();
  });

  describe("with a same-named draft in another category", () => {
    test.beforeEach(async ({ app, screen }) => {
      const dir = join(
        sandbox,
        "catalog",
        "drafts",
        "skills",
        "zzz",
        "draft-one"
      );
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, "SKILL.md"),
        "---\nname: draft-one\ndescription: E2E twin draft\n---\n\n# Twin in zzz\n"
      );
      await app.open("/drafts");
      await screen.getByText("E2E twin draft").waitFor();
    });

    const lockedRepoPath = (): string | undefined =>
      JSON.parse(
        readFileSync(join(sandbox, "catalog", "skills.lock.json"), "utf8")
      ).custom.skills["draft-one"]?.repoPath;

    const rowIn = (screen: Screen, category: string) =>
      screen.getByRole("row").filter({ has: screen.getByText(category) });

    test("previews the draft whose row was selected", async ({ screen }) => {
      await rowIn(screen, "zzz").getByRole("button", "draft-one").tap();

      await expect(screen.getByRole("heading", "Twin in zzz")).toBeVisible();
      await expect(
        screen
          .getByRole("complementary", "Draft details")
          .getByText("skills/zzz/draft-one")
      ).toBeVisible();
    });

    test("opens the workspace of the previewed draft", async ({ screen }) => {
      await rowIn(screen, "ideas").getByRole("button", "draft-one").tap();
      await screen.getByRole("link", "Open workspace").tap();

      await expect(
        screen.getByRole("heading", "draft-one/SKILL.md")
      ).toBeVisible();
      await expect(
        screen.getByText("Use draft-one in end-to-end tests.")
      ).toBeVisible();
      await expect(screen.getByRole("heading", "Twin in zzz")).toBeHidden();
    });

    test("checks only the row that was clicked", async ({ screen }) => {
      await rowIn(screen, "zzz").getByRole("checkbox").check();

      await expect(rowIn(screen, "zzz").getByRole("checkbox")).toBeChecked();
      await expect(
        rowIn(screen, "ideas").getByRole("checkbox")
      ).not.toBeChecked();
    });

    test("promotes the previewed draft", async ({ screen }) => {
      await rowIn(screen, "ideas").getByRole("button", "draft-one").tap();
      await screen
        .getByRole("group", "Promote this draft")
        .getByRole("button", "Promote draft")
        .tap();

      await expect.poll(lockedRepoPath).toBe("skills/ideas/draft-one");
      expect(
        existsSync(
          join(sandbox, "catalog", "drafts", "skills", "zzz", "draft-one")
        )
      ).toBe(true);
    });
  });
});
