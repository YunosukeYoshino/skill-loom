# 3. Replace on Skill Name Conflict

Date: 2026-09-28

## Status

Accepted. Partially amends [0002](0002-no-namespaced-external-skills.md).

## Context

ADR 0002 rejects every Skill Name Conflict and asks the user to remove the existing skill first. In practice most conflicts are with skills the user already keeps in Active or Archive — an External Skill from another source, or a directory installed outside the Inventory. Switching meant removing it (which also strips it from Project Decks), then adding the new one, then restoring its state and deck membership by hand.

## Decision

A conflict can be resolved by **Skill Replacement**. When adding, a replaceable conflict is not silently skipped: it needs approval. Each selected conflicting skill must be resolved to either "keep existing" or "replace" — neither is preselected — before the add can proceed. To support the choice, both sides are shown with their source (an unmanaged directory shows as unknown), state, Project Deck count, and description.

- Replaceable owners: an External Skill from another source, an on-disk directory that is not in the Inventory, and a Custom Skill in Archive (amended 2026-12-14). Vendor Skills and Active Custom Skills stay non-replaceable: they are Catalog-authored and must not disappear as a side effect of adding something. Archiving a Custom Skill is the user's signal that it is retired, so its name can be handed over.
- Replacing an archived Custom Skill also sets aside its Catalog source directory and its `custom` lock entry. Rollback restores both. On success the source goes to the trash and its deletion is part of the import commit, so it can still be recovered from git history.
- The name does not change, so the Active / Archive state and Project Deck membership carry over.
- The old skill is set aside before installing and restored if the install or registration fails. Only after success is the old External Skill removed from management, or the unmanaged directory moved to the trash (it may not be re-fetchable).
- The set-aside survives a crash. A journal holding each name's prior state and lock entries is written next to the stashed copy (inside Archive, hidden) before anything moves. Confirming that the new skill is on disk is the commit point: a failure before it rolls back, a failure after it keeps finishing, and on startup a leftover journal is rolled back or finished by the same rule. Lock entries are restored per name, never as whole files, so unrelated changes made in the meantime survive. A restore target that is already taken is left alone with a warning.
- A selected skill already installed from the same source has no conflict and is not replaced, but a failed add must not touch it either (amended 2026-12-30). It stays where it is; its files are copied into the set-aside and its lock entries into the journal, and a failure restores both. Only skills that were neither registered nor on disk are cleaned up as leftovers of the failed add.
- Rollback does not depend on saving the journal (amended 2026-12-31). A row still needs restoring only while its stashed copy exists, and restoring moves that copy away, so an outdated journal cannot restore the same row twice. Lock entries go back before the files. For a row whose files are already back, recovery restores its lock entries only if the Inventory Lock could not be saved, and never replaces one that a later import registered. A failure to save the skills CLI lock alone is reported as a warning and not retried. Journals from versions that did not work this way are marked by a missing `stashTracksRestore`, and their finished rows still get their links and lock entries. If the commit cannot be recorded, the set-aside is discarded instead, which also prevents a rollback at the next start. If that fails too, the new skill is not moved any further, the next start rolls back, and the warning says so.
- Startup recovery never overwrites agent links or folders the user may have changed since the failure (amended 2026-12-31). It only replaces links that point at Active, or missing ones. A real folder in a link's place may be a leftover copy from the skills CLI, but it cannot be told apart from the user's, so it stays, with a warning when a recorded link could not be put back. Journals from versions that did not record links are the exception: recovery still sets the standard links, or removes them for a skill that was not in Active.
- An Off skill has nothing on disk to swap, so its replacement only points the lock entry at the new source; the next activation installs it.
- A name present in both Active and Archive is not replaced: it is unclear which copy to keep.
- A legacy alias entry (`installSkill`) whose key is the name counts as an other-source External Skill and is replaceable.
- A legacy alias registered under a different key that installs the same upstream name from another source is not replaceable; it stays rejected. Nothing sits at that name to swap out, and replacing it would leave two entries managing the same upstream skill.
- A name provided twice within the same source (duplicate path) is not replaceable; it stays rejected.
- Replacement is offered in the Web UI only. `skills-add` gets no `--replace` until there is a need for it.

## Consequences

- Switching a skill's source is one reversible step instead of three manual ones.
- 0002's invariant still holds: one name, one managed skill.
- Vendor and Active Custom conflicts still require an explicit remove or vendor-fork. A Custom Skill frees its name once archived.
