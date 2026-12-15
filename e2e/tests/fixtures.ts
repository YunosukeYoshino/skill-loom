import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test as base } from "@e2e-dev/web";

const seedScript = fileURLToPath(new URL("../seed.sh", import.meta.url));
export const sandbox = fileURLToPath(
  new URL("../.e2e/sandbox", import.meta.url)
);

type FolderPickerReply =
  | { status: 200; json: { path: string } }
  | { status: 501; json: { message: string } };

const folderPickerUnavailable: FolderPickerReply = {
  status: 501,
  json: {
    message:
      "Folder selection is only available on macOS. Enter the path manually.",
  },
};

export const test = base.extend<{
  appOriginOnly: void;
  freshSandbox: void;
  folderPicker: { reply: (next: FolderPickerReply) => void };
}>({
  freshSandbox: [
    async ({}, use) => {
      execFileSync("bash", [seedScript, sandbox], { stdio: "inherit" });
      await use();
    },
    { auto: true },
  ],
  appOriginOnly: [
    async ({ app, browser }, use) => {
      if (app.baseUrl === undefined)
        throw new Error("the target has no app.url");
      const appOrigin = new URL(app.baseUrl).origin;
      await browser.route(/.*/, (route) =>
        new URL(route.request.url).origin === appOrigin
          ? route.fallback()
          : route.abort()
      );
      await use();
    },
    { auto: true },
  ],
  folderPicker: [
    async ({ browser }, use) => {
      let current: FolderPickerReply = folderPickerUnavailable;
      await browser.route(
        { method: "POST", url: "**/api/projects/pick-folder" },
        (route) => route.fulfill(current)
      );
      await use({
        reply: (next) => {
          current = next;
        },
      });
    },
    { auto: true },
  ],
});

export { describe } from "@e2e-dev/web";
