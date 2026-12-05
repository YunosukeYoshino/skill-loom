/**
 * `skills.lock.pins.json` の読み書き。Catalog 側の `scripts/lock_pins.py` が `check` で
 * 読むので、書式（section 内のキー昇順、indent 2、非 ASCII をそのまま、末尾改行）と
 * 1 件の形（sourceUrl・commit・ref・resolvedAt）をそちらに揃える。
 */

import { renameSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { lockPinsFile } from "./config";
import { readJsonFile } from "./json-file";

export type LockPin = {
  sourceUrl?: string;
  commit: string;
  ref?: string;
  resolvedAt?: string;
};

type PinSection = Record<string, LockPin>;

export type LockPins = {
  external: PinSection;
  vendor: PinSection;
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 読む側が使う `commit` だけは文字列であることを確かめ、壊れた項目をパス付きで示す。 */
function asSection(value: unknown, path: string, key: string): PinSection {
  if (value === undefined) return {};
  if (!isObject(value)) throw new Error(`${path}: "${key}" must be an object`);
  for (const [name, pin] of Object.entries(value)) {
    if (!isObject(pin) || typeof pin.commit !== "string")
      throw new Error(`${path}: "${key}.${name}.commit" must be a string`);
  }
  return value as PinSection;
}

/**
 * ファイルが無い Catalog は pins を使っていない。null を返し、呼び出し側は書かない。
 * 権限やパスの問題で読めない時は「無い」と区別できるよう fs エラーのまま投げる。
 */
export function loadLockPins(): LockPins | null {
  const path = lockPinsFile();
  let data: unknown;
  try {
    data = readJsonFile(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  if (!isObject(data)) throw new Error(`${path}: must be a JSON object`);
  return {
    external: asSection(data.external, path, "external"),
    vendor: asSection(data.vendor, path, "vendor"),
  };
}

function sortedSection(section: PinSection): PinSection {
  return Object.fromEntries(
    Object.keys(section)
      .sort()
      .map((name) => [name, section[name] as LockPin])
  );
}

/** `lock_pins.py` の resolvedAt と同じ秒精度の UTC。 */
export function pinTimestamp(now = new Date()): string {
  return now.toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function pinEntry(
  sourceUrl: string | undefined,
  commit: string,
  resolvedAt: string
): LockPin {
  return {
    ...(sourceUrl === undefined ? {} : { sourceUrl }),
    commit,
    ref: "HEAD",
    resolvedAt,
  };
}

/**
 * external の指定分だけ差し替えて書き戻す。読んでから書くまでに他が足した pin は落とさない。
 * ファイルが無い Catalog では何も書かず false を返す。
 */
export function advanceExternalPins(updates: Record<string, LockPin>): boolean {
  const current = loadLockPins();
  if (!current) return false;
  const path = lockPinsFile();
  const next = {
    external: sortedSection({ ...current.external, ...updates }),
    vendor: sortedSection(current.vendor),
  };
  const tmp = `${path}.${randomUUID()}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, { flag: "wx" });
  renameSync(tmp, path);
  return true;
}
