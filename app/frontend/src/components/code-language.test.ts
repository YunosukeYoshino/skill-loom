import { expect, test } from "bun:test";
import {
  codeLanguage,
  diffLines,
  numberedDiffLines,
  diffMetadata,
} from "./code-language";

test("拡張子から編集時のハイライト言語を選び、未対応はハイライトなしにする", () => {
  expect(codeLanguage("SKILL.md")).toBe("markdown");
  expect(codeLanguage("references/Guide.MD")).toBe("markdown");
  expect(codeLanguage("config.yml")).toBe("yaml");
  expect(codeLanguage("data/schema.json")).toBe("json");
  expect(codeLanguage("scripts/run.py")).toBe("python");
  expect(codeLanguage("scripts/run.sh")).toBe("shell");
  expect(codeLanguage("lib/index.mjs")).toBe("javascript");
  expect(codeLanguage("lib/view.tsx")).toBe("typescript");
  expect(codeLanguage("notes.txt")).toBeNull();
  expect(codeLanguage("Makefile")).toBeNull();
  expect(codeLanguage(".env")).toBeNull();
  expect(codeLanguage("dir.md/LICENSE")).toBeNull();
});

test("diff の削除は旧行番号、追加と文脈は新行番号を使い、次のハンクで再設定する", () => {
  const lines = numberedDiffLines(
    "@@ -18,2 +18,3 @@\n before\n-old\n+new\n+extra\n@@ -40 +41 @@\n-last\n+next"
  );
  expect(lines.map((line) => line.number)).toEqual([
    undefined,
    18,
    19,
    19,
    20,
    undefined,
    40,
    41,
  ]);
});

test("git diff をヘッダーとハンク内の追加・削除・文脈に分類する", () => {
  const diff = [
    "diff --git a/SKILL.md b/SKILL.md",
    "index 1234..5678 100644",
    "--- a/SKILL.md",
    "+++ b/SKILL.md",
    "@@ -1,3 +1,3 @@ heading",
    "----",
    "+---",
    "--- removed list item",
    "+++ added text",
    " unchanged",
    "diff --git a/new.md b/new.md",
    "new file mode 100644",
    "\\ No newline at end of file",
    "[Diff truncated at 1 MiB]",
  ].join("\n");
  expect(diffLines(diff).map((line) => line.kind)).toEqual([
    "meta",
    "meta",
    "meta",
    "meta",
    "hunk",
    "removed",
    "added",
    "removed",
    "added",
    "context",
    "meta",
    "meta",
    "meta",
    "meta",
  ]);
  expect(diffLines(diff)[5]?.text).toBe("----");
  expect(diffLines("")).toEqual([]);
});

test("diff metadata keeps truncation visible and only strips known comparison roots", () => {
  expect(diffMetadata("[Diff truncated at 1 MiB]")).toEqual({
    kind: "notice",
    text: "[Diff truncated at 1 MiB]",
  });
  expect(
    diffMetadata(
      "diff --git a/x b/tmp/catalog/.skill-loom/workspaces/demo/files/references/files/guide.md"
    )
  ).toEqual({ kind: "file", text: "references/files/guide.md" });
  expect(
    diffMetadata(
      "diff --git a/x b/tmp/catalog/.skill-loom/source-snapshots/demo/files/references/original/guide.md"
    )
  ).toEqual({ kind: "file", text: "references/original/guide.md" });
  expect(
    diffMetadata("diff --git a/x b/tmp/unknown/files/references/files/guide.md")
  ).toEqual({
    kind: "file",
    text: "tmp/unknown/files/references/files/guide.md",
  });
  expect(diffMetadata("index 123..456")).toBeNull();
});
