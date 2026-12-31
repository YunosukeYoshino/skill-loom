# Security Model

Skill Loom manages local files and local agent Projection directories. It is not a hosted service and does not provide multi-user isolation.

## Trust boundaries

- The selected Catalog is trusted authored input, but its Inventory Lock is parsed from `unknown` and validated before use.
- Catalog-relative paths must remain within the real Catalog Root after symlink resolution.
- Git staging and commits are scoped to the Catalog repository.
- Off transitions use Trash so removal remains recoverable.
- External Skill installation and GitHub access cross process and network boundaries; review the named source before approving those commands.

## External Skill inspection

After an install, update, restore, or apply places new External Skill files, Skill Loom inspects the installed copy with [SkillSpector](https://github.com/NVIDIA/SkillSpector) and warns about every rule it reports. The skill is already installed and visible to agents when the warning appears.

- Warnings never stop or undo an operation. Remove or archive a skill yourself if a warning concerns you.
- No findings is not proof of safety. A partial inspection and a skipped inspection are each reported as such.
- Skill Loom does not install SkillSpector. It accepts version 2.14.0 only: `uv tool install --python=3.13 'skillspector==2.14.0'`.
- The inspection uses no LLM, but SkillSpector sends the names and versions of the skill's dependencies to [OSV.dev](https://osv.dev/). Set `SKILLSPECTOR_OSV_DB_PATH` to a local OSV database to avoid that.
- Full reports are stored in `~/.agents/skill-inspections/<skill>.json`, readable by the owner only. They can quote the skill's content, including secrets, so do not publish them.
- SkillSpector gets 120 seconds per skill, then up to 15 more to write a partial report. Change the 120 with `MY_SKILLS_INSPECTION_TIMEOUT`, in seconds; the extra time is never longer than that value.

Run `skill-loom external inspect NAME...` to inspect installed skills again. Project copies and Hermes copies are not inspected separately.

## Local Web UI and Tailnet Hub (Plane 1)

The UI is intended for localhost use by default and has no authentication layer when bound locally. Keep the default local bind and do not place it behind a public tunnel or internet-facing proxy.

When operating a single resident PC as a private Tailnet Hub via `tailscale serve`, opt-in host allowlisting (`MY_SKILLS_HUB_TAILSCALE_HOSTS`, exact `*.ts.net` hostnames only) requires `MY_SKILLS_HUB_TAILSCALE_USER` (`Tailscale-User-Login`) and/or `MY_SKILLS_HUB_TOKEN` (Bearer). Requests to Tailnet hosts fail closed with HTTP 403 if neither is configured, and configured authentication is enforced across all `/api/*` endpoints (including UI state-mutating APIs as well as `/api/nodes/*` and `/api/blobs/:sha256`), while localhost requests remain unauthenticated for local UI use. Front PCs pull content-addressed blobs and verify SHA-256 digests before updating local projections; unmanaged skill directories and drifted managed skills are preserved unless explicitly forced.

## Read-Only Remote MCP and REST Server (Plane 2)

Cloud agents (such as Grok Bot and Meta Muse) connect to a separate read-only process (`skill-loom mcp`, default port `4041`) rather than the local UI server. See [ADR 0008](adr/0008-two-plane-remote-hub-and-mcp.md).

- **Fail-closed exposure**: Only decks listed in `MY_SKILLS_MCP_DECKS` are exposed; an empty allowlist exposes zero decks and zero skills. Unpromoted `drafts/` and non-allowlisted decks are never reachable.
- **Fail-closed authentication**: Requests to `/mcp` and `/v1/*` require a valid Bearer token (`MY_SKILLS_MCP_BEARER_TOKEN` or an OAuth 2.1 verifier enforcing RFC 8707 audience binding and `skills:read` scope). Unauthenticated calls return HTTP 401 with RFC 9728 `WWW-Authenticate` metadata.
- **Read-only & path isolation**: All MCP tools declare `readOnlyHint: true` and never mutate the Catalog or Git repository. Every file read traverses `skillFilePath`, rejecting symlinks, `.git`, and traversal paths. `resources.subscribe` is explicitly declared `false`.

## Publication boundary

The public repository is exported from an allowlist. CI rejects root Inventory data, authored Skill trees, private Deck trees, environment files, and credential-shaped files. Secret scan output reports only file locations and rule identifiers.
