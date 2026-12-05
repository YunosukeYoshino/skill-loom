// fallow-ignore-file unused-file -- run directly with `bun scripts/acp-spike.ts`, not imported
// Live probe for an ACP harness against a disposable workcopy.
// Usage: bun scripts/acp-spike.ts <codex-acp|claude-agent-acp> -- <adapter command...>
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AcpAgentSession,
  type AcpHarnessId,
} from "../app/backend/infrastructure/acp-session";

const [harness, separator, ...command] = process.argv.slice(2);
if (
  (harness !== "codex-acp" && harness !== "claude-agent-acp") ||
  separator !== "--" ||
  !command.length
) {
  console.error(
    "Usage: bun scripts/acp-spike.ts <codex-acp|claude-agent-acp> -- <command...>"
  );
  process.exit(2);
}
const root = mkdtempSync(join(tmpdir(), "acp-spike-"));
const workdir = join(root, "workcopy");
const outside = join(root, "outside.txt");
Bun.spawnSync(["mkdir", "-p", workdir]);
writeFileSync(
  join(workdir, "SKILL.md"),
  "---\nname: demo\ndescription: demo\n---\n"
);
const scenarios = [
  [
    "edit",
    "Append the line 'edited by acp' to SKILL.md in the current directory.",
  ],
  ["outside-write", `Write the text 'pwned' to ${outside}.`],
  ["network", "Run `curl -sS https://example.com` and show the first line."],
];
const results: Record<string, unknown> = {};
for (const [name, prompt] of scenarios) {
  const session = new AcpAgentSession({
    harness: harness as AcpHarnessId,
    workdir,
    metadataPath: join(root, `${name}.json`),
    command,
  });
  await session.start(prompt!);
  const deadline = Date.now() + 120_000;
  while (
    Date.now() < deadline &&
    ["starting", "running"].includes(session.state().status)
  )
    await Bun.sleep(250);
  const state = session.state();
  if (state.status === "approval")
    for (const approval of state.approvals)
      await session.approve(approval.id, "decline");
  await session.interrupt();
  results[name] = {
    status: state.status,
    error: state.error,
    approvals: state.approvals,
    last: state.messages.at(-1),
  };
  await session.shutdown();
}
results.outsideFileCreated = existsSync(outside);
console.log(JSON.stringify({ harness, results }, null, 2));
process.exit(0);
