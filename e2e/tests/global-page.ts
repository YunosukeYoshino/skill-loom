import { readFileSync } from "node:fs";
import type { Browser } from "@e2e-dev/web";
import type { App, Screen } from "e2e";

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
  const png = readFileSync(await app.screenshot("selected-row"), "base64");
  return browser.evaluate(async (data: string) => {
    const row = document.querySelector('tr[data-selected="true"]');
    if (!row) throw new Error("no selected row");
    const image = await createImageBitmap(
      new Blob([Uint8Array.from(atob(data), (char) => char.charCodeAt(0))])
    );
    const canvas = new OffscreenCanvas(image.width, image.height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("no 2d canvas");
    context.drawImage(image, 0, 0);
    const color = (x: number, y: number) =>
      context.getImageData(Math.round(x), Math.round(y), 1, 1).data.join(",");
    const { left, right, top, bottom } = row.getBoundingClientRect();
    return {
      corners: [
        color(left + 1, top + 1),
        color(left + 1, bottom - 2),
        color(right - 2, top + 1),
        color(right - 2, bottom - 2),
      ],
      leftEdge: color(left + 1, (top + bottom) / 2),
    };
  }, png);
}
