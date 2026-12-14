import type { Screen } from "e2e";

type ProjectionState = "Active" | "Archive" | "Off";

export function stateRadio(
  screen: Screen,
  skill: string,
  state: ProjectionState
) {
  return screen
    .getByRole("radiogroup", `${skill} state`)
    .getByRole("radio", state);
}

export function pendingChanges(screen: Screen) {
  return screen.getByRole("status").filter({ hasText: "Unsynced changes" });
}

export async function changeState(
  screen: Screen,
  skill: string,
  state: ProjectionState,
  commit: "Sync" | "Reset" = "Sync"
) {
  await stateRadio(screen, skill, state).check();
  await pendingChanges(screen).getByRole("button", commit).tap();
}

export async function bulkOff(
  screen: Screen,
  answer: "Turn all off" | "Cancel"
) {
  await screen.getByText("Bulk actions").tap();
  await screen.getByRole("button", "Turn all off").tap();
  await screen
    .getByRole("dialog", "Turn all skills off")
    .getByRole("button", answer)
    .tap();
}

export async function openRestoreAll(screen: Screen) {
  await screen.getByRole("banner").getByText("Settings").tap();
  await screen.getByRole("button", "Restore all").tap();
  return screen.getByRole("dialog", "Restore all tracked skills?");
}

export async function previewRestorePrevious(screen: Screen) {
  await bulkOff(screen, "Turn all off");
  await screen.getByText("0 active, 1 archive, 5 off").waitFor();
  await screen.getByRole("button", "Restore previous").tap();
  return screen.getByRole("dialog", "Apply last active configuration");
}
