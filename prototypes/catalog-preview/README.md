# Interactive catalog preview

An isolated, synthetic-data preview of the approved Catalog Inspector designs in [Paper](https://app.paper.design/file/01M9XCFNMYKGS9RV5MZ93BBAT7/Pa7).

## Open the preview

1. Run `bun prototypes/catalog-preview/build-preview.js` from the repository root.
2. Open the generated `prototypes/catalog-preview/skill-loom-preview.html` in a browser.

The generated HTML works offline. It embeds its scripts, styles, blue Woven S logo, and fonts. There are no remote imports, runtime dependencies, API calls, or production deployment. Reloading clears all demo changes. No catalog files, project checkouts, or installed skills are read or changed.

## Flows

- **Global skills** starts with 304 synthetic skills, including 182 Active, 83 Off, and 39 Archive. Scroll to load more without losing the inspector or checkbox selection. Search, sort, filter, bulk changes, demo Sync and Reset, presets, Hermes profile simulation, and SKILL.md previews are operable.
- **Drafts** supports creating, reviewing, and promoting a draft. Promotion selects the resulting skill in Global.
- **Projects** supports demo registration and project-only skill changes.
- **Decks** previews a deck’s project impact and carries applied skills into Projects.
- **External** previews repository imports and resolves duplicate names before adding skills to Global.

## Files and integration

`shell.js` owns navigation and the mutable demo state. `demo-data.js` creates a fresh seed. Each non-Global page exports `mount(root, ctx)` and returns its cleanup function. The content root excludes the shared sidebar. Page styles are scoped locally.

| State                              | Owner and purpose                                                                                    |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `global`                           | Search, filters, checkbox selection, inspector, pending projection, presets, and demo Hermes profile |
| `promotedSkills`, `draftPromotion` | Drafts handoff into Global                                                                           |
| `importedSkills`                   | Successfully imported External skills, deduplicated by name in Global                                |
| `projectsDemo`                     | Shared project selection, skill catalog, and project copies                                          |
| `decksDemo`                        | Deck selection and apply flow                                                                        |
| `deckMembership`                   | Shared sidebar counts and Global’s Add to deck action                                                |

`build-preview.js` bundles the portable page modules into one inline module without a package install. The generated artifact is ignored by git.

Imported demo skills use their name as the shared ID, matching deck membership and project skill IDs. The upstream repository stays in `repository`; Projects displays categorical sources (`Custom`, `External`, or `Vendor`) for filtering. Draft promotion and External import check current shared names before adding anything, leaving existing skills and conflicting drafts unchanged.

## Font licenses

Fraunces, IBM Plex Mono, and Instrument Sans are bundled under the accompanying SIL Open Font License files. Font files originate from Google Fonts. Open **my-skills → Font licenses** to read these licenses in the standalone preview. The blue Woven S SVG was supplied for this preview.
