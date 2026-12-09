# ADR 0007: ACP harnesses as experimental, degraded AgentSession backends

Status: Proposed (spike, YOSHINI-539)

## Context

The skill workspace AI side chat talks to Codex app-server directly (`app/backend/infrastructure/skill-codex.ts`). That backend enforces workcopy-only writes, network off by default, isolated configuration, and per-command approval. We evaluated whether the Agent Client Protocol SDK (`@agentclientprotocol/sdk` 2.12.0) can add a multi-harness backend for `@agentclientprotocol/codex-acp` 2.12.1 and `@agentclientprotocol/claude-agent-acp` 0.113.0 without weakening those guarantees.

## What the spike added

- `agent-session.ts` defines the `AgentSession` contract and a per-harness capability registry. Each capability is `enforced`, `mediated`, `degraded`, or `unsupported`. `strictGaps()` lists the hard requirements a harness misses.
- `acp-session.ts` implements `AgentSession` over the ACP SDK. The host does the following:
  - Answers `fs/read_text_file` and `fs/write_text_file` only for paths inside the real workcopy. It rejects `..`, symlinked directories, and symlinked files.
  - Queues `session/request_permission` as skill-loom approvals. Decline selects a reject option. Interrupt answers pending requests as `cancelled`.
  - Sends `session/cancel` on interrupt. If the turn does not end within 10 s, it kills the adapter process.
  - Pins the strict permission mode (`read-only` for codex-acp, `default` for claude-agent-acp) and fails closed when that mode is missing.
  - Starts the adapter with a scrubbed environment: `PATH`, an isolated `HOME`/`CODEX_HOME`/`CLAUDE_CONFIG_DIR`, and only the harness's own API key. It passes `settingSources: []` to Claude and a restrictive `CODEX_CONFIG` to Codex.
  - Persists the session id outside the workcopy and reopens it with `session/resume`, else `session/load`. When neither is available, it records a degraded-resume notice.
- `scripts/acp-spike.ts` runs edit, outside-write, and network prompts against a real adapter.
- None of this is wired to routes or UI. Existing users keep the direct Codex backend.

## Capability matrix

| Capability                 | direct Codex | codex-acp                                                                                                              | claude-agent-acp                                                                                                    |
| -------------------------- | ------------ | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| initialize / auth          | enforced     | enforced: `api-key` method, `session/new` returns -32000 until authenticated                                           | degraded: no auth methods, `session/new` succeeds unauthenticated, `session/prompt` fails "Authentication required" |
| prompt streaming           | enforced     | enforced (`agent_message_chunk`)                                                                                       | enforced (`agent_message_chunk`)                                                                                    |
| permission mediation       | enforced     | mediated: default mode `agent` is auto_review, so the host pins `read-only`                                            | mediated: default mode `auto` lets Claude decide, so the host pins `default`                                        |
| cancel / interrupt         | enforced     | mediated: `session/cancel`, process kill fallback                                                                      | mediated: `session/cancel`, process kill fallback                                                                   |
| workcopy write             | enforced     | degraded: Codex writes through its own sandbox, not `fs/write_text_file`. Adapter `workspace-write` keeps tmp writable | degraded: Write/Edit/Bash run inside Claude Code with no OS sandbox unless Claude sandbox settings are on           |
| network control            | enforced     | degraded: sandbox network off, not observable from ACP                                                                 | degraded: WebFetch asks, Bash network gated only by optional Claude sandbox                                         |
| inherited config isolation | enforced     | degraded: host isolates HOME/CODEX_HOME, but a project `.codex/` inside the workcopy still loads                       | degraded: defaults to user/project/local settings. Host overrides with `settingSources: []` and `CLAUDE_CONFIG_DIR` |
| session resume             | enforced     | mediated: `loadSession`, `session/resume`                                                                              | mediated: `loadSession`, `session/resume`                                                                           |

Strict gaps (`strictGaps`): both ACP harnesses miss `workcopyWrite`, `networkControl`, and `configIsolation`.

## Evidence

- Unit tests (`acp-session.test.ts`) drive an in-process ACP agent built with the SDK:
  - Outside-workcopy writes are blocked: absolute path, `..`, symlinked dir, and symlinked file.
  - Declining a permission request stops the write.
  - Interrupt reaches the agent as `session/cancel` and ends the turn as `cancelled`.
  - Interrupt during an approval answers it `cancelled`.
  - Resume works through `session/resume` and `session/load`, and a degraded notice appears when neither exists.
  - The host fails closed when the strict mode is missing.
  - The environment scrub drops host secrets.
- Live adapters, without credentials: `initialize` and capability advertisement captured for both. The spike found that codex-acp exits when `CODEX_HOME` does not exist, so the host now creates it. Every live prompt stopped at "Authentication required". No outside file was created.
- Blocked: live edit, approval, interrupt, outside-write, and network runs need `OPENAI_API_KEY`/`CODEX_API_KEY` or `ANTHROPIC_API_KEY`. Run `bun scripts/acp-spike.ts <harness> -- <adapter command>` with a key to fill these in.

## Decision

Adopt ACP as an experimental backend, degraded only. It never satisfies strict mode, and the direct Codex adapter stays the strict backend.

Reasons:

- Mediation, cancel, file-system guarding, and resume are expressible through ACP and verified against the SDK.
- Sandbox and network enforcement live inside each harness and cannot be observed through ACP. A shared contract must report them as degraded, not hide them.

## Follow-up

- Run the live scenarios with credentials and update the matrix.
- Decide whether codex-acp can carry `sandbox_workspace_write.exclude_*` through `CODEX_CONFIG` once the effective config is observable. Also decide whether to refuse workcopies that contain `.codex/` or `.claude/`.
- Only after that, add a harness selector behind an experimental flag, with a UI recording of select, edit, approve, and interrupt.
