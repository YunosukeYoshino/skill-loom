/**
 * draft の一覧と昇格のテスト。
 *
 * Draft は selected Catalog Root に置く。fixture は sandbox Catalog に閉じ込め、
 * 実在の draft と混ざらないよう `zz-unit-*` という名前だけを検査する。
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { catalogRoot, draftSkillsDir } from "./config";
import {
  DraftConflictError,
  draftConflicts,
  draftRows,
  draftSkillCandidates,
  draftSourcesFor,
  promoteDrafts,
} from "./drafts";
import { ValueError } from "./errors";
import type { Lock } from "./inventory";

const CATEGORY_A = "zz-unit-a";
const CATEGORY_B = "zz-unit-b";

let sandbox: string;
const touched: string[] = [];
/** 後始末で消すパス。trash ではなく直接消す（テストの副産物をゴミ箱に積まない）。 */
const created: string[] = [];

function setEnv(name: string, value: string): void {
  touched.push(name);
  process.env[name] = value;
}

const draftRoot = () => draftSkillsDir();
const catalogPath = (...parts: string[]) => join(catalogRoot(), ...parts);

/** `drafts/skills/{category}/{name}/SKILL.md` を置く。 */
function placeDraft(
  category: string,
  dirName: string,
  frontmatterName: string,
  description: string
): void {
  const skillDir = join(draftRoot(), category, dirName);
  created.push(join(draftRoot(), category));
  mkdirSync(skillDir, { recursive: true });
  writeFileSync(
    join(skillDir, "SKILL.md"),
    `---\nname: ${frontmatterName}\ndescription: ${description}\n---\n`
  );
}

function readLock(): Lock {
  return JSON.parse(readFileSync(join(sandbox, "skills.lock.json"), "utf8"));
}

const sourceOf = (category: string, dirName: string) =>
  `drafts/skills/${category}/${dirName}`;

const mine = (names: string[]) =>
  names.filter((name) => name.startsWith("zz-unit-"));

beforeEach(() => {
  sandbox = mkdtempSync(join(tmpdir(), "drafts-unit-"));
  created.push(sandbox);
  writeFileSync(
    join(sandbox, "trash-stub"),
    '#!/usr/bin/env bash\nset -euo pipefail\nfor path in "$@"; do mv -- "$path" "$path.trashed"; done\n'
  );
  chmodSync(join(sandbox, "trash-stub"), 0o755);
  writeFileSync(
    join(sandbox, "skills.lock.json"),
    JSON.stringify({
      version: 1,
      custom: { repo: "owner/catalog", skills: {} },
      external: {},
      vendor: {},
    })
  );
  setEnv("MY_SKILLS_CATALOG_DIR", sandbox);
  setEnv("MY_SKILLS_LOCK_FILE", join(sandbox, "skills.lock.json"));
  setEnv("MY_SKILLS_TRASH_BIN", join(sandbox, "trash-stub"));
  // 昇格のたびに git が動くと、リポジトリの履歴にテストの副産物が残る。
  setEnv("MY_SKILLS_AUTO_COMMIT", "0");
});

afterEach(() => {
  for (const name of touched.splice(0)) delete process.env[name];
  for (const path of created.splice(0))
    rmSync(path, { recursive: true, force: true });
});

describe("draftSkillCandidates", () => {
  test("frontmatter の name とカテゴリを拾う", () => {
    placeDraft(CATEGORY_A, "dir-name", "zz-unit-one", "最初の draft");

    const found = draftSkillCandidates().filter(
      (candidate) => candidate.category === CATEGORY_A
    );
    expect(found).toEqual([
      {
        // ディレクトリ名ではなく frontmatter の name が優先される。
        name: "zz-unit-one",
        category: CATEGORY_A,
        repoPath: `drafts/skills/${CATEGORY_A}/dir-name`,
        description: "最初の draft",
      },
    ]);
  });

  test("frontmatter に name が無ければディレクトリ名で代用する", () => {
    const skillDir = join(draftRoot(), CATEGORY_A, "zz-unit-nameless");
    created.push(join(draftRoot(), CATEGORY_A));
    mkdirSync(skillDir, { recursive: true });
    writeFileSync(
      join(skillDir, "SKILL.md"),
      "---\ndescription: name 無し\n---\n"
    );

    expect(
      mine(draftSkillCandidates().map((candidate) => candidate.name))
    ).toEqual(["zz-unit-nameless"]);
  });

  test("ディレクトリ名として使えない name はディレクトリ名で代用する", () => {
    // `..` を含む name を通すと、昇格先の `skills/{category}/{name}` が
    // リポジトリの外を指してしまう。
    placeDraft(
      CATEGORY_A,
      "zz-unit-escape",
      "../../../zz-unit-escaped",
      "traversal"
    );

    const found = draftSkillCandidates().filter(
      (candidate) => candidate.category === CATEGORY_A
    );
    expect(found.map((candidate) => candidate.name)).toEqual([
      "zz-unit-escape",
    ]);

    promoteDrafts(new Set([sourceOf(CATEGORY_A, "zz-unit-escape")]));
    expect(
      existsSync(
        catalogPath("skills", CATEGORY_A, "zz-unit-escape", "SKILL.md")
      )
    ).toBe(true);
    expect(existsSync(join(catalogRoot(), "..", "zz-unit-escaped"))).toBe(
      false
    );
  });

  test("SKILL.md の無いディレクトリは候補にしない", () => {
    created.push(join(draftRoot(), CATEGORY_A));
    mkdirSync(join(draftRoot(), CATEGORY_A, "zz-unit-empty"), {
      recursive: true,
    });

    expect(
      mine(draftSkillCandidates().map((candidate) => candidate.name))
    ).toEqual([]);
  });

  test("カテゴリ順・ディレクトリ名順に並ぶ", () => {
    placeDraft(CATEGORY_B, "b-second", "zz-unit-b2", "");
    placeDraft(CATEGORY_A, "a-second", "zz-unit-a2", "");
    placeDraft(CATEGORY_A, "a-first", "zz-unit-a1", "");

    expect(
      mine(draftSkillCandidates().map((candidate) => candidate.name))
    ).toEqual(["zz-unit-a1", "zz-unit-a2", "zz-unit-b2"]);
  });
});

describe("draftRows", () => {
  test("既に custom 登録済みの名前は draft として出さない", () => {
    placeDraft(CATEGORY_A, "kept", "zz-unit-kept", "残る");
    placeDraft(CATEGORY_A, "promoted", "zz-unit-promoted", "既に登録済み");

    const lock = {
      custom: {
        skills: {
          "zz-unit-promoted": { repoPath: "skills/x/y", category: "x" },
        },
      },
    } as Lock;
    const rows = draftRows(lock).filter((row) =>
      row.name.startsWith("zz-unit-")
    );
    expect(rows).toEqual([
      {
        name: "zz-unit-kept",
        category: CATEGORY_A,
        description: "残る",
        source: `drafts/skills/${CATEGORY_A}/kept`,
        state: "draft",
        checked: false,
      },
    ]);
  });
});

describe("draftConflicts", () => {
  test("custom 登録済みか、配置先が埋まっていれば衝突", () => {
    const draft = (name: string) => ({
      name,
      category: CATEGORY_A,
      repoPath: sourceOf(CATEGORY_A, name),
      description: "",
    });
    const [a, b] = [draft("a"), draft("b")];
    expect(draftConflicts([a, b], { b: {} })).toEqual([b]);

    created.push(catalogPath("skills", CATEGORY_A));
    mkdirSync(catalogPath("skills", CATEGORY_A, "a"), { recursive: true });
    expect(draftConflicts([a, b], { b: {} })).toEqual([a, b]);
  });
});

describe("draftSourcesFor", () => {
  test("名前を source に解決し、同名が複数あれば source での指定を求める", () => {
    placeDraft(CATEGORY_A, "zz-unit-one", "zz-unit-one", "単独");
    placeDraft(CATEGORY_A, "zz-unit-twin", "zz-unit-twin", "a 側");
    placeDraft(CATEGORY_B, "zz-unit-twin", "zz-unit-twin", "b 側");

    expect(
      draftSourcesFor(["zz-unit-one", sourceOf(CATEGORY_B, "zz-unit-twin")])
    ).toEqual(
      new Set([
        sourceOf(CATEGORY_A, "zz-unit-one"),
        sourceOf(CATEGORY_B, "zz-unit-twin"),
      ])
    );
    expect(() => draftSourcesFor(["zz-unit-twin"])).toThrow(
      "Draft name is ambiguous: zz-unit-twin"
    );
  });
});

describe("promoteDrafts", () => {
  test("コピー・lock 登録・draft 削除まで通す", () => {
    placeDraft(CATEGORY_A, "dir-name", "zz-unit-one", "昇格する");

    const [promoted, lock] = promoteDrafts(
      new Set([sourceOf(CATEGORY_A, "dir-name")])
    );

    expect(promoted).toEqual(["zz-unit-one"]);
    expect(lock.custom?.skills?.["zz-unit-one"]).toEqual({
      repoPath: `skills/${CATEGORY_A}/zz-unit-one`,
      category: CATEGORY_A,
    });
    // ディレクトリ名ではなく skill 名で配置される。
    expect(
      existsSync(catalogPath("skills", CATEGORY_A, "zz-unit-one", "SKILL.md"))
    ).toBe(true);
    expect(existsSync(join(draftRoot(), CATEGORY_A, "dir-name"))).toBe(false);
    expect(readLock().custom?.skills?.["zz-unit-one"]).toBeDefined();
  });

  test("未選択と未知の source は ValueError", () => {
    expect(() => promoteDrafts(new Set())).toThrow(ValueError);
    const missing = sourceOf(CATEGORY_A, "zz-unit-missing");
    expect(() => promoteDrafts(new Set([missing]))).toThrow(
      `Unknown drafts: ${missing}`
    );
  });

  test("同じ名前の draft は選んだ source のものを昇格し、もう片方を残す", () => {
    placeDraft(CATEGORY_A, "zz-unit-twin", "zz-unit-twin", "a 側");
    placeDraft(CATEGORY_B, "zz-unit-twin", "zz-unit-twin", "b 側");

    const [promoted, lock] = promoteDrafts(
      new Set([sourceOf(CATEGORY_A, "zz-unit-twin")])
    );

    expect(promoted).toEqual(["zz-unit-twin"]);
    expect(lock.custom?.skills?.["zz-unit-twin"]).toEqual({
      repoPath: `skills/${CATEGORY_A}/zz-unit-twin`,
      category: CATEGORY_A,
    });
    expect(existsSync(join(draftRoot(), CATEGORY_A, "zz-unit-twin"))).toBe(
      false
    );
    expect(existsSync(join(draftRoot(), CATEGORY_B, "zz-unit-twin"))).toBe(
      true
    );
  });

  test("同じ名前の draft を一度に 2 つ選ぶと何も動かさない", () => {
    placeDraft(CATEGORY_A, "zz-unit-twin", "zz-unit-twin", "a 側");
    placeDraft(CATEGORY_B, "zz-unit-twin", "zz-unit-twin", "b 側");

    expect(() =>
      promoteDrafts(
        new Set([
          sourceOf(CATEGORY_A, "zz-unit-twin"),
          sourceOf(CATEGORY_B, "zz-unit-twin"),
        ])
      )
    ).toThrow("Select one draft per name: zz-unit-twin");
    expect(readLock().custom?.skills).toEqual({});
    expect(existsSync(join(draftRoot(), CATEGORY_A, "zz-unit-twin"))).toBe(
      true
    );
  });

  test("配置先が埋まっていれば force 無しでは DraftConflictError", () => {
    placeDraft(CATEGORY_A, "zz-unit-one", "zz-unit-one", "衝突する");
    created.push(catalogPath("skills", CATEGORY_A));
    mkdirSync(catalogPath("skills", CATEGORY_A, "zz-unit-one"), {
      recursive: true,
    });
    writeFileSync(
      catalogPath("skills", CATEGORY_A, "zz-unit-one", "SKILL.md"),
      "既存\n"
    );

    try {
      promoteDrafts(new Set([sourceOf(CATEGORY_A, "zz-unit-one")]));
      throw new Error("should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(DraftConflictError);
      expect((error as DraftConflictError).names).toEqual(["zz-unit-one"]);
      expect((error as DraftConflictError).sources).toEqual([
        sourceOf(CATEGORY_A, "zz-unit-one"),
      ]);
    }
    // 弾いたときは何も動かさない。draft も配置先もそのまま。
    expect(existsSync(join(draftRoot(), CATEGORY_A, "zz-unit-one"))).toBe(true);
    expect(
      readFileSync(
        catalogPath("skills", CATEGORY_A, "zz-unit-one", "SKILL.md"),
        "utf8"
      )
    ).toBe("既存\n");
  });

  test("force なら配置先を捨てて上書きする", () => {
    placeDraft(CATEGORY_A, "zz-unit-one", "zz-unit-one", "上書きする");
    created.push(catalogPath("skills", CATEGORY_A));
    mkdirSync(catalogPath("skills", CATEGORY_A, "zz-unit-one"), {
      recursive: true,
    });
    writeFileSync(
      catalogPath("skills", CATEGORY_A, "zz-unit-one", "SKILL.md"),
      "既存\n"
    );

    expect(
      promoteDrafts(new Set([sourceOf(CATEGORY_A, "zz-unit-one")]), true)[0]
    ).toEqual(["zz-unit-one"]);
    expect(
      readFileSync(
        catalogPath("skills", CATEGORY_A, "zz-unit-one", "SKILL.md"),
        "utf8"
      )
    ).toContain("上書きする");
  });

  test("symlink を含む draft は昇格を拒否し、既存の配置先や draft を壊さない", () => {
    placeDraft(CATEGORY_A, "zz-unit-link", "zz-unit-link", "symlink 含む");
    const outside = join(sandbox, "outside.txt");
    writeFileSync(outside, "secret\n");
    symlinkSync(
      outside,
      join(draftRoot(), CATEGORY_A, "zz-unit-link", "leaked.txt")
    );
    created.push(catalogPath("skills", CATEGORY_A));
    mkdirSync(catalogPath("skills", CATEGORY_A, "zz-unit-link"), {
      recursive: true,
    });
    writeFileSync(
      catalogPath("skills", CATEGORY_A, "zz-unit-link", "SKILL.md"),
      "既存\n"
    );

    expect(() =>
      promoteDrafts(new Set([sourceOf(CATEGORY_A, "zz-unit-link")]), true)
    ).toThrow("Symlinks are not supported inside skills");
    expect(existsSync(join(draftRoot(), CATEGORY_A, "zz-unit-link"))).toBe(
      true
    );
    expect(
      readFileSync(
        catalogPath("skills", CATEGORY_A, "zz-unit-link", "SKILL.md"),
        "utf8"
      )
    ).toBe("既存\n");
  });

  test("一括昇格で後続の draft に symlink がある場合、先頭の draft もコピーしない", () => {
    placeDraft(CATEGORY_A, "zz-unit-first", "zz-unit-first", "正常な draft");
    placeDraft(
      CATEGORY_A,
      "zz-unit-second",
      "zz-unit-second",
      "symlink を含む draft"
    );
    const outside = join(sandbox, "outside.txt");
    writeFileSync(outside, "secret\n");
    symlinkSync(
      outside,
      join(draftRoot(), CATEGORY_A, "zz-unit-second", "leaked.txt")
    );

    expect(() =>
      promoteDrafts(
        new Set([
          sourceOf(CATEGORY_A, "zz-unit-first"),
          sourceOf(CATEGORY_A, "zz-unit-second"),
        ])
      )
    ).toThrow("Symlinks are not supported inside skills");
    expect(existsSync(catalogPath("skills", CATEGORY_A, "zz-unit-first"))).toBe(
      false
    );
    expect(
      existsSync(catalogPath("skills", CATEGORY_A, "zz-unit-second"))
    ).toBe(false);
    expect(existsSync(join(draftRoot(), CATEGORY_A, "zz-unit-first"))).toBe(
      true
    );
    expect(existsSync(join(draftRoot(), CATEGORY_A, "zz-unit-second"))).toBe(
      true
    );
    expect(readLock().custom?.skills).toEqual({});
  });

  test("空ディレクトリを含む draft も構造を保って昇格する", () => {
    placeDraft(CATEGORY_A, "zz-unit-empty-dir", "zz-unit-empty-dir", "空dir");
    mkdirSync(
      join(draftRoot(), CATEGORY_A, "zz-unit-empty-dir", "output", "nested"),
      { recursive: true }
    );

    promoteDrafts(new Set([sourceOf(CATEGORY_A, "zz-unit-empty-dir")]));
    expect(
      existsSync(
        catalogPath(
          "skills",
          CATEGORY_A,
          "zz-unit-empty-dir",
          "output",
          "nested"
        )
      )
    ).toBe(true);
  });
});
