import { expect, test } from "bun:test";
import { pickProjectFolder } from "./infrastructure/project-folder-picker";
import { createProjectRoutes } from "./projectRoutes";

function requestFolder(platform: NodeJS.Platform, run: () => Promise<string>) {
  const app = createProjectRoutes(() => pickProjectFolder(platform, run));
  return app.request("/pick-folder", { method: "POST" });
}

test("returns the selected absolute path, preserving spaces", async () => {
  const response = await requestFolder(
    "darwin",
    async () => "/Users/My Repo /\n"
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ path: "/Users/My Repo " });
});

test("cancelling folder selection succeeds without a path", async () => {
  const response = await requestFolder("darwin", async () => "\n");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ path: null });
});

test("other platforms can still enter a path manually", async () => {
  const response = await requestFolder("linux", async () => {
    throw new Error("must not launch osascript");
  });
  expect(response.status).toBe(501);
  expect(await response.json()).toHaveProperty("message");
});

test("a failed dialog returns an error instead of a cancellation", async () => {
  const response = await requestFolder("darwin", async () => {
    throw new Error("osascript failed");
  });
  expect(response.status).toBe(500);
  expect(await response.json()).toHaveProperty("message");
});
