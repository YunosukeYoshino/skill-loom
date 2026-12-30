# Inventory の表示と tristate の描画

global_inventory_loaded() {
  local test_name="$1" port="$2" json="$3" status
  status=$(curl -s -o /dev/null -w "%{http_code}" "http://127.0.0.1:${port}/api/global" 2>/dev/null)

  if [ "$status" = "200" ] && assert_contains "$json" '"name":"alpha"'; then
    pass "$test_name: inventory answers 200 with the visible skill"
  else
    fail "$test_name: inventory answered HTTP $status without the visible skill" "$json"
    return 1
  fi
}

test_ui_hides_repo_local_management_skills() {
  local tmp_dir
  tmp_dir=$(mktemp -d)
  TMP_DIRS+=("$tmp_dir")
  setup_projection_fixture "$tmp_dir"
  cp -R .agents/skills/skills-add "$tmp_dir/active/skills-add"
  cp -R .agents/skills/skills-restore "$tmp_dir/archive/skills-restore"
  local -x MY_SKILLS_CATALOG_DIR="$tmp_dir"
  local -x MY_SKILLS_ACTIVE_DIR="$tmp_dir/active"
  local -x MY_SKILLS_ARCHIVE_DIR="$tmp_dir/archive"
  local -x MY_SKILLS_PRESETS_DIR="$tmp_dir/presets"

  echo "Running test_ui_hides_repo_local_management_skills..."
  local port=18800
  ./skill-loom ui --port "$port" > /dev/null 2>&1 &
  UI_PIDS+=($!)
  sleep 2

  if wait_for_port "$port"; then
    local json
    json=$(curl -s "http://localhost:${port}/api/global" 2>/dev/null || true)

    global_inventory_loaded "test_ui_hides_repo_local_management_skills" "$port" "$json" || return 0

    ! assert_contains "$json" '"name": "skills-add"' \
      && ! assert_contains "$json" '"name":"skills-add"' \
      && pass "test_ui_hides_repo_local_management_skills: hides skills-add" \
      || fail "test_ui_hides_repo_local_management_skills: skills-add visible"

    ! assert_contains "$json" '"name": "skills-restore"' \
      && ! assert_contains "$json" '"name":"skills-restore"' \
      && pass "test_ui_hides_repo_local_management_skills: hides skills-restore" \
      || fail "test_ui_hides_repo_local_management_skills: skills-restore visible"
  else
    fail "test_ui_hides_repo_local_management_skills: server did not start"
  fi
}

test_ui_hides_ignored_skills() {
  local tmp_dir
  tmp_dir=$(mktemp -d)
  TMP_DIRS+=("$tmp_dir")
  setup_projection_fixture "$tmp_dir"
  bun -e '
    const [path] = process.argv.slice(1);
    const lock = await Bun.file(path).json();
    lock.custom.skills.superpowers = { repoPath: "skills/a/superpowers", category: "a" };
    await Bun.write(path, JSON.stringify(lock));
  ' "$tmp_dir/skills.lock.json"
  mkdir "$tmp_dir/archive/simplify"
  printf -- '---\nname: simplify\ndescription: simplify fixture\n---\n' \
    > "$tmp_dir/archive/simplify/SKILL.md"
  printf '{"ignore":["superpowers","simplify"]}\n' > "$tmp_dir/.skills-ignore.json"
  local -x MY_SKILLS_CATALOG_DIR="$tmp_dir"
  local -x MY_SKILLS_ACTIVE_DIR="$tmp_dir/active"
  local -x MY_SKILLS_ARCHIVE_DIR="$tmp_dir/archive"
  local -x MY_SKILLS_PRESETS_DIR="$tmp_dir/presets"

  echo "Running test_ui_hides_ignored_skills..."
  local port=18801
  ./skill-loom ui --port "$port" > /dev/null 2>&1 &
  UI_PIDS+=($!)
  sleep 2

  if wait_for_port "$port"; then
    local json
    json=$(curl -s "http://localhost:${port}/api/global" 2>/dev/null || true)

    global_inventory_loaded "test_ui_hides_ignored_skills" "$port" "$json" || return 0

    ! assert_contains "$json" '"name": "superpowers"' \
      && ! assert_contains "$json" '"name":"superpowers"' \
      && pass "test_ui_hides_ignored_skills: hides missing ignored skill" \
      || fail "test_ui_hides_ignored_skills: superpowers visible"

    ! assert_contains "$json" '"name": "simplify"' \
      && ! assert_contains "$json" '"name":"simplify"' \
      && pass "test_ui_hides_ignored_skills: hides archived ignored skill" \
      || fail "test_ui_hides_ignored_skills: simplify visible"
  else
    fail "test_ui_hides_ignored_skills: server did not start"
  fi
}

register_cases \
test_ui_hides_repo_local_management_skills \
test_ui_hides_ignored_skills