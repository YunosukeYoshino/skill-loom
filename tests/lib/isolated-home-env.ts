/**
 * Variables the skills CLI and the agents obey over HOME when they pick where
 * to write. Replacing HOME alone still reaches the developer's own files.
 */
export const HOME_OVERRIDES = [
  "XDG_STATE_HOME",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "FLATPAK_XDG_CONFIG_HOME",
  "CODEX_HOME",
  "CLAUDE_CONFIG_DIR",
  "HERMES_HOME",
  "VIBE_HOME",
  "AUTOHAND_HOME",
  "GROK_HOME",
  "SARVAM_HOME",
  "REASONIX_HOME",
];

const MY_SKILLS_LOCATION = /^MY_SKILLS_.+_(DIR|FILE)$/;

export function isolatedHomeEnv(
  home: string,
  extra: Record<string, string> = {}
): Record<string, string> {
  const inherited = Object.entries(process.env).filter(
    (entry): entry is [string, string] =>
      entry[1] !== undefined &&
      !HOME_OVERRIDES.includes(entry[0]) &&
      !MY_SKILLS_LOCATION.test(entry[0])
  );
  return { ...Object.fromEntries(inherited), HOME: home, ...extra };
}
