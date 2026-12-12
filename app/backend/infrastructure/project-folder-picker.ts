import { execFile } from "node:child_process";
import { isAbsolute } from "node:path";
import { promisify } from "node:util";

const folderScript = `
try
  activate
  return POSIX path of (choose folder)
on error number -128
  return ""
end try
`;

const execFileAsync = promisify(execFile);

async function runFolderScript(): Promise<string> {
  const { stdout } = await execFileAsync("/usr/bin/osascript", [
    "-e",
    folderScript,
  ]);
  return stdout;
}

export async function pickProjectFolder(
  platform = process.platform,
  run = runFolderScript
): Promise<{ path: string | null } | { error: "unsupported" | "failed" }> {
  if (platform !== "darwin") return { error: "unsupported" };

  try {
    const path = (await run()).replace(/\n$/, "");
    if (!path) return { path: null };
    if (isAbsolute(path)) return { path: path.replace(/\/$/, "") || "/" };
  } catch {
    return { error: "failed" };
  }
  return { error: "failed" };
}
