#!/usr/bin/env bash
set -euo pipefail

sandbox="${1:?usage: seed.sh <path>/.e2e/sandbox}"
case "$sandbox" in
*/.e2e/sandbox) ;;
*)
  echo "seed.sh: refusing to reset $sandbox; the path must end in .e2e/sandbox" >&2
  exit 2
  ;;
esac
catalog="$sandbox/catalog"

rm -rf -- "$sandbox"

skill_md() {
  local dir="$1" name="$2" description="$3"
  mkdir -p "$dir"
  printf -- '---\nname: %s\ndescription: %s\n---\n\n# %s\n\nUse %s in end-to-end tests.\n' \
    "$name" "$description" "$name" "$name" >"$dir/SKILL.md"
}

mkdir -p "$sandbox/home" "$sandbox/active" "$sandbox/archive" "$sandbox/claude-skills" \
  "$sandbox/gemini-skills" "$sandbox/presets" "$sandbox/projects" "$sandbox/trash" "$sandbox/bin" \
  "$catalog/project-decks" "$catalog/shared-decks"

for name in alpha beta gamma delta; do
  skill_md "$catalog/skills/dev/$name" "$name" "E2E custom skill $name"
done
skill_md "$catalog/drafts/skills/ideas/draft-one" "draft-one" "E2E draft skill"

cat >"$catalog/skills.lock.json" <<'JSON'
{
  "version": 1,
  "custom": {
    "repo": "e2e-owner/e2e-catalog",
    "skills": {
      "alpha": { "repoPath": "skills/dev/alpha", "category": "dev" },
      "beta": { "repoPath": "skills/dev/beta", "category": "dev" },
      "gamma": { "repoPath": "skills/dev/gamma", "category": "dev" },
      "delta": { "repoPath": "skills/dev/delta", "category": "dev" }
    }
  },
  "external": {
    "ext-one": {
      "source": "e2e-owner/e2e-skills",
      "sourceUrl": "https://github.com/e2e-owner/e2e-skills.git",
      "skillPath": "skills/ext-one/SKILL.md"
    },
    "ext-two": {
      "source": "e2e-owner/e2e-skills",
      "sourceUrl": "https://github.com/e2e-owner/e2e-skills.git",
      "skillPath": "skills/ext-two/SKILL.md"
    }
  },
  "vendor": {}
}
JSON

cat >"$catalog/shared-decks/core.json" <<'JSON'
{ "name": "core", "description": "Skills included in every applied Project Deck", "skills": [] }
JSON
cat >"$catalog/project-decks/web.json" <<'JSON'
{ "name": "web", "description": "E2E project deck", "extends": ["core"], "skills": ["alpha"] }
JSON

cat >"$sandbox/presets/focus.json" <<'JSON'
{ "name": "focus", "skills": ["alpha", "gamma"] }
JSON

cat >"$sandbox/candidates.json" <<'JSON'
[
  { "name": "ext-one", "description": "E2E external skill one", "path": "skills/ext-one/SKILL.md" },
  { "name": "ext-two", "description": "E2E external skill two", "path": "skills/ext-two/SKILL.md" },
  { "name": "ext-three", "description": "E2E external skill three", "path": "skills/ext-three/SKILL.md" }
]
JSON

for name in alpha beta; do
  cp -R "$catalog/skills/dev/$name" "$sandbox/active/$name"
  ln -s "$sandbox/active/$name" "$sandbox/claude-skills/$name"
  ln -s "$sandbox/active/$name" "$sandbox/gemini-skills/$name"
done
cp -R "$catalog/skills/dev/delta" "$sandbox/archive/delta"
skill_md "$sandbox/active/ext-one" "ext-one" "E2E external skill one"

cat >"$sandbox/.skill-lock.json" <<'JSON'
{
  "version": 3,
  "dismissed": ["update-notice"],
  "skills": {
    "ext-one": { "source": "e2e-owner/e2e-skills", "installedAt": "2026-01-01T00:00:00.000Z" }
  }
}
JSON

cat >"$sandbox/bin/trash" <<SH
#!/usr/bin/env bash
set -euo pipefail
for path in "\$@"; do
  item="\$(mktemp -d "$sandbox/trash/item.XXXXXX")"
  mv -- "\$path" "\$item/"
done
SH
cat >"$sandbox/bin/skills" <<SH
#!/usr/bin/env bash
printf '%s\n' "\$*" >>"$sandbox/skills-cli.log"
echo "e2e: the skills CLI is stubbed" >&2
exit 1
SH
chmod +x "$sandbox/bin/trash" "$sandbox/bin/skills"

git -C "$catalog" init -q -b main
git -C "$catalog" -c core.hooksPath=/dev/null -c user.name=e2e -c user.email=e2e@example.invalid add -A
git -C "$catalog" -c core.hooksPath=/dev/null -c user.name=e2e -c user.email=e2e@example.invalid commit -q -m "chore: seed e2e catalog"
