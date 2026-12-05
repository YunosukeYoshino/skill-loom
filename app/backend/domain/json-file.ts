import { readFileSync } from "node:fs";

/** JSON ファイルを読む。読めない時は errno とパス入りの fs エラーのまま、壊れた JSON はパスを付けて投げる。 */
export function readJsonFile(path: string): unknown {
  const text = readFileSync(path, "utf-8");
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`${path}: invalid JSON (${(error as Error).message})`, {
      cause: error,
    });
  }
}
