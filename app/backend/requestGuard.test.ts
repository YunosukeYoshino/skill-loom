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

test("explicit MY_SKILLS_HUB_TAILSCALE_HOSTS allows only exact .ts.net hosts with auth", async () => {
  const prevHosts = process.env.MY_SKILLS_HUB_TAILSCALE_HOSTS;
  const prevUser = process.env.MY_SKILLS_HUB_TAILSCALE_USER;
  const prevToken = process.env.MY_SKILLS_HUB_TOKEN;
  process.env.MY_SKILLS_HUB_TAILSCALE_HOSTS =
    "skill-loom.tail1234.ts.net,ignored.example.com";
  process.env.MY_SKILLS_HUB_TAILSCALE_USER = "alice@example.com";
  delete process.env.MY_SKILLS_HUB_TOKEN;
  try {
    const { app, calls } = guarded();
    const ok = await install(
      app,
      {
        "content-type": "application/json",
        "sec-fetch-site": "same-origin",
        origin: "https://skill-loom.tail1234.ts.net",
        "tailscale-user-login": "alice@example.com",
      },
      "skill-loom.tail1234.ts.net"
    );
    expect(ok.status).toBe(200);

    const wrongHost = await install(
      app,
      {
        "content-type": "application/json",
        "tailscale-user-login": "alice@example.com",
      },
      "other.tail1234.ts.net"
    );
    expect(wrongHost.status).toBe(403);

    const nonTsHost = await install(
      app,
      {
        "content-type": "application/json",
        "tailscale-user-login": "alice@example.com",
      },
      "ignored.example.com"
    );
    expect(nonTsHost.status).toBe(403);

    const wrongOrigin = await install(
      app,
      {
        "content-type": "application/json",
        origin: "https://evil.example",
        "tailscale-user-login": "alice@example.com",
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
        "tailscale-user-login": "alice@example.com",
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
        "tailscale-user-login": "alice@example.com",
      },
      "skill-loom.tail1234.ts.net"
    );
    expect(explicit443Origin.status).toBe(200);

    expect(calls()).toBe(2);
  } finally {
    if (prevHosts === undefined)
      delete process.env.MY_SKILLS_HUB_TAILSCALE_HOSTS;
    else process.env.MY_SKILLS_HUB_TAILSCALE_HOSTS = prevHosts;
    if (prevUser === undefined) delete process.env.MY_SKILLS_HUB_TAILSCALE_USER;
    else process.env.MY_SKILLS_HUB_TAILSCALE_USER = prevUser;
    if (prevToken === undefined) delete process.env.MY_SKILLS_HUB_TOKEN;
    else process.env.MY_SKILLS_HUB_TOKEN = prevToken;
  }
});

test("Tailnet host fails closed without auth env vars and enforces Tailscale user and Bearer token across all /api/*", async () => {
  const prevHosts = process.env.MY_SKILLS_HUB_TAILSCALE_HOSTS;
  const prevUser = process.env.MY_SKILLS_HUB_TAILSCALE_USER;
  const prevToken = process.env.MY_SKILLS_HUB_TOKEN;
  const host = "skill-loom.tail1234.ts.net";
  process.env.MY_SKILLS_HUB_TAILSCALE_HOSTS = host;
  delete process.env.MY_SKILLS_HUB_TAILSCALE_USER;
  delete process.env.MY_SKILLS_HUB_TOKEN;

  try {
    const { app } = guarded();
    const noAuthGet = await app.request(`http://${host}:8765/api/global`);
    expect(noAuthGet.status).toBe(403);
    const noAuthPost = await install(
      app,
      { "content-type": "application/json" },
      host
    );
    expect(noAuthPost.status).toBe(403);

    process.env.MY_SKILLS_HUB_TAILSCALE_USER = "alice@example.com";
    expect((await app.request(`http://${host}:8765/api/global`)).status).toBe(
      403
    );
    expect(
      (
        await app.request(`http://${host}:8765/api/global`, {
          headers: { "tailscale-user-login": "bob@example.com" },
        })
      ).status
    ).toBe(403);
    expect(
      (
        await app.request(`http://${host}:8765/api/global`, {
          headers: { "tailscale-user-login": "alice@example.com" },
        })
      ).status
    ).toBe(200);
    expect(
      (
        await install(
          app,
          {
            "content-type": "application/json",
            "tailscale-user-login": "alice@example.com",
          },
          host
        )
      ).status
    ).toBe(200);

    delete process.env.MY_SKILLS_HUB_TAILSCALE_USER;
    process.env.MY_SKILLS_HUB_TOKEN = "hub-secret-token";
    expect((await app.request(`http://${host}:8765/api/global`)).status).toBe(
      401
    );
    expect(
      (
        await install(
          app,
          {
            "content-type": "application/json",
            authorization: "Bearer wrong-token",
          },
          host
        )
      ).status
    ).toBe(401);
    expect(
      (
        await install(
          app,
          {
            "content-type": "application/json",
            authorization: "Bearer hub-secret-token",
          },
          host
        )
      ).status
    ).toBe(200);

    const localGet = await app.request("http://localhost:8765/api/global");
    expect(localGet.status).toBe(200);
  } finally {
    if (prevHosts === undefined)
      delete process.env.MY_SKILLS_HUB_TAILSCALE_HOSTS;
    else process.env.MY_SKILLS_HUB_TAILSCALE_HOSTS = prevHosts;
    if (prevUser === undefined) delete process.env.MY_SKILLS_HUB_TAILSCALE_USER;
    else process.env.MY_SKILLS_HUB_TAILSCALE_USER = prevUser;
    if (prevToken === undefined) delete process.env.MY_SKILLS_HUB_TOKEN;
    else process.env.MY_SKILLS_HUB_TOKEN = prevToken;
  }
});
