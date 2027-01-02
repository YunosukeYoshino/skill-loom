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
- Progress is recorded per step, not inferred from values (amended 2026-12-31). The set-aside holds one empty file for each remaining step of each skill: its files, its Catalog source, its Inventory Lock entry, its skills CLI lock entry, and each agent link. All of them, and the record that marks the commit, are written before anything moves. Finishing a step deletes its file and committing is a rename, so neither writes new file contents. On a full disk a rename can still fail (corrected 2027-01-01). A failed commit is rolled back, and any other failed step keeps its file, so the next recovery that can write continues from there. The set-aside is kept until no step remains, and the next start, or the next import, continues with only the remaining steps.
- Each set-aside belongs to one import, and that is how a leftover is told apart from a later success (amended 2026-12-31). An import that commits cancels the remaining steps of older set-asides for the names it brought in. Comparing lock entries cannot do this, because the entry a failed import left behind looks the same as one a later import registered.
- An import that cannot record its commit fails and is rolled back at once (amended 2026-12-31). Names leave the ignore list only after the commit, and that step is also retried.
- Recovery does not undo a manual change to a lock entry it has already restored. If the user has since registered the name as a Custom Skill, no lock entry is put back. If only the skills CLI lock is left, it is put back only while the Inventory Lock entry is still the restored one.
- Set-asides from older versions have no step files. Recovery derives the remaining steps from the progress those versions did record.
- Startup recovery never overwrites agent links or folders the user may have changed since the failure (amended 2026-12-31). It only replaces links that point at Active, or missing ones. A real folder in a link's place may be a leftover copy from the skills CLI, but it cannot be told apart from the user's, so it stays, with a warning when a recorded link could not be put back. A link that failed to be put back is retried under the same rule. A link blocked by a real folder is not: recovery warns once and treats it as done, so moving the folder away later does not bring the link back. Journals from versions that did not record links are the exception: recovery still sets the standard links, or removes them for a skill that was not in Active.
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
