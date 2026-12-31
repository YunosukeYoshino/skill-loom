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

async function rowPixels(app: App, browser: Browser, row: string) {
  const png = readFileSync(await app.screenshot("row"), "base64");
  return browser.evaluate(
    async ({ png, row }) => {
      const element = document.querySelector(row);
      if (!element) throw new Error(`no row matches ${row}`);
      const image = await createImageBitmap(
        new Blob([Uint8Array.from(atob(png), (char) => char.charCodeAt(0))])
      );
      const canvas = new OffscreenCanvas(image.width, image.height);
      const context = canvas.getContext("2d");
      if (!context) throw new Error("no 2d canvas");
      context.drawImage(image, 0, 0);
      const color = (x: number, y: number) =>
        context.getImageData(Math.round(x), Math.round(y), 1, 1).data.join(",");
      const { left, right, top, bottom } = element.getBoundingClientRect();
      const cornersAt = (inset: number) => [
        color(left + inset, top + inset),
        color(left + inset, bottom - 1 - inset),
        color(right - 1 - inset, top + inset),
        color(right - 1 - inset, bottom - 1 - inset),
      ];
      const colorsAlong = (
        from: number,
        to: number,
        at: (position: number) => string
      ) => {
        const radius = 10;
        const colors = new Set<string>();
        for (let p = from + radius; p < to - radius; p++) colors.add(at(p));
        return [...colors];
      };
      return {
        corners: cornersAt(1),
        cornerArcs: cornersAt(3),
        leftEdge: color(left + 1, (top + bottom) / 2),
        edges: {
          top: colorsAlong(left, right, (x) => color(x, top + 1)),
          bottom: colorsAlong(left, right, (x) => color(x, bottom - 2)),
          left: colorsAlong(top, bottom, (y) => color(left + 1, y)),
          right: colorsAlong(top, bottom, (y) => color(right - 2, y)),
        },
      };
    },
    { png, row }
  );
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
  const { corners, leftEdge } = await rowPixels(
    app,
    browser,
    'tr[data-selected="true"]'
  );
  return { corners, leftEdge };
}

export async function focusedRowPixels(app: App, browser: Browser) {
  const { corners, cornerArcs, edges } = await rowPixels(
    app,
    browser,
    "tr:focus-within"
  );
  return { corners, cornerArcs, edges };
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
