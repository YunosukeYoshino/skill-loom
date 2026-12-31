isolate_home() {
  local home="$1" redirects tool executable
  mkdir -p "$home/bin"
  for tool in bun node; do
    executable=$("$tool" -p process.execPath 2>/dev/null) || continue
    ln -s "$executable" "$home/bin/$tool"
  done
  ln -s bun "$home/bin/bunx"
  redirects=$(bun -e '
    import { isolatedHomeEnv } from "./tests/lib/isolated-home-env.ts";
    const kept = isolatedHomeEnv("");
    console.log(Object.keys(process.env).filter((name) => !(name in kept)).join(" "));
  ')
  unset $redirects
  export HOME="$home" PATH="$home/bin:$PATH"
}
