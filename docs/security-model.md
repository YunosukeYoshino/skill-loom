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

## Local Web UI

The UI is intended for localhost use. It has no authentication or authorization layer. Keep the default local bind and do not place it behind a public tunnel or internet-facing proxy.

## Publication boundary

The public repository is exported from an allowlist. CI rejects root Inventory data, authored Skill trees, private Deck trees, environment files, and credential-shaped files. Secret scan output reports only file locations and rule identifiers.
