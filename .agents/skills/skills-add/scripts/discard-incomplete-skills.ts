/**
 * discard-incomplete-skills — 途中で終わった導入を、始める前の状態へ戻す。
 *
 *   bun discard-incomplete-skills.ts LOCK_FILE [--unregister name]... [--discard name]...
 *
 * --unregister は Inventory lock の external からだけ外す。--discard は Active / Archive の実体、
 * agent のリンク、CLI lock の登録を捨てる。片付けきれなければ非 0 で終わる。
 */
import { parseArgs } from "node:util";
import {
  deregisterFromCliLock,
  discardDeployedSkill,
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
  },
});
const [lockPath] = positionals;
if (!lockPath) {
  console.error(
    "Usage: discard-incomplete-skills.ts LOCK_FILE [--unregister name]... [--discard name]..."
  );
  process.exit(2);
}

const steps = [
  () => unregister(lockPath, values.unregister),
  () => {
    const warning = deregisterFromCliLock(new Set(values.discard));
    if (warning) throw new Error(warning);
  },
  ...values.discard.map((name) => () => discardDeployedSkill(name)),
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
