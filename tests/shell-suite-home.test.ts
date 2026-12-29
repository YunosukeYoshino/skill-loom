import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HOME_OVERRIDES } from "./lib/isolated-home-env";

const REPO_ROOT = join(import.meta.dir, "..");

describe("a shell test that sets no directory of its own", () => {
  let root: string;
  let developer: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "shell-suite-home-"));
    developer = join(root, "developer");
    mkdirSync(join(developer, ".agents"), { recursive: true });
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  function inHarness(script: string, extra: Record<string, string> = {}) {
    const result = Bun.spawnSync(
      [
        "bash",
        "-c",
        `set -euo pipefail; source tests/lib/harness.sh; ${script}`,
      ],
      {
        cwd: REPO_ROOT,
        env: {
          PATH: process.env.PATH,
          TMPDIR: root,
          HOME: developer,
          ...extra,
        },
      }
    );
    return {
      exitCode: result.exitCode,
      output: result.stdout.toString() + result.stderr.toString(),
    };
  }

  test("reads nothing from the developer's ~/.agents", () => {
    writeFileSync(join(developer, ".agents", "skills"), "not a directory");
    const status = inHarness(
      'MY_SKILLS_CATALOG_DIR="$PWD/examples/catalog" ./skill-loom status --json'
    );
    expect(status.output).toContain('"active":0');
    expect(status.exitCode).toBe(0);
  });

  test("leaves an interrupted replacement in ~/.agents alone", () => {
    const backup = join(developer, ".agents/skills-archive/.replace/half");
    mkdirSync(backup, { recursive: true });
    writeFileSync(
      join(backup, "journal.json"),
      '{"version":1,"phase":"committed","rows":[]}'
    );
    const recovered = inHarness(
      `bun -e 'import { recoverPendingReplacements } from "./app/backend/domain/replacement.ts"; recoverPendingReplacements()'`
    );
    expect(recovered).toEqual({ exitCode: 0, output: "" });
    expect(existsSync(backup)).toBe(true);
  });

  test("still runs a tool that a version manager resolves through HOME", () => {
    const shims = join(root, "shims");
    mkdirSync(shims);
    writeFileSync(
      join(shims, "bun"),
      `#!/bin/bash\n[ "$HOME" = "${developer}" ] || exit 1\nexec "${process.execPath}" "$@"\n`
    );
    chmodSync(join(shims, "bun"), 0o755);
    const version = inHarness("bun --version", {
      PATH: `${shims}:${process.env.PATH}`,
    });
    expect(version).toEqual({ exitCode: 0, output: `${Bun.version}\n` });
  });

  test("inherits no variable that points past HOME", () => {
    const names = [
      ...HOME_OVERRIDES,
      "MY_SKILLS_ACTIVE_DIR",
      "MY_SKILLS_ARCHIVE_DIR",
      "MY_SKILLS_CATALOG_DIR",
      "MY_SKILLS_LOCK_FILE",
      "MY_SKILLS_PRESETS_DIR",
      "MY_SKILLS_PROJECTS_DIR",
    ];
    const env = inHarness(
      "env",
      Object.fromEntries(names.map((name) => [name, developer]))
    );
    expect(env.exitCode).toBe(0);
    expect(env.output).toContain("\nHOME=");
    expect(env.output).not.toContain(developer);
  });
});
