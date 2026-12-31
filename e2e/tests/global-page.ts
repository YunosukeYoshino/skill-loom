import type { Browser } from "@e2e-dev/web";
import type { App, Screen } from "e2e";
import { cornerPoints, edgePoints, pixelsAt } from "./pixels.ts";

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

function rowBox(browser: Browser, selector: string) {
  return browser.evaluate((selector: string) => {
    const row = document.querySelector(selector);
    if (!row) throw new Error(`no row matches ${selector}`);
    const { left, right, top, bottom } = row.getBoundingClientRect();
    return { left, right, top, bottom };
  }, selector);
}

export function cellWidths(browser: Browser, skill: string) {
  return browser.evaluate((name: string) => {
    const select = [...document.querySelectorAll(".skill-select")].find(
      (button) => button.textContent === name
    );
    const cells = select?.closest("tr")?.cells;
    if (!cells) throw new Error(`no row for ${name}`);
    return [...cells].map((cell) => cell.getBoundingClientRect().width);
  }, skill);
}

export async function selectedRowPixels(app: App, browser: Browser) {
  const box = await rowBox(browser, 'tr[data-selected="true"]');
  const [leftEdge, ...corners] = await pixelsAt(app, browser, [
    { x: box.left + 1, y: (box.top + box.bottom) / 2 },
    ...cornerPoints(box, 1),
  ]);
  return { corners, leftEdge };
}

export async function focusedRowPixels(app: App, browser: Browser) {
  const box = await rowBox(browser, "tr:focus-within");
  const edges = edgePoints(box, 10);
  const pixels = await pixelsAt(app, browser, [
    ...cornerPoints(box, 1),
    ...cornerPoints(box, 3),
    ...edges.top,
    ...edges.bottom,
    ...edges.left,
    ...edges.right,
  ]);
  const nextColors = (points: unknown[]) => [
    ...new Set(pixels.splice(0, points.length)),
  ];
  return {
    corners: pixels.splice(0, 4),
    cornerArcs: pixels.splice(0, 4),
    edges: {
      top: nextColors(edges.top),
      bottom: nextColors(edges.bottom),
      left: nextColors(edges.left),
      right: nextColors(edges.right),
    },
  };
}

function hiddenEdgesOfFocusedRow(browser: Browser) {
  return browser.evaluate(() => {
    const row = document.querySelector<HTMLTableRowElement>(
      ".nordic-global tr.refined-row:focus-within"
    );
    if (!row) return null;
    const { left, top, bottom } = row.getBoundingClientRect();
    const edges = { top: top + 1, bottom: bottom - 2 };
    return Object.entries(edges)
      .filter(([, y]) => !row.contains(document.elementFromPoint(left + 40, y)))
      .map(([edge]) => `row ${row.rowIndex} ${edge}`);
  });
}

async function tabThroughRows(browser: Browser, key: "Tab" | "Shift+Tab") {
  const hidden: string[] = [];
  for (let stops = 0; ; stops++) {
    const edges = await hiddenEdgesOfFocusedRow(browser);
    if (!edges) return { hidden, stops };
    hidden.push(...edges);
    await browser.keyboard.press(key);
  }
}

export async function tabThroughRowsBothWays(browser: Browser, screen: Screen) {
  await screen.getByRole("button", "alpha").focus();
  const down = await tabThroughRows(browser, "Tab");
  await stateRadio(screen, "gamma", "Off").focus();
  const up = await tabThroughRows(browser, "Shift+Tab");
  return { down, up };
}
