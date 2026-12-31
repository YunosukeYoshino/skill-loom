<h1 align="center">
  <img src="app/frontend/public/icon-192.png" width="64" height="64" alt=""><br>
  Skill Loom
</h1>

<p align="center">
  A local-first CLI and web UI for choosing which skills your coding agents can use on macOS.
</p>

<p align="center">
  <a href="https://github.com/YunosukeYoshino/skill-loom/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/YunosukeYoshino/skill-loom/ci.yml?branch=main&label=CI"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue.svg"></a>
  <a href="SUPPORT.md"><img alt="Platform: macOS" src="https://img.shields.io/badge/platform-macOS-lightgrey.svg"></a>
</p>

<p align="center">
  <a href="#installation">Install</a> ·
  <a href="#getting-started">Usage</a> ·
  <a href="docs/catalog-contract.md">Catalog contract</a> ·
  <a href="ARCHITECTURE.md">Architecture</a> ·
  <a href="docs/security-model.md">Security</a>
</p>

[![Global skills showing code-review selected, its source repository, and Active, Off and Archive controls](docs/assets/global-skills.png)](docs/assets/global-skills.png)

## Quick examples

In **Global skills**, select a skill to see its source and the decks that include it. Choose **Active**, **Off**, or **Archive**, then **Sync** to apply your changes or **Reset** to discard them.

To open the same view from a checkout, point the CLI at your catalog:

```bash
./skill-loom --catalog-dir /path/to/catalog ui
```

Preview an External Skill source, change Projection state, or export a Deck as an agent plugin:

```bash
./skill-loom --catalog-dir /path/to/catalog external preview owner/repo
./skill-loom --catalog-dir /path/to/catalog skill active my-skill --yes
./skill-loom --catalog-dir /path/to/catalog plugin export my-deck --out dist/my-deck
```

Most state-changing commands ask for confirmation. Use `--yes` only after reviewing the selected Catalog and target names. `all --apply`, `install-deck`, `link-agents`, `preset save`, `preset delete`, and `plugin export` run without asking.

When you run `project sync` in a terminal and the sync would remove skills, the question names them. Any answer other than `y` or `yes` changes nothing and exits with code 1. Scripts and agents should pass `--yes`, because an agent that uses a pseudo-terminal gets the same question. To see the plan without writing anything, run `project sync <name> --dry-run`.

The web UI also asks before a Deck sync that would remove skills from a project, and the dialog names them.

If an External Skill import fails in the web UI, the page keeps your selection and offers **Retry**. The full message is on the page or under **Error details**.

## Why should I use it?

- Keep private Skills, Decks, Agent definitions, and Inventory data outside the reusable Engine repository.
- Make the agent-visible runtime subset explicit instead of loading every tracked Skill into every session.
- Reproduce an Inventory from the validated Inventory Lock v1 file and its recorded External/Vendor sources.
- Manage the same Catalog model from the CLI and the localhost Web UI.
- Keep removals recoverable: Off transitions move through the macOS Trash.
- Maintain Project Skills as committed copies in project repositories, or export Decks as installable agent plugins.

Skill Loom distinguishes three pieces of state:

- **Inventory** is everything the Catalog tracks.
- **Projection** is the subset currently visible to agents.
- **Catalog** is the private repository that owns Skills, Decks, Drafts, Agent definitions, and lock files.

## Why shouldn't I use it?

- Skill Loom currently targets macOS. Cross-platform Trash behavior is intentionally out of scope for this release.
- It is a local, single-user control plane, not a hosted service. It does not provide authentication, authorization, or multi-user isolation.
- The Web UI is intended for localhost only. Do not expose it through a public tunnel or internet-facing proxy.
- It manages Skill files and Projection directories; it does not replace your agents' runtime configuration. It runs an agent only if you send a prompt to Codex while [editing a skill](docs/skill-workspaces.md), which needs a local Codex CLI 0.164.x.
- External Skill installation and updates cross network and trust boundaries. Review upstream sources and diffs before applying them. Skill Loom warns about [SkillSpector findings](docs/security-model.md#external-skill-inspection) after placing the files, but does not block them. You install SkillSpector separately, and a report with no findings does not prove that a skill is safe.
- The Catalog has a required file contract. If you want unstructured skill folders without a lock file or Decks, Skill Loom adds more structure than you need.

## Installation

Requirements: macOS, [Bun](https://bun.sh/), and Git.

```bash
git clone https://github.com/YunosukeYoshino/skill-loom.git
cd skill-loom
bun install --frozen-lockfile
bun install --cwd app/frontend --frozen-lockfile

./skill-loom --catalog-dir examples/catalog status
./skill-loom --catalog-dir examples/catalog list
```

The example Catalog is synthetic and safe to inspect. Before using it as your own Catalog, copy it into a separate Git repository and update `custom.repo` in `skills.lock.json`:

```bash
cp -R examples/catalog ../my-skill-catalog
```

## Getting started

Select the Catalog per command with `--catalog-dir`, or once for a shell session with `MY_SKILLS_CATALOG_DIR`:

```bash
export MY_SKILLS_CATALOG_DIR=/path/to/catalog
./skill-loom status
```

Start the local Web UI against the same Catalog:

```bash
./skill-loom ui
```

Open `http://127.0.0.1:8765`, or choose another port with `--port`. A fresh checkout has no frontend build, so the UI runs on the Vite dev server. To serve a static build instead, run `MY_SKILLS_VITE=0 ./skill-loom ui`. When serving in static mode, the UI builds the frontend if it is missing, older than its sources, or targets an older API. Once a build exists, static mode is the default. For hot reload during development, use `./skill-loom ui --dev`.

Common command families:

| Command family   | Purpose                                                                         |
| ---------------- | ------------------------------------------------------------------------------- |
| `status`, `list` | Inspect Inventory, Projection state, and Project Decks                          |
| `all`            | Preview restoring every tracked Skill, or restore with `--apply`                |
| `install-deck`   | Install a Project Deck's Skills into the active global Skills                   |
| `link-agents`    | Link named active Skills into the Claude Code and Antigravity Skill directories |
| `skill`          | Move named Skills between Active, Archive, and Off                              |
| `external`       | List, preview, check, update, and inspect External Skills                       |
| `custom`         | Check and update Custom Skills                                                  |
| `draft`          | List, promote, and install Draft Skills                                         |
| `deck`           | Show, save, merge, and apply Project or Shared Decks                            |
| `project`        | Register project checkouts and manage committed project Skill copies            |
| `preset`         | Save and reapply named subsets of active global Skills                          |
| `plugin`         | Export a Deck as an installable agent plugin package                            |
| `ui`             | Open the local web UI                                                           |

Run `./skill-loom --help` for the command list. Every command and subcommand also accepts `--help`, which prints its usage and options without running it, for example `./skill-loom external --help` or `./skill-loom project sync --help`.

<details>
<summary>Hermes Agent profiles and bulk sync</summary>

To install a skill in Hermes Agent, select it in **Global skills**, expand **Projection targets and more**, and turn on the switch for each profile you want in the right sidebar. Turn a switch off to remove a copy that Skill Loom installed. Other copies are shown as installed but not managed, and their switches are disabled. These switches do not change the skill's Global Projection state or overwrite existing files. The default destination is `~/.hermes/skills`; named profiles use `~/.hermes/profiles/<name>/skills`. Skill Loom also honors a custom `HERMES_HOME`. Hermes controls appear only when the home directory already exists.

Under **Hermes Agent bulk sync**, preview and apply the saved Global Active skills to one profile at a time. Each profile has its own **Exclude from bulk sync** settings, stored in the Catalog's `.hermes-skills.json`. Turning a skill's install switch off also excludes it; turning it on clears the exclusion. Bulk sync skips existing skills and removes excluded copies only when the same installation was recorded by Skill Loom. Copies made before this feature are left alone by bulk sync.

</details>

## Resources

- [Architecture](ARCHITECTURE.md): data flow, ownership boundaries, entry points, and repository layout
- [Catalog contract](docs/catalog-contract.md): required and optional Catalog files
- [Security model](docs/security-model.md): trust boundaries and local UI constraints
- [Migration guide](docs/migration.md): connecting an existing Skill portfolio
- [Skill workspaces](docs/skill-workspaces.md): inspection, editing, approval, and recovery behavior
- [ADR 0006](docs/adr/0006-project-skills-as-committed-copies.md): Project Skills as committed copies
