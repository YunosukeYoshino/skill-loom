import { describe, expect, it } from "bun:test";
import {
  formatWatchEventText,
  parseConnectArgs,
  runConnectRegister,
  runConnectWatch,
} from "./connectCli";

describe("connectCli", () => {
  it("validates --kind against allowed node kinds", () => {
    const invalid = parseConnectArgs(
      [
        "register",
        "--hub",
        "https://hub.example.ts.net",
        "--name",
        "My Node",
        "--deck",
        "core",
        "--kind",
        "invalid-kind",
      ],
      "/tmp/skills",
      {}
    );
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.error).toContain("Invalid --kind");

    for (const kind of [
      "local-machine",
      "muse-vm",
      "grok-bot",
      "hermes-profile",
    ]) {
      const valid = parseConnectArgs(
        [
          "register",
          "--hub",
          "https://hub.example.ts.net",
          "--name",
          "My Node",
          "--deck",
          "core",
          "--kind",
          kind,
        ],
        "/tmp/skills",
        {}
      );
      expect(valid.ok).toBe(true);
    }
  });

  it("rejects plaintext http:// with --token for non-localhost hubs but allows https:// and loopback", () => {
    const rejected = parseConnectArgs(
      [
        "sync",
        "--hub",
        "http://hub.tail1234.ts.net:8765",
        "--node",
        "front-pc",
        "--token",
        "secret-token",
      ],
      "/tmp/skills",
      {}
    );
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) expect(rejected.error).toContain("plaintext http://");

    const rejectedEnvToken = parseConnectArgs(
      ["sync", "--hub", "http://192.168.1.20:8765", "--node", "front-pc"],
      "/tmp/skills",
      { MY_SKILLS_HUB_TOKEN: "env-secret" }
    );
    expect(rejectedEnvToken.ok).toBe(false);

    for (const allowedHub of [
      "https://hub.tail1234.ts.net",
      "http://localhost:8765",
      "http://127.0.0.1:8765",
      "http://[::1]:8765",
    ]) {
      const allowed = parseConnectArgs(
        [
          "sync",
          "--hub",
          allowedHub,
          "--node",
          "front-pc",
          "--token",
          "secret-token",
        ],
        "/tmp/skills",
        {}
      );
      expect(allowed.ok).toBe(true);
    }
  });

  it("returns HTTP status and body excerpt when register receives non-JSON HTML errors", async () => {
    const parsed = parseConnectArgs(
      [
        "register",
        "--hub",
        "https://hub.example.ts.net",
        "--name",
        "Front PC",
        "--deck",
        "laptop",
      ],
      "/tmp/skills",
      {}
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const html502 = await runConnectRegister(
      parsed.value,
      async () =>
        new Response("<html><body><h1>502 Bad Gateway</h1></body></html>", {
          status: 502,
          headers: { "content-type": "text/html" },
        })
    );
    expect(html502.ok).toBe(false);
    if (!html502.ok) {
      expect(html502.error).toContain("502");
      expect(html502.error).toContain("502 Bad Gateway");
    }

    const nonJson200 = await runConnectRegister(
      parsed.value,
      async () =>
        new Response("plain text ok", {
          status: 200,
          headers: { "content-type": "text/plain" },
        })
    );
    expect(nonJson200.ok).toBe(false);
    if (!nonJson200.ok) {
      expect(nonJson200.error).toContain("200");
      expect(nonJson200.error).toContain("plain text ok");
    }
  });

  it("rejects value-taking flags when value is missing or starts with a dash", () => {
    const cases: Array<{ args: string[]; flag: string }> = [
      {
        args: [
          "sync",
          "--hub",
          "https://hub.example.ts.net",
          "--target",
          "--dry-run",
        ],
        flag: "--target",
      },
      {
        args: ["sync", "--hub", "--node", "front-pc"],
        flag: "--hub",
      },
      {
        args: [
          "sync",
          "--hub",
          "https://hub.example.ts.net",
          "--node",
          "--force",
        ],
        flag: "--node",
      },
      {
        args: [
          "register",
          "--hub",
          "https://hub.example.ts.net",
          "--name",
          "--deck",
          "core",
        ],
        flag: "--name",
      },
      {
        args: [
          "register",
          "--hub",
          "https://hub.example.ts.net",
          "--name",
          "PC",
          "--deck",
          "--kind",
        ],
        flag: "--deck",
      },
      {
        args: [
          "register",
          "--hub",
          "https://hub.example.ts.net",
          "--name",
          "PC",
          "--deck",
          "core",
          "--kind",
          "--dry-run",
        ],
        flag: "--kind",
      },
      {
        args: [
          "sync",
          "--hub",
          "https://hub.example.ts.net",
          "--node",
          "front-pc",
          "--token",
          "--force",
        ],
        flag: "--token",
      },
      {
        args: ["sync", "--hub", "https://hub.example.ts.net", "--token"],
        flag: "--token",
      },
    ];

    for (const testCase of cases) {
      const parsed = parseConnectArgs(testCase.args, "/tmp/skills", {});
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) {
        expect(parsed.error).toContain(`Missing value for ${testCase.flag}`);
      }
    }
  });

  it("parses connect watch arguments and validates --interval bounds", () => {
    const defaultParsed = parseConnectArgs(
      ["watch", "--hub", "https://hub.example.ts.net", "--node", "front-pc"],
      "/tmp/skills",
      {}
    );
    expect(defaultParsed.ok).toBe(true);
    if (defaultParsed.ok) {
      expect(defaultParsed.value.action).toBe("watch");
      expect(defaultParsed.value.intervalSeconds).toBe(300);
    }

    const disabledInterval = parseConnectArgs(
      [
        "watch",
        "--hub",
        "https://hub.example.ts.net",
        "--node",
        "front-pc",
        "--interval",
        "0",
      ],
      "/tmp/skills",
      {}
    );
    expect(disabledInterval.ok).toBe(true);
    if (disabledInterval.ok) {
      expect(disabledInterval.value.intervalSeconds).toBe(0);
    }

    for (const badInterval of ["abc", "4", "86401", "-10"]) {
      const parsed = parseConnectArgs(
        [
          "watch",
          "--hub",
          "https://hub.example.ts.net",
          "--node",
          "front-pc",
          "--interval",
          badInterval,
        ],
        "/tmp/skills",
        {}
      );
      expect(parsed.ok).toBe(false);
    }
  });

  it("requires --node for connect watch and formats watch events", async () => {
    const parsed = parseConnectArgs(
      ["watch", "--hub", "https://hub.example.ts.net"],
      "/tmp/skills",
      {}
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const missingNode = await runConnectWatch(parsed.value);
    expect(missingNode.ok).toBe(false);
    if (!missingNode.ok) {
      expect(missingNode.error).toContain("--node");
    }

    expect(
      formatWatchEventText({
        type: "connected",
        nodeId: "front-pc",
        attempt: 1,
        timestamp: "2026-01-01T00:00:00Z",
      })
    ).toContain("connected node=front-pc");

    expect(
      formatWatchEventText({
        type: "sync-error",
        nodeId: "front-pc",
        trigger: "sse",
        error: "boom",
        timestamp: "2026-01-01T00:00:00Z",
      })
    ).toContain("sync-error (sse)");
  });
});
