import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test as base } from "@e2e-dev/web";

const seedScript = fileURLToPath(new URL("../seed.sh", import.meta.url));
export const sandbox = fileURLToPath(
  new URL("../.e2e/sandbox", import.meta.url)
);

export const test = base.extend<{ appOriginOnly: void; freshSandbox: void }>({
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
});

export { describe } from "@e2e-dev/web";
