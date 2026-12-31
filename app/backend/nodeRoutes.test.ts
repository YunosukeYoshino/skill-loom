import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NodeDesiredResponse, NodeRecord } from "../shared/remote-types";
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

    // Register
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

    // List
    const listRes = await app.request("/nodes");
    expect(listRes.status).toBe(200);
    const listed = (await listRes.json()) as { nodes: NodeRecord[] };
    expect(listed.nodes.map((n) => n.id)).toEqual(["mac-mini"]);

    // Get
    const getRes = await app.request("/nodes/mac-mini");
    expect(getRes.status).toBe(200);
    expect(((await getRes.json()) as NodeRecord).deck).toBe("workstation");

    // Desired + ETag + 304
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

    // Blob fetch + cache headers
    const guideFile = desired.manifest.skills[0]!.files.find(
      (f) => f.path === "references/guide.md"
    )!;
    const blobRes = await app.request(`/blobs/${guideFile.sha256}`);
    expect(blobRes.status).toBe(200);
    expect(blobRes.headers.get("Content-Type")).toBe("text/markdown");
    expect(blobRes.headers.get("ETag")).toBe(`"${guideFile.sha256}"`);
    expect(blobRes.headers.get("Cache-Control")).toBe(
      "private, max-age=31536000, immutable"
    );
    expect(await blobRes.text()).toContain("Hello world");

    // Invalid blob hash -> 400, missing blob -> 404
    const badBlobRes = await app.request("/blobs/not-a-sha256");
    expect(badBlobRes.status).toBe(400);
    const missingBlobRes = await app.request(`/blobs/${"0".repeat(64)}`);
    expect(missingBlobRes.status).toBe(404);

    // Reassign deck
    const deckRes = await app.request("/nodes/mac-mini/deck", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deck: "server-bot" }),
    });
    expect(deckRes.status).toBe(200);
    expect(((await deckRes.json()) as NodeRecord).deck).toBe("server-bot");

    // Report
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

    // Error status mappings
    const badIdRes = await app.request("/nodes/INVALID_ID");
    expect(badIdRes.status).toBe(400);
    const unknownDeckRes = await app.request("/nodes/mac-mini/deck", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deck: "nonexistent-deck" }),
    });
    expect(unknownDeckRes.status).toBe(404);

    // Delete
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

    // 1. Initial heartbeat event
    const first = await reader.read();
    expect(first.done).toBe(false);
    const firstChunk = decoder.decode(first.value);
    expect(firstChunk).toContain("event: heartbeat");
    expect(firstChunk).toContain('"nodeId":"sse-node"');

    // 2. Event for another node should be ignored; event for this node should arrive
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

    // 3. Abort closes stream cleanly
    controller.abort();
    const doneResult = await reader.read();
    expect(doneResult.done).toBe(true);
  });

  it("enforces Bearer token and Tailscale-User-Login authentication", async () => {
    const app = createNodeRoutes({
      hubToken: "super-secret-token",
      allowedTailscaleUser: "alice@example.com",
    });

    // Missing Tailscale header -> 403
    const noTsRes = await app.request("/nodes", {
      headers: { Authorization: "Bearer super-secret-token" },
    });
    expect(noTsRes.status).toBe(403);

    // Wrong Tailscale user -> 403
    const wrongTsRes = await app.request("/nodes", {
      headers: {
        "Tailscale-User-Login": "bob@example.com",
        Authorization: "Bearer super-secret-token",
      },
    });
    expect(wrongTsRes.status).toBe(403);

    // Valid Tailscale user, missing Bearer token -> 401
    const noTokenRes = await app.request("/nodes", {
      headers: { "Tailscale-User-Login": "alice@example.com" },
    });
    expect(noTokenRes.status).toBe(401);

    // Valid Tailscale user, wrong Bearer token -> 401
    const badTokenRes = await app.request("/nodes", {
      headers: {
        "Tailscale-User-Login": "alice@example.com",
        Authorization: "Bearer wrong-token",
      },
    });
    expect(badTokenRes.status).toBe(401);

    // Both valid -> 200
    const okRes = await app.request("/nodes", {
      headers: {
        "Tailscale-User-Login": "alice@example.com",
        Authorization: "Bearer super-secret-token",
      },
    });
    expect(okRes.status).toBe(200);

    // Env fallback works when options are omitted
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
});
