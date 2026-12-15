import { web } from "@e2e-dev/web";
import type { E2EConfig } from "e2e";

export default {
  tests: "tests/**/*.e2e.ts",
  workers: 1,
  retries: 0,
  targets: [
    {
      name: "desktop",
      engine: web(),
      app: {
        url: "http://127.0.0.1:0",
        readyUrl: "http://127.0.0.1:{port}/api/drafts",
        command: {
          executable: "bash",
          args: ["e2e/serve.sh", "{port}"],
          cwd: "..",
          startupTimeout: 180_000,
          log: ".e2e/logs/app.log",
        },
      },
    },
  ],
} satisfies E2EConfig;
