import { expect, test } from "bun:test";
import { Hono } from "hono";
import { localRequestGuard, requestOriginError } from "./requestGuard";

function guarded(): { app: Hono; calls: () => number } {
  let count = 0;
  const app = new Hono();
  app.use("/api/*", localRequestGuard);
  app.post("/api/external/install", (c) => {
    count++;
    return c.json({ ok: true });
  });
  app.get("/api/global", (c) => c.json({ ok: true }));
  return { app, calls: () => count };
}

function install(
  app: Hono,
  headers: Record<string, string>,
  host = "localhost"
) {
  return app.request(`http://${host}:8765/api/external/install`, {
    method: "POST",
    headers,
    body: JSON.stringify({ source: "attacker/repo" }),
  });
}

test("cross-site POST is rejected before reaching the route", async () => {
  const { app, calls } = guarded();
  const response = await install(app, {
    "content-type": "application/json",
    "sec-fetch-site": "cross-site",
  });
  expect(response.status).toBe(403);
  expect(calls()).toBe(0);
});

test("text/plain POST is rejected as a non-JSON simple request", async () => {
  const { app, calls } = guarded();
  const response = await install(app, {
    "content-type": "text/plain;charset=UTF-8",
    "sec-fetch-site": "same-origin",
  });
  expect(response.status).toBe(415);
  expect(calls()).toBe(0);
});

test("POST from a foreign Origin is rejected", async () => {
  const { app } = guarded();
  const response = await install(app, {
    "content-type": "application/json",
    origin: "https://evil.example",
  });
  expect(response.status).toBe(403);
});

test("POST to a non-local Host is rejected (DNS rebinding)", async () => {
  const { app } = guarded();
  const response = await install(
    app,
    { "content-type": "application/json" },
    "evil.example"
  );
  expect(response.status).toBe(403);
});

test("same-origin JSON POST and plain GET pass through", async () => {
  const { app, calls } = guarded();
  const post = await install(app, {
    "content-type": "application/json",
    "sec-fetch-site": "same-origin",
    origin: "http://localhost:8765",
  });
  expect(post.status).toBe(200);
  expect(calls()).toBe(1);
  const get = await app.request("http://skill-loom.localhost/api/global");
  expect(get.status).toBe(200);
});

test("Portless HTTPS POST must match the configured origin and upstream authority", async () => {
  const previous = process.env.PORTLESS_URL;
  const origin = "https://skill-loom.localhost:8765";
  process.env.PORTLESS_URL = origin;
  try {
    const { app, calls } = guarded();
    const headers = {
      "content-type": "application/json",
      "sec-fetch-site": "same-origin",
      "x-forwarded-proto": "https",
      "x-forwarded-host": "skill-loom.localhost:8765",
      origin,
    };
    expect((await install(app, headers, "skill-loom.localhost")).status).toBe(
      200
    );
    expect((await install(app, headers)).status).toBe(403);
    for (const foreignOrigin of [
      "https://evil.example",
      "https://skill-loom.localhost:8766",
    ]) {
      const post = await install(
        app,
        { ...headers, origin: foreignOrigin },
        "skill-loom.localhost"
      );
      expect(post.status).toBe(403);
    }
    delete process.env.PORTLESS_URL;
    expect((await install(app, headers, "skill-loom.localhost")).status).toBe(
      403
    );
    expect(calls()).toBe(1);
  } finally {
    if (previous === undefined) delete process.env.PORTLESS_URL;
    else process.env.PORTLESS_URL = previous;
  }
});

test("WebSocket upgrade origin check rejects foreign pages", () => {
  const upgrade = (origin: string) =>
    new Request("http://localhost:8765/", {
      headers: { upgrade: "websocket", origin },
    });
  expect(requestOriginError(upgrade("https://evil.example"))).toBeDefined();
  expect(requestOriginError(upgrade("https://localhost:8765"))).toBeDefined();
  expect(requestOriginError(upgrade("http://localhost:8765"))).toBeUndefined();
});

test("POST with encoded line terminator still runs localRequestGuard", async () => {
  const { app, calls } = guarded();
  const response = await app.request(
    "http://localhost:8765/api/external/install%0a",
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "sec-fetch-site": "cross-site",
      },
      body: JSON.stringify({ source: "attacker/repo" }),
    }
  );
  expect(response.status).toBe(403);
  expect(calls()).toBe(0);
});

test("explicit MY_SKILLS_HUB_TAILSCALE_HOSTS allows only exact .ts.net hosts", async () => {
  const previous = process.env.MY_SKILLS_HUB_TAILSCALE_HOSTS;
  process.env.MY_SKILLS_HUB_TAILSCALE_HOSTS =
    "skill-loom.tail1234.ts.net,ignored.example.com";
  try {
    const { app, calls } = guarded();
    const ok = await install(
      app,
      {
        "content-type": "application/json",
        "sec-fetch-site": "same-origin",
        origin: "https://skill-loom.tail1234.ts.net",
      },
      "skill-loom.tail1234.ts.net"
    );
    expect(ok.status).toBe(200);

    const wrongHost = await install(
      app,
      { "content-type": "application/json" },
      "other.tail1234.ts.net"
    );
    expect(wrongHost.status).toBe(403);

    const nonTsHost = await install(
      app,
      { "content-type": "application/json" },
      "ignored.example.com"
    );
    expect(nonTsHost.status).toBe(403);

    const wrongOrigin = await install(
      app,
      {
        "content-type": "application/json",
        origin: "https://evil.example",
      },
      "skill-loom.tail1234.ts.net"
    );
    expect(wrongOrigin.status).toBe(403);

    const wrongPortOrigin = await install(
      app,
      {
        "content-type": "application/json",
        "sec-fetch-site": "same-origin",
        origin: "https://skill-loom.tail1234.ts.net:9999",
      },
      "skill-loom.tail1234.ts.net"
    );
    expect(wrongPortOrigin.status).toBe(403);

    const explicit443Origin = await install(
      app,
      {
        "content-type": "application/json",
        "sec-fetch-site": "same-origin",
        origin: "https://skill-loom.tail1234.ts.net:443",
      },
      "skill-loom.tail1234.ts.net"
    );
    expect(explicit443Origin.status).toBe(200);

    expect(calls()).toBe(2);
  } finally {
    if (previous === undefined)
      delete process.env.MY_SKILLS_HUB_TAILSCALE_HOSTS;
    else process.env.MY_SKILLS_HUB_TAILSCALE_HOSTS = previous;
  }
});
