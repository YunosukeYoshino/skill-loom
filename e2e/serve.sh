#!/usr/bin/env bash
set -euo pipefail

port="$1"
repo_root="$(cd "$(dirname "$0")/.." && pwd)"
sandbox="$repo_root/e2e/.e2e/sandbox"

bash "$repo_root/e2e/seed.sh" "$sandbox"

unset GITHUB_TOKEN GH_TOKEN MY_SKILLS_CATALOG_DIR MY_SKILLS_CATALOG_EXPLICIT \
  HERMES_HOME HERMES_DATA_DIR_SUFFIX MY_SKILLS_SOURCE_REPOS_FILE \
  XDG_STATE_HOME XDG_DATA_HOME FLATPAK_XDG_CONFIG_HOME CODEX_HOME CLAUDE_CONFIG_DIR \
  VIBE_HOME AUTOHAND_HOME GROK_HOME SARVAM_HOME REASONIX_HOME
export HOME="$sandbox/home"
export GH_CONFIG_DIR="$sandbox/home/.config/gh"
export XDG_CONFIG_HOME="$sandbox/home/.config"
export MY_SKILLS_CATALOG_DIR="$sandbox/catalog"
export MY_SKILLS_CATALOG_EXPLICIT=1
export MY_SKILLS_ACTIVE_DIR="$sandbox/active"
export MY_SKILLS_ARCHIVE_DIR="$sandbox/archive"
export MY_SKILLS_CLAUDE_SKILLS_DIR="$sandbox/claude-skills"
export MY_SKILLS_GEMINI_SKILLS_DIR="$sandbox/gemini-skills"
export MY_SKILLS_GLOBAL_LOCK_FILE="$sandbox/.skill-lock.json"
export MY_SKILLS_PRESETS_DIR="$sandbox/presets"
export MY_SKILLS_PROJECTS_DIR="$sandbox/projects"
export MY_SKILLS_EXTERNAL_CANDIDATES_FILE="$sandbox/candidates.json"
export MY_SKILLS_TRASH_BIN="$sandbox/bin/trash"
export MY_SKILLS_ADD_BIN="$sandbox/bin/skills"
export MY_SKILLS_UPDATE_BIN="$sandbox/bin/skills"
export MY_SKILLS_REMOVE_BIN="$sandbox/bin/skills"
export MY_SKILLS_INSPECTIONS_DIR="$sandbox/skill-inspections"
export MY_SKILLS_SKILLSPECTOR_BIN="$sandbox/bin/skillspector"
export MY_SKILLS_AUTO_COMMIT=0
export MY_SKILLS_VITE=0

cd "$repo_root"
bun run --cwd app/frontend build >&2
exec bun app/backend/index.ts --host 127.0.0.1 --port "$port"
