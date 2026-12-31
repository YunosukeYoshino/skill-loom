import type { Browser } from "@e2e-dev/web";
import type { App, Screen } from "e2e";
import { cornerPoints, pixelsAt } from "./pixels.ts";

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

export async function selectedRowPixels(app: App, browser: Browser) {
  const { left, right, top, bottom } = await browser.evaluate(() => {
    const row = document.querySelector('tr[data-selected="true"]');
    if (!row) throw new Error("no selected row");
    const { left, right, top, bottom } = row.getBoundingClientRect();
    return { left, right, top, bottom };
  });
  const [leftEdge, ...corners] = await pixelsAt(app, browser, [
    { x: left + 1, y: (top + bottom) / 2 },
    ...cornerPoints({ left, right, top, bottom }, 1),
  ]);
  return { corners, leftEdge };
}
