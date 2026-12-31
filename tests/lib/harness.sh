# テストハーネス: カウンタ、サンドボックス、アサーション、ケース登録。

# SPA API mode: serve built frontend, no Vite in tests
export MY_SKILLS_VITE=0
export GIT_CONFIG_GLOBAL=/dev/null
export GIT_CONFIG_NOSYSTEM=1
frontend_build_is_fresh() {
  [ -f app/frontend/dist/index.html ] && bun -e '
    import { isFrontendBuildFresh } from "./app/backend/frontendBuild.ts";
    process.exit(isFrontendBuildFresh("app/frontend") ? 0 : 1);
  '
}
if ! frontend_build_is_fresh; then
  echo "Building frontend for UI tests..."
  (cd app/frontend && bun run build)
fi

PASS=0
FAIL=0
TOTAL=0
UI_PIDS=()
TMP_DIRS=()
CASES=()

source tests/lib/isolated-home.sh

# Keep the real ~/.claude, ~/.gemini and skills CLI lock out of reach: Apply now
# writes to all three, so an unscoped test would delete the developer's symlinks.
TEST_SANDBOX=$(mktemp -d)
TMP_DIRS+=("$TEST_SANDBOX")
isolate_home "$TEST_SANDBOX/home"
mkdir -p "$TEST_SANDBOX/trash"
cat > "$TEST_SANDBOX/trash-bin" <<'SH'
#!/bin/bash
set -euo pipefail
trash_root="${MY_SKILLS_TEST_TRASH_DIR:?}"
for path in "$@"; do
  item_dir=$(mktemp -d "$trash_root/item.XXXXXX")
  mv -- "$path" "$item_dir/$(basename "$path")"
done
SH
chmod +x "$TEST_SANDBOX/trash-bin"
export MY_SKILLS_TRASH_BIN="$TEST_SANDBOX/trash-bin"
export MY_SKILLS_TEST_TRASH_DIR="$TEST_SANDBOX/trash"
export MY_SKILLS_CLAUDE_SKILLS_DIR="$TEST_SANDBOX/claude-skills"
export MY_SKILLS_GEMINI_SKILLS_DIR="$TEST_SANDBOX/gemini-skills"
export MY_SKILLS_GLOBAL_LOCK_FILE="$TEST_SANDBOX/.skill-lock.json"
export MY_SKILLS_INSPECTIONS_DIR="$TEST_SANDBOX/skill-inspections"
export MY_SKILLS_SKILLSPECTOR_BIN="$TEST_SANDBOX/skillspector-not-installed"

pass() { PASS=$((PASS + 1)); TOTAL=$((TOTAL + 1)); echo "  PASS: $1"; }
fail() { FAIL=$((FAIL + 1)); TOTAL=$((TOTAL + 1)); echo "  FAIL: $1 ${2:-}"; }

# 配列が空のまま `"${arr[@]}"` を展開すると set -u で落ちる。空配列でも安全な形にして
# おかないと、本来の失敗がこの unbound variable に化けて原因が見えなくなる。
cleanup() {
  for pid in ${UI_PIDS[@]+"${UI_PIDS[@]}"}; do
    kill "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  done
  for dir in ${TMP_DIRS[@]+"${TMP_DIRS[@]}"}; do
    rm -rf -- "$dir" || true
  done
}
trap cleanup EXIT

# 各 tests/cases/*.sh が末尾で自分のケースを実行順に登録する。
register_cases() { CASES+=("$@"); }

# ---- helpers ----

assert_contains() {
  local haystack="$1" needle="$2"
  grep -qF -- "$needle" <<< "$haystack"
}

assert_matches() {
  local haystack="$1" pattern="$2"
  grep -qE "$pattern" <<< "$haystack"
}

launch_ui() {
  UI_LOG=$(mktemp "$TEST_SANDBOX/ui-log.XXXXXX")
  ./skill-loom ui --port 0 "$@" > "$UI_LOG" 2>&1 &
  UI_PIDS+=($!)
}

wait_for_ui_port() {
  local log="$1" deadline=$((SECONDS + ${2:-12})) port
  while [ $SECONDS -lt $deadline ]; do
    port=$(sed -nE 's#^Skill Loom UI on http://.+:([0-9]+)$#\1#p' "$log")
    if [ -n "$port" ]; then
      echo "$port"
      return 0
    fi
    sleep 0.1
  done
  cat "$log" >&2
  return 1
}

wait_for_ui_build() {
  local log="$1" pid="$2" deadline=$((SECONDS + ${3:-60}))
  while [ $SECONDS -lt $deadline ] && ps -p "$pid" > /dev/null; do
    grep -q "✓ built in" "$log" && return 0
    sleep 0.1
  done
  cat "$log" >&2
  return 1
}
