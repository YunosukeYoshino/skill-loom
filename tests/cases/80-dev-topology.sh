# 開発時トポロジ: Hono 公開ポート vs Vite 内部ポート。
# harness は MY_SKILLS_VITE=0（dist 配信）が既定なので、ここだけ Vite を起こして
# 「内部ポート直叩きで /api が HTML 200 に落ちない」契約を固定する。

test_vite_direct_api_returns_json_502_not_spa_html() {
  echo "Running test_vite_direct_api_returns_json_502_not_spa_html..."
  local port=18980
  local tmp_dir
  tmp_dir=$(mktemp -d)
  TMP_DIRS+=("$tmp_dir")
  setup_projection_fixture "$tmp_dir"

  # harness の MY_SKILLS_VITE=0 を上書きして Vite 子プロセスを起動する。
  MY_SKILLS_VITE=1 MY_SKILLS_CATALOG_DIR="$tmp_dir" \
    MY_SKILLS_ACTIVE_DIR="$tmp_dir/active" \
    MY_SKILLS_ARCHIVE_DIR="$tmp_dir/archive" \
    MY_SKILLS_AUTO_COMMIT=0 \
    ./skill-loom ui --port "$port" >"$tmp_dir/ui.log" 2>&1 &
  UI_PIDS+=($!)

  # Vite 起動は dist 配信より遅いので待ちを伸ばす。
  local attempts=0
  while [ $attempts -lt 60 ]; do
    if curl -s -o /dev/null "http://localhost:${port}/" 2>/dev/null; then
      break
    fi
    sleep 0.5
    attempts=$((attempts + 1))
  done
  if [ $attempts -ge 60 ]; then
    fail "test_vite_direct_api_returns_json_502_not_spa_html: public UI did not start"
    return
  fi

  # ログに Vite ポートが出るまで短く待つ。
  local vite_port=""
  attempts=0
  while [ $attempts -lt 40 ]; do
    vite_port=$(grep -Eo 'Vite dev server on 127\.0\.0\.1:[0-9]+' "$tmp_dir/ui.log" 2>/dev/null \
      | grep -Eo '[0-9]+$' | tail -1 || true)
    if [ -n "$vite_port" ]; then
      break
    fi
    sleep 0.25
    attempts=$((attempts + 1))
  done
  if [ -z "$vite_port" ]; then
    fail "test_vite_direct_api_returns_json_502_not_spa_html: vite port not found in log"
    return
  fi

  local public_code public_ct public_body
  public_code=$(curl -s -o "$tmp_dir/public.json" -w "%{http_code}" \
    -D "$tmp_dir/public.headers" \
    "http://localhost:${port}/api/external-sources" 2>/dev/null || echo "000")
  public_body=$(cat "$tmp_dir/public.json" 2>/dev/null || true)
  public_ct=$(grep -i '^content-type:' "$tmp_dir/public.headers" 2>/dev/null | tr -d '\r' || true)

  [ "$public_code" = "200" ] && assert_contains "$public_body" '"page":"external-sources"' \
    && assert_contains "$public_ct" "application/json" \
    && pass "test_vite_direct_api_returns_json_502_not_spa_html: public port still serves JSON API" \
    || fail "test_vite_direct_api_returns_json_502_not_spa_html: public port broken (HTTP $public_code, ct=$public_ct)"

  local vite_code vite_ct vite_body
  vite_code=$(curl -s -o "$tmp_dir/vite.json" -w "%{http_code}" \
    -D "$tmp_dir/vite.headers" \
    "http://127.0.0.1:${vite_port}/api/external-sources" 2>/dev/null || echo "000")
  vite_body=$(cat "$tmp_dir/vite.json" 2>/dev/null || true)
  vite_ct=$(grep -i '^content-type:' "$tmp_dir/vite.headers" 2>/dev/null | tr -d '\r' || true)

  [ "$vite_code" = "502" ] \
    && pass "test_vite_direct_api_returns_json_502_not_spa_html: vite direct /api returns 502" \
    || fail "test_vite_direct_api_returns_json_502_not_spa_html: expected 502, got HTTP $vite_code (body=$(printf '%.60s' "$vite_body"))"

  assert_contains "$vite_ct" "application/json" \
    && pass "test_vite_direct_api_returns_json_502_not_spa_html: vite direct /api is JSON not HTML" \
    || fail "test_vite_direct_api_returns_json_502_not_spa_html: expected JSON content-type, got [$vite_ct]"

  assert_contains "$vite_body" "Skill Loom UI" \
    && pass "test_vite_direct_api_returns_json_502_not_spa_html: points at public UI" \
    || fail "test_vite_direct_api_returns_json_502_not_spa_html: guidance message missing"

  # 回帰: SPA index を 200 で返さないこと（旧挙動の検知）
  if assert_contains "$vite_body" "<!doctype html>"; then
    fail "test_vite_direct_api_returns_json_502_not_spa_html: vite leaked SPA HTML for /api"
  else
    pass "test_vite_direct_api_returns_json_502_not_spa_html: does not return SPA HTML"
  fi

  # HMR の WebSocket 中継は他サイトのページからの接続を受けない。
  local ws_evil ws_local
  ws_evil=$(hmr_upgrade_status "$port" "https://evil.example")
  ws_local=$(hmr_upgrade_status "$port" "http://localhost:${port}")
  [ "$ws_evil" = "403" ] \
    && pass "test_vite_direct_api_returns_json_502_not_spa_html: foreign-origin HMR upgrade is 403" \
    || fail "test_vite_direct_api_returns_json_502_not_spa_html: expected 403 for foreign-origin upgrade, got $ws_evil"
  [ "$ws_local" = "101" ] \
    && pass "test_vite_direct_api_returns_json_502_not_spa_html: same-origin HMR upgrade still works" \
    || fail "test_vite_direct_api_returns_json_502_not_spa_html: expected 101 for same-origin upgrade, got $ws_local"
}

test_ui_rebuilds_frontend_with_old_api_version() {
  echo "Running test_ui_rebuilds_frontend_with_old_api_version..."
  local port=18981
  local tmp_dir engine frontend
  tmp_dir=$(mktemp -d)
  TMP_DIRS+=("$tmp_dir")
  engine="$tmp_dir/engine"
  frontend="$engine/app/frontend"
  setup_projection_fixture "$tmp_dir"

  mkdir -p "$frontend/dist"
  cp skill-loom "$engine/"
  cp -R app/backend app/shared "$engine/app/"
  cp -R app/frontend/{src,public,index.html,package.json,tsconfig.json,vite.config.ts} "$frontend/"
  ln -s "$REPO_ROOT/node_modules" "$engine/node_modules"
  ln -s "$REPO_ROOT/app/frontend/node_modules" "$frontend/node_modules"
  printf '%s\n' '<!doctype html><meta name="skill-loom-api-version" content="2" /><title>Old Skill Loom UI</title>' >"$frontend/dist/index.html"

  (
    unset MY_SKILLS_VITE
    MY_SKILLS_ACTIVE_DIR="$tmp_dir/active" \
      MY_SKILLS_ARCHIVE_DIR="$tmp_dir/archive" \
      MY_SKILLS_AUTO_COMMIT=0 \
      exec "$engine/skill-loom" --catalog-dir "$tmp_dir" ui --port "$port"
  ) >"$tmp_dir/ui.log" 2>&1 &
  UI_PIDS+=($!)

  if ! wait_for_port "$port"; then
    fail "test_ui_rebuilds_frontend_with_old_api_version: UI did not start ($(tail -15 "$tmp_dir/ui.log"))"
    return
  fi

  local html
  html=$(curl -fsS "http://localhost:${port}/external-sources") || html=""
  assert_contains "$html" 'name="skill-loom-api-version" content="3"' \
    && assert_contains "$html" 'src="/assets/' \
    && pass "test_ui_rebuilds_frontend_with_old_api_version: launcher serves the rebuilt static UI" \
    || fail "test_ui_rebuilds_frontend_with_old_api_version: launcher served outdated or unbuilt HTML"
}

hmr_upgrade_status() {
  local port="$1" origin="$2"
  # 101 のあと接続が開いたままなので、--max-time で切って状態コードだけ取る。
  curl -s --http1.1 --max-time 2 -o /dev/null -w "%{http_code}" \
    -H "Connection: Upgrade" -H "Upgrade: websocket" \
    -H "Sec-WebSocket-Version: 13" -H "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==" \
    -H "Sec-WebSocket-Protocol: vite-hmr" -H "Origin: $origin" \
    "http://localhost:${port}/" 2>/dev/null || true
}

register_cases \
  test_vite_direct_api_returns_json_502_not_spa_html \
  test_ui_rebuilds_frontend_with_old_api_version
