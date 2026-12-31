import { describe, expect, it } from "bun:test";
import { parseConnectArgs, runConnectRegister } from "./connectCli";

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
});
