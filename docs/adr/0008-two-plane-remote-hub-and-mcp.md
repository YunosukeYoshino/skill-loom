# 8. Two-Plane Remote Hub and Read-Only MCP Distribution

Date: 2027-01-01

## Status

Accepted.

## Context

Skill Loom is a local-first Control Plane for a personal Catalog, Inventory, and local agent Projections. Two additional workflows now require remote access to the same Catalog:

1. **Multi-machine Hub sync**: Keep one always-on Hub machine as the Catalog Control Plane and synchronize `~/.agents/skills/` (shared across Muse Code, Claude Code, Codex, and Cursor) on multiple front-end machines over Tailscale, similar to a `t3-connect` workflow.
2. **Cloud agent consumption**: Let cloud-hosted agents—specifically Grok Bot and consumer Meta Muse—discover and read skills safely without direct filesystem access to the Hub.

Protocol and platform research surfaced constraints that prevent exposing the existing server directly:

- The local Web UI (`app/backend/index.ts`) has no authentication or authorization layer and is localhost-only ([`docs/security-model.md`](../security-model.md)). Placing it behind a public tunnel or internet-facing proxy would expose full Catalog mutation and local file operations.
- Consumer Meta Muse runs inside a cloud Secure VM that cannot reach private VPNs or private Tailnets; remote connectors must be reachable over public HTTPS.
- Grok Bot rejects localhost and private IP endpoints, faces OAuth discovery constraints on private `*.ts.net` hosts, and exposes only MCP `Tools` and `ui://` surfaces—not `Prompts` or general `resources/list`.
- The MCP Skills extension (`SEP-2640`, `io.modelcontextprotocol/skills`) standardizes skill discovery and file reads over MCP, but neither Grok Bot nor Meta Muse currently implements it, and the specification forbids implicit local execution of MCP-delivered skills.

## Decision

Split remote access into two isolated planes backed by one shared manifest and content-addressed blob domain layer.

| Dimension     | Plane 1: Private Tailnet Control Plane                 | Plane 2: Public Read-Only Agent Data Plane                                               |
| ------------- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| Consumers     | Hub Web UI, front-end PCs (`skill-loom connect`)       | Grok Bot, Meta Muse, remote MCP/REST clients                                             |
| Exposure      | Private Tailnet only (e.g., `tailscale serve`)         | Public HTTPS, separate process/port (`skill-loom mcp`) or edge snapshot (Workers/R2)     |
| Access mode   | Full Control Plane + node sync pull/report             | Strictly read-only, Deck allowlist (fail-closed)                                         |
| Endpoints     | Existing UI/API + `/api/nodes/*`, `/api/blobs/:sha256` | Streamable HTTP MCP (Tools + SEP-2640) + `/v1/decks/:deck/manifest`, `/v1/blobs/:sha256` |
| Auth boundary | Tailnet network + Tailscale Identity / Node Token      | OAuth 2.1 + PKCE (PRM, RFC 8707, CIMD/DCR, `skills:read`) or Static Bearer               |

### 1. Two-Plane Separation

- **Plane 1 (Private Tailnet Control Plane)**: Serve the existing Web UI and new node synchronization endpoints (`/api/nodes/*`, `/api/blobs/:sha256`) exclusively inside the private Tailnet (for example via `tailscale serve`). Front-end machines run `skill-loom connect` in a **Pull + Reconcile** loop: fetch the node's Desired Manifest, download missing SHA-256 blobs, and reconcile `~/.agents/skills/`. Managed skills with local modifications (drift) are reported and preserved rather than overwritten, and unmanaged skill directories are never deleted or adopted. The Hub's Catalog Git repository remains the sole source of truth for editing and Draft promotion.
- **Plane 2 (Public Read-Only Agent Data Plane)**: Run a dedicated read-only Streamable HTTP MCP and REST server (`skill-loom mcp`), isolated in process and port from `app/backend/index.ts`, or publish immutable snapshots conforming to the same contract to an edge runtime (such as Cloudflare Workers + R2). Exposure is **fail-closed by Deck allowlist**: only explicitly allowlisted Decks are visible. Drafts (`drafts/`) and non-allowlisted skills are structurally excluded from listing, reading, and blob resolution.

### 2. Unified Manifest and Content-Addressed Blob Contract

Both planes share the types in `app/shared/remote-types.ts` and the manifest/blob builder in `app/backend/domain/skill-manifest.ts`:

- Every Deck produces a deterministic `DeckManifest` (`schemaVersion: 1`) whose `revision` is a SHA-256 digest computed from the deck name and sorted `(name, treeHash)` entries.
- Each skill file entry records its POSIX relative path, size, lowercase 64-hex SHA-256 digest, POSIX permission bits (`mode`), binary flag, and MIME type.
- All file enumeration and reads go through `resolveCatalogPath` and `skillFilePath` (`app/backend/domain/skill-files.ts`), which reject absolute paths, `..`, backslashes, NUL bytes, `.git` segments, and symlinks anywhere along the resolved path.
- Blob fetches validate SHA-256 format, resolve only against files present in exposed Decks, and re-verify the digest before returning bytes.

### 3. Dual-Surface MCP and REST Design

Plane 2 serves three complementary read-only surfaces over the same manifest contract:

- **Primary MCP Tool surface (Grok Bot, Meta Muse, universal clients)**: Expose a small, deterministically ordered set of five read-only tools implementing three-stage Progressive Disclosure (avoiding per-skill tool bloat):
  1. `list_decks` — list allowlisted decks and skill counts.
  2. `search_skills` — filter exposed skill metadata (`name`, `description`) by optional deck and query.
  3. `get_skill` — return a skill's `SKILL.md`, frontmatter, and file index.
  4. `read_skill_file` — read a single bundled file within size limits (`DEFAULT_MAX_FILE_READ_BYTES`, 512 KiB).
  5. `get_deck_manifest` — return the full deterministic `DeckManifest` for an allowlisted deck.

  Every tool sets `readOnlyHint: true` and preserves strict read/write separation (no mixed read/write tools).

- **SEP-2640 extension surface (Claude Code, opencode, forward compatibility)**: Expose `io.modelcontextprotocol/skills` (`skills/list`, `skills/get`, `resources/read` for `skill://` URIs, and `resources/directory/read`). Manifests use static SHA-256 file listings—never `"dynamic"` manifests—enforcing the SEP-2640 per-skill bounds of 512 files and 16 MiB (`SEP_2640_MAX_FILES_PER_SKILL`, `SEP_2640_MAX_BYTES_PER_SKILL`). Advertise `resources.subscribe: false` explicitly so clients do not issue unrequested subscription loops.
- **Read-only REST surface (Muse Secure VM script sync)**: Expose `GET /v1/decks/:deck/manifest` and `GET /v1/blobs/:sha256` so cloud sandboxes such as Meta Muse's Secure VM can explicitly pull-sync skill directories into `~/workspace/custom-skills/` when script execution is needed, keeping execution inside the VM sandbox rather than implicit over MCP.

### 4. Authentication and Security Boundaries

- **Plane 1**: Protected by the Tailnet network boundary together with Tailscale Identity headers and/or per-node tokens. Never exposed via public funnels or internet proxies.
- **Plane 2**:
  - Supports OAuth 2.1 with PKCE, Protected Resource Metadata (RFC 9728), and Resource Indicators (RFC 8707), scoped strictly to read-only access (`skills:read`).
  - Supports both Client ID Metadata Documents (CIMD, preferred under current MCP authorization guidance) and Dynamic Client Registration (DCR, RFC 7591) during the client transition period.
  - Supports a personal Static Bearer token option for single-owner custom connectors that supply fixed HTTP headers.
  - Forbids Token Passthrough, enforces token audience (`aud` / RFC 8707 resource) verification, validates `Origin` and `Host` headers, and defends against DNS rebinding and SSRF.

## Consequences

### Benefits

- **Contained blast radius**: Probing or compromising the public Plane 2 endpoint cannot mutate the Catalog, trigger Git operations, access Drafts or unexposed skills, or reach the unauthenticated Plane 1 UI.
- **Single contract across all consumers**: Tailnet node reconciliation, MCP progressive disclosure tools, SEP-2640 resources, and VM REST pulls read the exact same deterministic manifest and SHA-256 blobs.
- **Immediate client compatibility with standards alignment**: Grok Bot and Meta Muse work immediately through the five read-only tools and REST pull endpoints, while SEP-2640 clients gain native support without protocol forks.
- **Bounded context cost**: Progressive disclosure and deterministic ordering keep tool schemas compact and prompt caches stable.

### Trade-offs

- **Operational surface**: Running two planes adds a second server process (or an edge snapshot deployment step) plus explicit Deck allowlist and credential management.
- **Dual MCP parity**: Tool responses and SEP-2640 methods must stay consistent over `skill-manifest.ts`.
- **Auth transition overhead**: Supporting both CIMD and DCR increases OAuth implementation complexity until target cloud clients standardize on CIMD.
- **Static size ceilings**: Enforcing SEP-2640 static limits (512 files / 16 MiB per skill) rejects oversized skills from remote manifests.

### Non-Goals

- **No remote authoring or unreviewed writes**: Plane 2 and connected nodes do not edit skills, promote Drafts, or commit to the Catalog Git repository.
- **No multi-tenant authorization model**: Plane 2 serves one owner's allowlisted Decks; platforms that share a Custom Connector across all bots in an account (such as Grok Bot) inherit that allowlist boundary.
- **No implicit skill execution over MCP**: MCP delivers instructions and files as read-only data; executing bundled scripts remains an explicit action inside a local machine or VM sandbox.
- **No forced overwrite of local drift**: Routine `skill-loom connect` sync preserves locally modified managed skills and never removes unmanaged directories.
