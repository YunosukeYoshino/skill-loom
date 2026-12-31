import { readFileSync } from "node:fs";
import type { Browser } from "@e2e-dev/web";
import type { App } from "e2e";

type Point = { x: number; y: number };
type Box = { left: number; right: number; top: number; bottom: number };

export const cornerPoints = (
  { left, right, top, bottom }: Box,
  inset: number
): Point[] => [
  { x: left + inset, y: top + inset },
  { x: left + inset, y: bottom - 1 - inset },
  { x: right - 1 - inset, y: top + inset },
  { x: right - 1 - inset, y: bottom - 1 - inset },
];

export const edgePoints = (
  { left, right, top, bottom }: Box,
  radius: number
) => {
  const between = (from: number, to: number) =>
    Array.from(
      { length: Math.ceil(to - from - 2 * radius) },
      (_, offset) => from + radius + offset
    );
  const xs = between(left, right);
  const ys = between(top, bottom);
  return {
    top: xs.map((x) => ({ x, y: top + 1 })),
    bottom: xs.map((x) => ({ x, y: bottom - 2 })),
    left: ys.map((y) => ({ x: left + 1, y })),
    right: ys.map((y) => ({ x: right - 2, y })),
  };
};

export async function pixelsAt(app: App, browser: Browser, points: Point[]) {
  const png = readFileSync(await app.screenshot("pixels"), "base64");
  return browser.evaluate(
    async ({ data, points }: { data: string; points: Point[] }) => {
      const image = await createImageBitmap(
        new Blob([Uint8Array.from(atob(data), (char) => char.charCodeAt(0))])
      );
      const canvas = new OffscreenCanvas(image.width, image.height);
      const context = canvas.getContext("2d");
      if (!context) throw new Error("no 2d canvas");
      context.drawImage(image, 0, 0);
      return points.map(({ x, y }) =>
        context.getImageData(Math.round(x), Math.round(y), 1, 1).data.join(",")
      );
    },
    { data: png, points }
  );
}
