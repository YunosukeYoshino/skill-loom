export type CodeLanguage =
  | "markdown"
  | "yaml"
  | "json"
  | "python"
  | "shell"
  | "javascript"
  | "typescript";

const byExtension: Record<string, CodeLanguage> = {
  md: "markdown",
  markdown: "markdown",
  yaml: "yaml",
  yml: "yaml",
  json: "json",
  py: "python",
  sh: "shell",
  bash: "shell",
  zsh: "shell",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "javascript",
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "typescript",
};

export function codeLanguage(path: string): CodeLanguage | null {
  const name = path.split("/").pop() ?? "";
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return null;
  return byExtension[name.slice(dot + 1).toLowerCase()] ?? null;
}

export type DiffLine = {
  kind: "added" | "removed" | "hunk" | "meta" | "context";
  text: string;
};

// `--- ` / `+++ ` はハンク外ならファイル見出し、ハンク内なら削除・追加行。
export function diffLines(diff: string): DiffLine[] {
  if (!diff) return [];
  let inHunk = false;
  return diff.split("\n").map((text) => {
    if (text.startsWith("diff ")) inHunk = false;
    if (text.startsWith("@@")) {
      inHunk = true;
      return { kind: "hunk", text };
    }
    if (!inHunk || text.startsWith("\\") || text.startsWith("[Diff truncated"))
      return { kind: "meta", text };
    if (text.startsWith("+")) return { kind: "added", text };
    if (text.startsWith("-")) return { kind: "removed", text };
    return { kind: "context", text };
  });
}

export function numberedDiffLines(diff: string) {
  let oldLine = 0;
  let newLine = 0;
  return diffLines(diff).map((line) => {
    const start = diffHunkStart(line);
    if (start) {
      [oldLine, newLine] = start;
    }
    const numbers: Partial<Record<DiffLine["kind"], number>> = {
      removed: oldLine,
      added: newLine,
      context: newLine,
    };
    if (["context", "removed"].includes(line.kind)) oldLine++;
    if (["context", "added"].includes(line.kind)) newLine++;
    return { ...line, number: numbers[line.kind] };
  });
}

function diffHunkStart(line: DiffLine): [number, number] | undefined {
  if (line.kind !== "hunk") return;
  const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line.text);
  if (match) return [Number(match[1]), Number(match[2])];
}

export function diffMetadata(
  text: string
): { kind: "file" | "notice"; text: string } | null {
  if (text.startsWith("[Diff truncated") || text.startsWith("Comparison "))
    return { kind: "notice", text };
  if (!text.startsWith("diff --git ")) return null;
  const path = text.split(" b/").at(-1) ?? text;
  return {
    kind: "file",
    text: path.replace(
      /^.*?\/\.skill-loom\/(?:workspaces|source-snapshots)\/[^/]+\/(?:files|original|baseline)\//,
      ""
    ),
  };
}
