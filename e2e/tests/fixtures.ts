import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test as base } from "@e2e-dev/web";

const seedScript = fileURLToPath(new URL("../seed.sh", import.meta.url));
export const sandbox = fileURLToPath(
  new URL("../.e2e/sandbox", import.meta.url)
);

const installRequestedSkills = `#!/usr/bin/env bash
set -euo pipefail
sandbox="$(cd "$(dirname "$0")/.." && pwd)"
while [ "$#" -gt 0 ]; do
  if [ "$1" = "--skill" ]; then
    mkdir -p "$sandbox/active/$2"
    printf -- '---\\nname: %s\\ndescription: E2E installed %s\\n---\\n' "$2" "$2" >"$sandbox/active/$2/SKILL.md"
    shift
  fi
  shift
done
`;

export const letSkillsCliSucceed = () =>
  writeFileSync(join(sandbox, "bin", "skills"), installRequestedSkills);

const updateRequestedSkill = `#!/usr/bin/env bash
set -euo pipefail
sandbox="$(cd "$(dirname "$0")/.." && pwd)"
if [ "\${2:-}" = "update" ] && [ -n "\${3:-}" ] && [ -f "$sandbox/upstream/$3.md" ]; then
  mkdir -p "$sandbox/active/$3"
  cp "$sandbox/upstream/$3.md" "$sandbox/active/$3/SKILL.md"
  exit 0
fi
echo "e2e: unexpected skills CLI invocation: $*" >&2
exit 1
`;

export const letSkillsCliUpdate = () =>
  writeFileSync(join(sandbox, "bin", "skills"), updateRequestedSkill);

export const publishUpstreamSkillUpdate = (skill: string, content: string) => {
  const candidatesPath = join(sandbox, "candidates.json");
  const candidates = JSON.parse(readFileSync(candidatesPath, "utf8")) as Array<{
    name: string;
    contentHash?: string;
  }>;
  const contentHash = createHash("sha256").update(content).digest("hex");
  writeFileSync(
    candidatesPath,
    JSON.stringify(
      candidates.map((row) =>
        row.name === skill ? { ...row, contentHash } : row
      )
    )
  );
  mkdirSync(join(sandbox, "upstream"), { recursive: true });
  writeFileSync(join(sandbox, "upstream", `${skill}.md`), content);
};

type FolderPickerReply =
  | { status: 200; json: { path: string } }
  | { status: 501; json: { message: string } };

const folderPickerUnavailable: FolderPickerReply = {
  status: 501,
  json: {
    message:
      "Folder selection is only available on macOS. Enter the path manually.",
  },
};

export const test = base.extend<{
  appOriginOnly: void;
  freshSandbox: void;
  folderPicker: { reply: (next: FolderPickerReply) => void };
}>({
  freshSandbox: [
    async ({}, use) => {
      execFileSync("bash", [seedScript, sandbox], { stdio: "inherit" });
      await use();
    },
    { auto: true },
  ],
  appOriginOnly: [
    async ({ app, browser }, use) => {
      if (app.baseUrl === undefined)
        throw new Error("the target has no app.url");
      const appOrigin = new URL(app.baseUrl).origin;
      await browser.route(/.*/, (route) =>
        new URL(route.request.url).origin === appOrigin
          ? route.fallback()
          : route.abort()
      );
      await use();
    },
    { auto: true },
  ],
  folderPicker: [
    async ({ browser }, use) => {
      let current: FolderPickerReply = folderPickerUnavailable;
      await browser.route(
        { method: "POST", url: "**/api/projects/pick-folder" },
        (route) => route.fulfill(current)
      );
      await use({
        reply: (next) => {
          current = next;
        },
      });
    },
    { auto: true },
  ],
});

export { describe } from "@e2e-dev/web";
