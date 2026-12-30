/**
 * discard-incomplete-skills — 途中で終わった導入を、始める前の状態へ戻す。
 *
 *   bun discard-incomplete-skills.ts LOCK_FILE [--unregister name]... [--discard name]...
 *     [--prior-link=path --prior-link-target=target]...
 *
 * --unregister は Inventory lock の external からだけ外す。--discard は Active / Archive の実体、
 * agent のリンク、CLI lock の登録を捨てる。--prior-link は導入前からあった agent のリンクで、
 * --discard した名前の分を元のリンク先へ戻す。実体を捨てられなかった名前は、再実行で登録できるよう
 * CLI lock の登録を残す。片付けきれなければ非 0 で終わる。
 */
import { symlinkSync } from "node:fs";
import { basename } from "node:path";
import { parseArgs } from "node:util";
import {
  deregisterFromCliLock,
  discardDeployedSkill,
  trashPath,
} from "../../../../app/backend/domain/projection";
import { readLockObject, updateInventoryLock } from "./update-inventory-lock";

function registeredIn(lock: Record<string, unknown>, names: string[]) {
  const external = (lock.external ?? {}) as Record<string, unknown>;
  return {
    external,
    registered: names.filter((name) => Object.hasOwn(external, name)),
  };
}

function unregister(lockPath: string, names: string[]): void {
  if (registeredIn(readLockObject(lockPath), names).registered.length === 0)
    return;
  updateInventoryLock(lockPath, (lock) => {
    const { external, registered } = registeredIn(lock, names);
    for (const name of registered) delete external[name];
  });
}

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    unregister: { type: "string", multiple: true, default: [] },
    discard: { type: "string", multiple: true, default: [] },
    "prior-link": { type: "string", multiple: true, default: [] },
    "prior-link-target": { type: "string", multiple: true, default: [] },
  },
});
const [lockPath] = positionals;
if (!lockPath) {
  console.error(
    "Usage: discard-incomplete-skills.ts LOCK_FILE [--unregister name]... [--discard name]..."
  );
  process.exit(2);
}

const targets = values["prior-link-target"];
const priorLinks = values["prior-link"]
  .map((link, i) => ({ link, target: targets[i] ?? "" }))
  .filter(({ link }) => values.discard.includes(basename(link)));

const discarded = new Set<string>();
const steps = [
  () => unregister(lockPath, values.unregister),
  ...values.discard.map((name) => () => {
    discardDeployedSkill(name);
    discarded.add(name);
  }),
  () => {
    const warning = deregisterFromCliLock(discarded);
    if (warning) throw new Error(warning);
  },
  ...priorLinks.map(({ link, target }) => () => {
    trashPath(link);
    symlinkSync(target, link);
  }),
];
for (const step of steps) {
  try {
    step();
  } catch (error) {
    console.error(
      `Error: ${error instanceof Error ? error.message : String(error)}`
    );
    process.exitCode = 1;
  }
}
