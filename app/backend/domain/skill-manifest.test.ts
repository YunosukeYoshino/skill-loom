import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NotFoundError, ValueError } from "./errors";
import {
  buildDeckManifest,
  listAvailableDecks,
  listExposedSkills,
  readExposedSkill,
  readExposedSkillFile,
  resolveExposedBlob,
} from "./skill-manifest";

describe("skill-manifest", () => {
  let root: string;
  let prevCatalogDir: string | undefined;
  let prevExplicit: string | undefined;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "skill-loom-manifest-"));
    prevCatalogDir = process.env.MY_SKILLS_CATALOG_DIR;
    prevExplicit = process.env.MY_SKILLS_CATALOG_EXPLICIT;
    process.env.MY_SKILLS_CATALOG_DIR = root;
    process.env.MY_SKILLS_CATALOG_EXPLICIT = "1";

    mkdirSync(join(root, "skills/core/alpha/references"), { recursive: true });
    mkdirSync(join(root, "skills/core/beta"), { recursive: true });
    mkdirSync(join(root, "drafts/skills/core/secret-draft"), {
      recursive: true,
    });
    mkdirSync(join(root, "project-decks"), { recursive: true });
    mkdirSync(join(root, "shared-decks"), { recursive: true });

    writeFileSync(
      join(root, "skills/core/alpha/SKILL.md"),
      "---\nname: alpha\ndescription: Alpha helper skill\n---\n\n# Alpha\nUse references/guide.md.\n"
    );
    writeFileSync(
      join(root, "skills/core/alpha/references/guide.md"),
      "# Alpha Guide\nStep 1.\n"
    );
    writeFileSync(
      join(root, "skills/core/beta/SKILL.md"),
      "---\nname: beta\ndescription: Beta private skill\n---\n\n# Beta\n"
    );
    writeFileSync(
      join(root, "drafts/skills/core/secret-draft/SKILL.md"),
      "---\nname: secret-draft\ndescription: Unpromoted draft\n---\n"
    );

    writeFileSync(
      join(root, "skills.lock.json"),
      JSON.stringify(
        {
          version: 1,
          custom: {
            repo: "example/catalog",
            skills: {
              alpha: { repoPath: "skills/core/alpha", category: "core" },
              beta: { repoPath: "skills/core/beta", category: "core" },
            },
          },
          external: {},
          vendor: {},
        },
        null,
        2
      )
    );
    writeFileSync(
      join(root, "project-decks/remote-public.json"),
      JSON.stringify({
        name: "remote-public",
        description: "Safe skills for remote agents",
        skills: ["alpha"],
      })
    );
    writeFileSync(
      join(root, "project-decks/private-only.json"),
      JSON.stringify({
        name: "private-only",
        description: "Local only skills",
        skills: ["beta"],
      })
    );
  });

  afterEach(() => {
    if (prevCatalogDir === undefined) delete process.env.MY_SKILLS_CATALOG_DIR;
    else process.env.MY_SKILLS_CATALOG_DIR = prevCatalogDir;
    if (prevExplicit === undefined)
      delete process.env.MY_SKILLS_CATALOG_EXPLICIT;
    else process.env.MY_SKILLS_CATALOG_EXPLICIT = prevExplicit;
    rmSync(root, { recursive: true, force: true });
  });

  it("builds deterministic manifest and revision with file SHA-256 digests", () => {
    const first = buildDeckManifest("remote-public");
    const second = buildDeckManifest("remote-public");

    expect(first.deck).toBe("remote-public");
    expect(first.revision).toBe(second.revision);
    expect(first.skills).toHaveLength(1);
    const alpha = first.skills[0]!;
    expect(alpha.name).toBe("alpha");
    expect(alpha.description).toBe("Alpha helper skill");
    expect(alpha.files.map((f) => f.path)).toEqual([
      "SKILL.md",
      "references/guide.md",
    ]);
    expect(alpha.files[0]!.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("enforces deck allowlist for decks, skills, files, and blobs", () => {
    const allowlist = new Set(["remote-public"]);
    const decks = listAvailableDecks(allowlist);
    expect(decks.map((d) => d.name)).toEqual(["remote-public"]);

    const skills = listExposedSkills({ allowlist });
    expect(skills.map((s) => s.entry.name)).toEqual(["alpha"]);

    expect(() => readExposedSkill("beta", { allowlist })).toThrow(
      NotFoundError
    );
    expect(() => readExposedSkill("secret-draft", { allowlist })).toThrow(
      NotFoundError
    );

    const alphaManifest = buildDeckManifest("remote-public", { allowlist });
    const guideFile = alphaManifest.skills[0]!.files.find(
      (f) => f.path === "references/guide.md"
    )!;
    const blob = resolveExposedBlob(guideFile.sha256, { allowlist });
    expect(new TextDecoder().decode(blob.data)).toContain("Step 1.");

    const betaManifest = buildDeckManifest("private-only");
    const betaMd = betaManifest.skills[0]!.files[0]!;
    expect(() => resolveExposedBlob(betaMd.sha256, { allowlist })).toThrow(
      NotFoundError
    );
  });

  it("rejects path traversal and symlinks inside skills", () => {
    expect(() => readExposedSkillFile("alpha", "../beta/SKILL.md")).toThrow(
      ValueError
    );
    symlinkSync(
      join(root, "skills/core/beta/SKILL.md"),
      join(root, "skills/core/alpha/leak.md")
    );
    expect(() => buildDeckManifest("remote-public")).toThrow(ValueError);
  });

  it("invalidates cached blob digests immediately when a file is modified", () => {
    const allowlist = new Set(["remote-public"]);
    const before = buildDeckManifest("remote-public", { allowlist });
    const oldGuide = before.skills[0]!.files.find(
      (f) => f.path === "references/guide.md"
    )!;
    expect(
      new TextDecoder().decode(
        resolveExposedBlob(oldGuide.sha256, { allowlist }).data
      )
    ).toContain("Step 1.");

    writeFileSync(
      join(root, "skills/core/alpha/references/guide.md"),
      "# Alpha Guide\nStep 2: Updated content.\n"
    );

    expect(() => resolveExposedBlob(oldGuide.sha256, { allowlist })).toThrow(
      NotFoundError
    );

    const after = buildDeckManifest("remote-public", { allowlist });
    const newGuide = after.skills[0]!.files.find(
      (f) => f.path === "references/guide.md"
    )!;
    expect(newGuide.sha256).not.toBe(oldGuide.sha256);
    expect(
      new TextDecoder().decode(
        resolveExposedBlob(newGuide.sha256, { allowlist }).data
      )
    ).toContain("Step 2: Updated content.");
  });

  it("refuses to expose skills whose canonical source path lies under drafts/", () => {
    writeFileSync(
      join(root, "skills.lock.json"),
      JSON.stringify(
        {
          version: 1,
          custom: {
            repo: "example/catalog",
            skills: {
              alpha: { repoPath: "skills/core/alpha", category: "core" },
              "secret-draft": {
                repoPath: "drafts/skills/core/secret-draft",
                category: "core",
              },
            },
          },
          external: {},
          vendor: {},
        },
        null,
        2
      )
    );
    writeFileSync(
      join(root, "project-decks/draft-leak.json"),
      JSON.stringify({
        name: "draft-leak",
        description: "Misconfigured deck referencing draft",
        skills: ["secret-draft"],
      })
    );

    expect(() => buildDeckManifest("draft-leak")).toThrow(ValueError);
    const draftSha = createHash("sha256")
      .update("---\nname: secret-draft\ndescription: Unpromoted draft\n---\n")
      .digest("hex");
    expect(() => resolveExposedBlob(draftSha)).toThrow(NotFoundError);
  });

  it("throws NotFoundError instead of silently omitting skills with missing source directories", () => {
    rmSync(join(root, "skills/core/beta"), { recursive: true, force: true });
    expect(() => buildDeckManifest("private-only")).toThrow(NotFoundError);
  });

  it("isolates oversized skills in unrelated decks when resolving blobs from healthy decks", () => {
    const oversizedDir = join(root, "skills/core/aaa-oversized");
    mkdirSync(oversizedDir, { recursive: true });
    writeFileSync(
      join(oversizedDir, "SKILL.md"),
      "---\nname: aaa-oversized\ndescription: Too many files\n---\n"
    );
    for (let i = 0; i < 512; i += 1) {
      writeFileSync(join(oversizedDir, `f-${i}.txt`), `file ${i}\n`);
    }

    writeFileSync(
      join(root, "skills.lock.json"),
      JSON.stringify(
        {
          version: 1,
          custom: {
            repo: "example/catalog",
            skills: {
              "aaa-oversized": {
                repoPath: "skills/core/aaa-oversized",
                category: "core",
              },
              alpha: { repoPath: "skills/core/alpha", category: "core" },
              beta: { repoPath: "skills/core/beta", category: "core" },
            },
          },
          external: {},
          vendor: {},
        },
        null,
        2
      )
    );
    writeFileSync(
      join(root, "project-decks/broken-deck.json"),
      JSON.stringify({
        name: "broken-deck",
        description: "Deck with oversized skill",
        skills: ["aaa-oversized"],
      })
    );

    const uniqueContent = "# Fresh uncached alpha guide\n";
    writeFileSync(
      join(root, "skills/core/alpha/references/guide.md"),
      uniqueContent
    );
    const expectedSha = createHash("sha256")
      .update(uniqueContent)
      .digest("hex");

    const resolved = resolveExposedBlob(expectedSha);
    expect(new TextDecoder().decode(resolved.data)).toBe(uniqueContent);
  });
});
