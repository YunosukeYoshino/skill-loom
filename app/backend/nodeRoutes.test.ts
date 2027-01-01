import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  NodeDesiredResponse,
  NodeRecord,
  RemoteOverviewResponse,
} from "../shared/remote-types";
import { publishNodeEvent } from "./domain/nodes";
import { createNodeRoutes } from "./nodeRoutes";

describe("nodeRoutes", () => {
  let root: string;
  let nodesRoot: string;
  let prevCatalogDir: string | undefined;
  let prevExplicit: string | undefined;
  let prevNodesDir: string | undefined;
  let prevToken: string | undefined;
  let prevTsUser: string | undefined;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "skill-loom-node-routes-catalog-"));
    nodesRoot = mkdtempSync(join(tmpdir(), "skill-loom-node-routes-state-"));

    prevCatalogDir = process.env.MY_SKILLS_CATALOG_DIR;
    prevExplicit = process.env.MY_SKILLS_CATALOG_EXPLICIT;
    prevNodesDir = process.env.MY_SKILLS_NODES_DIR;
    prevToken = process.env.MY_SKILLS_HUB_TOKEN;
    prevTsUser = process.env.MY_SKILLS_HUB_TAILSCALE_USER;

    process.env.MY_SKILLS_CATALOG_DIR = root;
    process.env.MY_SKILLS_CATALOG_EXPLICIT = "1";
    process.env.MY_SKILLS_NODES_DIR = nodesRoot;
    delete process.env.MY_SKILLS_HUB_TOKEN;
    delete process.env.MY_SKILLS_HUB_TAILSCALE_USER;

    mkdirSync(join(root, "skills/core/alpha/references"), { recursive: true });
    mkdirSync(join(root, "skills/core/beta"), { recursive: true });
    mkdirSync(join(root, "project-decks"), { recursive: true });
    mkdirSync(join(root, "shared-decks"), { recursive: true });

    writeFileSync(
      join(root, "skills/core/alpha/SKILL.md"),
      "---\nname: alpha\ndescription: Alpha skill\n---\n\n# Alpha\n"
    );
    writeFileSync(
      join(root, "skills/core/alpha/references/guide.md"),
      "# Alpha Guide\nHello world\n"
    );
    writeFileSync(
      join(root, "skills/core/beta/SKILL.md"),
      "---\nname: beta\ndescription: Beta skill\n---\n\n# Beta\n"
    );

    writeFileSync(
      join(root, "skills.lock.json"),
      JSON.stringify(
        {
          version: 1,
          custom: {
            repo: "example/catalog",
            skills: {
              alpha: { repoPath: "skills/core/alpha", category: "core" },
              beta: { repoPath: "skills/core/beta", category: "core" },
            },
          },
          external: {},
          vendor: {},
        },
        null,
        2
      )
    );

    writeFileSync(
      join(root, "project-decks/workstation.json"),
      JSON.stringify({
        name: "workstation",
        description: "Workstation deck",
        skills: ["alpha"],
      })
    );
    writeFileSync(
      join(root, "project-decks/server-bot.json"),
      JSON.stringify({
        name: "server-bot",
        description: "Server bot deck",
        skills: ["beta"],
      })
    );
  });

  afterEach(() => {
    if (prevCatalogDir === undefined) delete process.env.MY_SKILLS_CATALOG_DIR;
    else process.env.MY_SKILLS_CATALOG_DIR = prevCatalogDir;
    if (prevExplicit === undefined)
      delete process.env.MY_SKILLS_CATALOG_EXPLICIT;
    else process.env.MY_SKILLS_CATALOG_EXPLICIT = prevExplicit;
    if (prevNodesDir === undefined) delete process.env.MY_SKILLS_NODES_DIR;
    else process.env.MY_SKILLS_NODES_DIR = prevNodesDir;
    if (prevToken === undefined) delete process.env.MY_SKILLS_HUB_TOKEN;
    else process.env.MY_SKILLS_HUB_TOKEN = prevToken;
    if (prevTsUser === undefined)
      delete process.env.MY_SKILLS_HUB_TAILSCALE_USER;
    else process.env.MY_SKILLS_HUB_TAILSCALE_USER = prevTsUser;

    rmSync(root, { recursive: true, force: true });
    rmSync(nodesRoot, { recursive: true, force: true });
  });

  it("handles full node lifecycle, ETag 304, report, and blob download", async () => {
    const app = createNodeRoutes();

    const regRes = await app.request("/nodes/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "mac-mini",
        name: "Mac Mini",
        kind: "local-machine",
        deck: "workstation",
        agentTargets: ["claude-code"],
      }),
    });
    expect(regRes.status).toBe(201);
    const created = (await regRes.json()) as NodeRecord;
    expect(created.id).toBe("mac-mini");

    const listRes = await app.request("/nodes");
    expect(listRes.status).toBe(200);
    const listed = (await listRes.json()) as { nodes: NodeRecord[] };
    expect(listed.nodes.map((n) => n.id)).toEqual(["mac-mini"]);

    const getRes = await app.request("/nodes/mac-mini");
    expect(getRes.status).toBe(200);
    expect(((await getRes.json()) as NodeRecord).deck).toBe("workstation");

    const desiredRes = await app.request("/nodes/mac-mini/desired");
    expect(desiredRes.status).toBe(200);
    const etag = desiredRes.headers.get("ETag");
    const desired = (await desiredRes.json()) as NodeDesiredResponse;
    expect(etag).toBe(`"${desired.revision}"`);
    expect(desired.manifest.skills.map((s) => s.name)).toEqual(["alpha"]);

    const notModifiedRes = await app.request("/nodes/mac-mini/desired", {
      headers: { "If-None-Match": etag! },
    });
    expect(notModifiedRes.status).toBe(304);
    expect(notModifiedRes.headers.get("ETag")).toBe(etag);

    const weakNotModifiedRes = await app.request("/nodes/mac-mini/desired", {
      headers: { "If-None-Match": `W/${etag!}` },
    });
    expect(weakNotModifiedRes.status).toBe(304);

    const guideFile = desired.manifest.skills[0]!.files.find(
      (f) => f.path === "references/guide.md"
    )!;
    const blobRes = await app.request(`/blobs/${guideFile.sha256}`);
    expect(blobRes.status).toBe(200);
    expect(blobRes.headers.get("Content-Type")).toBe("text/markdown");
    expect(blobRes.headers.get("ETag")).toBe(`"${guideFile.sha256}"`);
    expect(blobRes.headers.get("Cache-Control")).toBe("private, no-store");
    expect(blobRes.headers.get("Content-Disposition")).toBe("attachment");
    expect(blobRes.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(blobRes.headers.get("Content-Security-Policy")).toBe("sandbox");
    expect(await blobRes.text()).toContain("Hello world");

    const badBlobRes = await app.request("/blobs/not-a-sha256");
    expect(badBlobRes.status).toBe(400);
    const missingBlobRes = await app.request(`/blobs/${"0".repeat(64)}`);
    expect(missingBlobRes.status).toBe(404);

    const deckRes = await app.request("/nodes/mac-mini/deck", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deck: "server-bot" }),
    });
    expect(deckRes.status).toBe(200);
    expect(((await deckRes.json()) as NodeRecord).deck).toBe("server-bot");

    const reportRes = await app.request("/nodes/mac-mini/report", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        observedRevision: desired.revision,
        driftSkills: [],
        appliedSkills: ["beta"],
      }),
    });
    expect(reportRes.status).toBe(200);
    const reported = (await reportRes.json()) as NodeRecord;
    expect(reported.appliedSkills).toEqual(["beta"]);
    expect(reported.lastSeenAt).toBeDefined();

    const badIdRes = await app.request("/nodes/INVALID_ID");
    expect(badIdRes.status).toBe(400);
    const unknownDeckRes = await app.request("/nodes/mac-mini/deck", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deck: "nonexistent-deck" }),
    });
    expect(unknownDeckRes.status).toBe(404);

    const delRes = await app.request("/nodes/mac-mini", { method: "DELETE" });
    expect(delRes.status).toBe(200);
    expect(await delRes.json()).toEqual({ removed: "mac-mini" });

    const afterDelRes = await app.request("/nodes/mac-mini");
    expect(afterDelRes.status).toBe(404);
  });

  it("streams SSE events for the target node and unsubscribes on abort", async () => {
    const app = createNodeRoutes();
    await app.request("/nodes/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "sse-node",
        name: "SSE Node",
        kind: "local-machine",
        deck: "workstation",
      }),
    });

    const controller = new AbortController();
    const res = await app.request("/nodes/sse-node/events", {
      signal: controller.signal,
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/event-stream");

    const reader = res.body!.getReader();
    const decoder = new TextDecoder();

    const first = await reader.read();
    expect(first.done).toBe(false);
    const firstChunk = decoder.decode(first.value);
    expect(firstChunk).toContain("event: heartbeat");
    expect(firstChunk).toContain('"nodeId":"sse-node"');

    publishNodeEvent({
      type: "deck-updated",
      nodeId: "other-node",
      deck: "server-bot",
      timestamp: new Date().toISOString(),
    });
    publishNodeEvent({
      type: "deck-updated",
      nodeId: "sse-node",
      deck: "server-bot",
      revision: "rev-2",
      timestamp: new Date().toISOString(),
    });

    const second = await reader.read();
    expect(second.done).toBe(false);
    const secondChunk = decoder.decode(second.value);
    expect(secondChunk).toContain("event: deck-updated");
    expect(secondChunk).toContain('"nodeId":"sse-node"');
    expect(secondChunk).not.toContain("other-node");

    controller.abort();
    const doneResult = await reader.read();
    expect(doneResult.done).toBe(true);
  });

  it("enforces Bearer token and Tailscale-User-Login authentication", async () => {
    const app = createNodeRoutes({
      hubToken: "super-secret-token",
      allowedTailscaleUser: "alice@example.com",
    });

    const noTsRes = await app.request("/nodes", {
      headers: { Authorization: "Bearer super-secret-token" },
    });
    expect(noTsRes.status).toBe(403);

    const wrongTsRes = await app.request("/nodes", {
      headers: {
        "Tailscale-User-Login": "bob@example.com",
        Authorization: "Bearer super-secret-token",
      },
    });
    expect(wrongTsRes.status).toBe(403);

    const noTokenRes = await app.request("/nodes", {
      headers: { "Tailscale-User-Login": "alice@example.com" },
    });
    expect(noTokenRes.status).toBe(401);

    const badTokenRes = await app.request("/nodes", {
      headers: {
        "Tailscale-User-Login": "alice@example.com",
        Authorization: "Bearer wrong-token",
      },
    });
    expect(badTokenRes.status).toBe(401);

    const okRes = await app.request("/nodes", {
      headers: {
        "Tailscale-User-Login": "alice@example.com",
        Authorization: "Bearer super-secret-token",
      },
    });
    expect(okRes.status).toBe(200);

    process.env.MY_SKILLS_HUB_TOKEN = "env-secret";
    process.env.MY_SKILLS_HUB_TAILSCALE_USER = "env-user@example.com";
    const envApp = createNodeRoutes();

    const envFail = await envApp.request("/nodes", {
      headers: { "Tailscale-User-Login": "env-user@example.com" },
    });
    expect(envFail.status).toBe(401);

    const envOk = await envApp.request("/nodes", {
      headers: {
        "Tailscale-User-Login": "env-user@example.com",
        Authorization: "Bearer env-secret",
      },
    });
    expect(envOk.status).toBe(200);
  });

  it("neutralizes active HTML and SVG blobs with sandbox and attachment headers", async () => {
    writeFileSync(
      join(root, "skills/core/alpha/references/page.html"),
      "<script>alert(1)</script>"
    );
    writeFileSync(
      join(root, "skills/core/alpha/references/icon.svg"),
      "<svg onload='alert(1)'></svg>"
    );
    const app = createNodeRoutes();
    await app.request("/nodes/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "xss-check",
        name: "XSS Check",
        kind: "local-machine",
        deck: "workstation",
      }),
    });
    const desiredRes = await app.request("/nodes/xss-check/desired");
    const desired = (await desiredRes.json()) as NodeDesiredResponse;

    for (const fileName of ["references/page.html", "references/icon.svg"]) {
      const file = desired.manifest.skills[0]!.files.find(
        (f) => f.path === fileName
      )!;
      const res = await app.request(`/blobs/${file.sha256}`);
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toBe("application/octet-stream");
      expect(res.headers.get("Content-Disposition")).toBe("attachment");
      expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(res.headers.get("Content-Security-Policy")).toBe("sandbox");
      expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    }
  });

  it("serves GET /remote-overview behind authGuard without leaking secrets", async () => {
    const prevMcpDecks = process.env.MY_SKILLS_MCP_DECKS;
    const prevMcpToken = process.env.MY_SKILLS_MCP_BEARER_TOKEN;
    const prevMcpUrl = process.env.MY_SKILLS_MCP_PUBLIC_URL;
    process.env.MY_SKILLS_MCP_DECKS = "workstation";
    process.env.MY_SKILLS_MCP_BEARER_TOKEN = "mcp-top-secret-value";
    process.env.MY_SKILLS_MCP_PUBLIC_URL = "https://mcp.example.com/mcp";

    try {
      const app = createNodeRoutes({
        hubToken: "hub-top-secret-value",
        allowedTailscaleUser: "alice@example.com",
      });

      const unauth = await app.request("/remote-overview");
      expect(unauth.status).toBe(403);

      const okRes = await app.request("/remote-overview", {
        headers: {
          "Tailscale-User-Login": "alice@example.com",
          Authorization: "Bearer hub-top-secret-value",
        },
      });
      expect(okRes.status).toBe(200);
      const raw = await okRes.text();
      expect(raw).not.toContain("hub-top-secret-value");
      expect(raw).not.toContain("mcp-top-secret-value");

      const body = JSON.parse(raw) as RemoteOverviewResponse;
      expect(body.hubAuthMode).toBe("tailscale-and-bearer");
      expect(body.decks.map((d) => d.name)).toEqual([
        "server-bot",
        "workstation",
      ]);
      expect(body.decks.find((d) => d.name === "workstation")?.skills).toEqual([
        "alpha",
      ]);
      expect(
        body.decks.find((d) => d.name === "workstation")?.revision
      ).toBeTruthy();
      expect(body.coreSkills).toEqual([]);
      expect(body.mcp.allowedDecks).toEqual(["workstation"]);
      expect(body.mcp.authMode).toBe("static-bearer");
      expect(body.mcp.publicResourceUrl).toBe("https://mcp.example.com/mcp");

      const localTrustApp = createNodeRoutes({
        hubToken: "hub-top-secret-value",
        allowedTailscaleUser: "alice@example.com",
        trustLocalhost: true,
      });
      const localNodesRes = await localTrustApp.request(
        "http://localhost:8765/nodes"
      );
      expect(localNodesRes.status).toBe(200);
      const localOverviewRes = await localTrustApp.request(
        "http://127.0.0.1:8765/remote-overview"
      );
      expect(localOverviewRes.status).toBe(200);

      const forwardedLocalRes = await localTrustApp.request(
        "http://localhost:8765/remote-overview",
        { headers: { "X-Forwarded-For": "203.0.113.10" } }
      );
      expect(forwardedLocalRes.status).toBe(403);

      const tailnetUnauthRes = await localTrustApp.request(
        "https://hub.tailnet.ts.net/remote-overview"
      );
      expect(tailnetUnauthRes.status).toBe(403);
      const tailnetAuthedRes = await localTrustApp.request(
        "https://hub.tailnet.ts.net/remote-overview",
        {
          headers: {
            "Tailscale-User-Login": "alice@example.com",
            Authorization: "Bearer hub-top-secret-value",
          },
        }
      );
      expect(tailnetAuthedRes.status).toBe(200);

      const tsOnlyApp = createNodeRoutes({
        allowedTailscaleUser: "alice@example.com",
      });
      const tsOnlyRes = await tsOnlyApp.request("/remote-overview", {
        headers: { "Tailscale-User-Login": "alice@example.com" },
      });
      expect(tsOnlyRes.status).toBe(200);
      expect(
        ((await tsOnlyRes.json()) as RemoteOverviewResponse).hubAuthMode
      ).toBe("tailscale-id");

      const bearerOnlyApp = createNodeRoutes({ hubToken: "only-bearer" });
      const bearerOnlyRes = await bearerOnlyApp.request("/remote-overview", {
        headers: { Authorization: "Bearer only-bearer" },
      });
      expect(bearerOnlyRes.status).toBe(200);
      expect(
        ((await bearerOnlyRes.json()) as RemoteOverviewResponse).hubAuthMode
      ).toBe("bearer");

      const localOnlyApp = createNodeRoutes();
      const localOnlyRes = await localOnlyApp.request("/remote-overview");
      expect(localOnlyRes.status).toBe(200);
      expect(
        ((await localOnlyRes.json()) as RemoteOverviewResponse).hubAuthMode
      ).toBe("local-only");
    } finally {
      if (prevMcpDecks === undefined) delete process.env.MY_SKILLS_MCP_DECKS;
      else process.env.MY_SKILLS_MCP_DECKS = prevMcpDecks;
      if (prevMcpToken === undefined)
        delete process.env.MY_SKILLS_MCP_BEARER_TOKEN;
      else process.env.MY_SKILLS_MCP_BEARER_TOKEN = prevMcpToken;
      if (prevMcpUrl === undefined) delete process.env.MY_SKILLS_MCP_PUBLIC_URL;
      else process.env.MY_SKILLS_MCP_PUBLIC_URL = prevMcpUrl;
    }
  });
});
