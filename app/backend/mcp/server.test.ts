import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { ValueError } from "../domain/errors";
import { formatStartupBanner, loadMcpRuntimeConfig } from "./entry";
import { createMcpApp } from "./server";

type JsonRpcResponse = {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: Record<string, unknown>;
  error?: { code: number; message: string; data?: unknown };
};

async function rpc(
  app: Hono,
  method: string,
  params: Record<string, unknown> = {},
  options: {
    id?: string | number;
    token?: string;
    origin?: string;
    url?: string;
    protocolVersion?: string;
  } = {}
): Promise<{ status: number; headers: Headers; body: JsonRpcResponse }> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (options.token !== undefined) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  if (options.origin !== undefined) {
    headers.Origin = options.origin;
  }
  if (options.protocolVersion !== undefined) {
    headers["MCP-Protocol-Version"] = options.protocolVersion;
  }
  const res = await app.request(options.url ?? "http://localhost:4041/mcp", {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: options.id ?? 1,
      method,
      params,
    }),
  });
  const body = (await res.json()) as JsonRpcResponse;
  return { status: res.status, headers: res.headers, body };
}

describe("Plane 2 Read-Only MCP + SEP-2640 + Bundle REST server", () => {
  let root: string;
  let prevCatalogDir: string | undefined;
  let prevExplicit: string | undefined;

  const STATIC_TOKEN = "secret-test-bearer-token-2026";
  const PUBLIC_URL = "https://skill-loom-mcp.example.ts.net";
  const AUTH_SERVERS = ["https://auth.example.com"];

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "skill-loom-mcp-test-"));
    prevCatalogDir = process.env.MY_SKILLS_CATALOG_DIR;
    prevExplicit = process.env.MY_SKILLS_CATALOG_EXPLICIT;
    process.env.MY_SKILLS_CATALOG_DIR = root;
    process.env.MY_SKILLS_CATALOG_EXPLICIT = "1";

    mkdirSync(join(root, "skills/core/alpha/references"), { recursive: true });
    mkdirSync(join(root, "skills/core/alpha/assets"), { recursive: true });
    mkdirSync(join(root, "skills/core/beta"), { recursive: true });
    mkdirSync(join(root, "skills/core/gamma"), { recursive: true });
    mkdirSync(join(root, "drafts/skills/core/secret-draft"), {
      recursive: true,
    });
    mkdirSync(join(root, "project-decks"), { recursive: true });
    mkdirSync(join(root, "shared-decks"), { recursive: true });

    writeFileSync(
      join(root, "skills/core/alpha/SKILL.md"),
      "---\nname: alpha\ndescription: Alpha remote helper skill\n---\n\n# Alpha\nRead references/guide.md for details.\n"
    );
    writeFileSync(
      join(root, "skills/core/alpha/references/guide.md"),
      "# Alpha Guide\nStep 1: Verify manifest.\n"
    );
    writeFileSync(
      join(root, "skills/core/alpha/assets/icon.bin"),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02, 0x03])
    );

    writeFileSync(
      join(root, "skills/core/beta/SKILL.md"),
      "---\nname: beta\ndescription: Beta private local skill\n---\n\n# Beta Secret\n"
    );

    writeFileSync(
      join(root, "skills/core/gamma/SKILL.md"),
      "---\nname: gamma\ndescription: Gamma search target skill\n---\n\n# Gamma\n"
    );

    writeFileSync(
      join(root, "drafts/skills/core/secret-draft/SKILL.md"),
      "---\nname: secret-draft\ndescription: Unpromoted draft skill\n---\n\n# Draft\n"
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
              gamma: { repoPath: "skills/core/gamma", category: "core" },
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
      join(root, "project-decks/remote-public.json"),
      JSON.stringify({
        name: "remote-public",
        description: "Safe skills for remote agents",
        skills: ["alpha", "gamma"],
      })
    );
    writeFileSync(
      join(root, "project-decks/private-only.json"),
      JSON.stringify({
        name: "private-only",
        description: "Local only skills",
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
    rmSync(root, { recursive: true, force: true });
  });

  it("serves RFC 9728 protected resource metadata and /health without authentication", async () => {
    const app = createMcpApp({
      allowedDecks: ["remote-public"],
      publicResourceUrl: `${PUBLIC_URL}/`,
      authorizationServers: AUTH_SERVERS,
      bearerToken: STATIC_TOKEN,
    });

    for (const path of [
      "/.well-known/oauth-protected-resource",
      "/.well-known/oauth-protected-resource/mcp",
    ]) {
      const res = await app.request(`http://localhost:4041${path}`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        resource: PUBLIC_URL,
        authorization_servers: AUTH_SERVERS,
        scopes_supported: ["skills:read"],
        bearer_methods_supported: ["header"],
      });
    }

    const health = await app.request("http://localhost:4041/health");
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ ok: true, mode: "read-only" });
  });

  it("returns 401 with RFC 9728 WWW-Authenticate when unauthenticated and fails closed without auth config or decks", async () => {
    const protectedApp = createMcpApp({
      allowedDecks: ["remote-public"],
      publicResourceUrl: PUBLIC_URL,
      bearerToken: STATIC_TOKEN,
    });

    const unauthMcp = await protectedApp.request("http://localhost:4041/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(unauthMcp.status).toBe(401);
    const wwwAuth = unauthMcp.headers.get("www-authenticate") ?? "";
    expect(wwwAuth).toContain('realm="skill-loom"');
    expect(wwwAuth).toContain(
      `resource_metadata="${PUBLIC_URL}/.well-known/oauth-protected-resource"`
    );
    expect(wwwAuth).toContain('scope="skills:read"');

    const unauthRest = await protectedApp.request(
      "http://localhost:4041/v1/decks"
    );
    expect(unauthRest.status).toBe(401);

    const noAuthApp = createMcpApp({
      allowedDecks: ["remote-public"],
      publicResourceUrl: PUBLIC_URL,
    });
    const failClosedAuth = await noAuthApp.request(
      "http://localhost:4041/v1/decks",
      { headers: { Authorization: "Bearer anything" } }
    );
    expect(failClosedAuth.status).toBe(401);

    const emptyDecksApp = createMcpApp({
      allowedDecks: [],
      includeCore: true,
      bearerToken: STATIC_TOKEN,
    });
    const decksRes = await emptyDecksApp.request(
      "http://localhost:4041/v1/decks",
      { headers: { Authorization: `Bearer ${STATIC_TOKEN}` } }
    );
    expect(decksRes.status).toBe(200);
    expect(await decksRes.json()).toEqual({ decks: [] });

    const skillsRes = await emptyDecksApp.request(
      "http://localhost:4041/v1/skills",
      { headers: { Authorization: `Bearer ${STATIC_TOKEN}` } }
    );
    expect(skillsRes.status).toBe(200);
    expect(await skillsRes.json()).toEqual({ skills: [] });

    const deniedManifest = await emptyDecksApp.request(
      "http://localhost:4041/v1/decks/remote-public/manifest",
      { headers: { Authorization: `Bearer ${STATIC_TOKEN}` } }
    );
    expect(deniedManifest.status).toBe(404);
  });

  it("authenticates via static bearer or verifyToken with audience and skills:read scope enforcement", async () => {
    const seenResources: string[] = [];
    const app = createMcpApp({
      allowedDecks: ["remote-public"],
      publicResourceUrl: PUBLIC_URL,
      bearerToken: STATIC_TOKEN,
      verifyToken: async (token, expectedResource) => {
        seenResources.push(expectedResource);
        if (token === "oauth-good") {
          return {
            valid: expectedResource === PUBLIC_URL,
            scopes: ["openid", "skills:read"],
            subject: "user-1",
          };
        }
        if (token === "oauth-wrong-scope") {
          return { valid: true, scopes: ["profile"] };
        }
        if (token === "oauth-missing-scopes") {
          return { valid: true };
        }
        if (token === "oauth-wrong-aud") {
          return {
            valid: expectedResource === "https://other.example.com",
            scopes: ["skills:read"],
          };
        }
        return { valid: false };
      },
    });

    const staticOk = await app.request("http://localhost:4041/v1/decks", {
      headers: { Authorization: `Bearer ${STATIC_TOKEN}` },
    });
    expect(staticOk.status).toBe(200);

    const staticBad = await app.request("http://localhost:4041/v1/decks", {
      headers: { Authorization: "Bearer wrong-token" },
    });
    expect(staticBad.status).toBe(401);

    const oauthOk = await app.request("http://localhost:4041/v1/decks", {
      headers: { Authorization: "Bearer oauth-good" },
    });
    expect(oauthOk.status).toBe(200);
    expect(seenResources).toContain(PUBLIC_URL);

    const wrongScope = await app.request("http://localhost:4041/v1/decks", {
      headers: { Authorization: "Bearer oauth-wrong-scope" },
    });
    expect(wrongScope.status).toBe(401);

    const missingScopes = await app.request("http://localhost:4041/v1/decks", {
      headers: { Authorization: "Bearer oauth-missing-scopes" },
    });
    expect(missingScopes.status).toBe(401);

    const wrongAud = await app.request("http://localhost:4041/v1/decks", {
      headers: { Authorization: "Bearer oauth-wrong-aud" },
    });
    expect(wrongAud.status).toBe(401);
  });

  it("rejects disallowed Origin headers with 403 for DNS rebinding defense", async () => {
    const defaultOriginApp = createMcpApp({
      allowedDecks: ["remote-public"],
      bearerToken: STATIC_TOKEN,
    });

    const badOrigin = await defaultOriginApp.request(
      "http://localhost:4041/v1/decks",
      {
        headers: {
          Authorization: `Bearer ${STATIC_TOKEN}`,
          Origin: "https://evil.attacker.example",
        },
      }
    );
    expect(badOrigin.status).toBe(403);

    const sameOrigin = await defaultOriginApp.request(
      "http://localhost:4041/v1/decks",
      {
        headers: {
          Authorization: `Bearer ${STATIC_TOKEN}`,
          Origin: "http://localhost:4041",
        },
      }
    );
    expect(sameOrigin.status).toBe(200);

    const allowlistOriginApp = createMcpApp({
      allowedDecks: ["remote-public"],
      bearerToken: STATIC_TOKEN,
      allowedOrigins: ["https://grok.x.ai"],
    });

    const allowedOriginRes = await allowlistOriginApp.request(
      "http://localhost:4041/v1/decks",
      {
        headers: {
          Authorization: `Bearer ${STATIC_TOKEN}`,
          Origin: "https://grok.x.ai",
        },
      }
    );
    expect(allowedOriginRes.status).toBe(200);

    const blockedOriginRes = await allowlistOriginApp.request(
      "http://localhost:4041/v1/decks",
      {
        headers: {
          Authorization: `Bearer ${STATIC_TOKEN}`,
          Origin: "http://localhost:4041",
        },
      }
    );
    expect(blockedOriginRes.status).toBe(403);
  });

  it("handles initialize, server/discover capabilities, and 202 notifications", async () => {
    const app = createMcpApp({
      allowedDecks: ["remote-public"],
      bearerToken: STATIC_TOKEN,
      serverName: "custom-skill-loom",
      serverVersion: "1.2.3",
    });

    const initLegacy = await rpc(
      app,
      "initialize",
      { protocolVersion: "2025-11-25" },
      { token: STATIC_TOKEN }
    );
    expect(initLegacy.status).toBe(200);
    expect(initLegacy.headers.get("mcp-protocol-version")).toBe("2025-11-25");
    expect(initLegacy.body.result).toEqual({
      protocolVersion: "2025-11-25",
      capabilities: {
        tools: {},
        resources: { subscribe: false },
        extensions: {
          "io.modelcontextprotocol/skills": { directoryRead: true },
        },
      },
      serverInfo: { name: "custom-skill-loom", version: "1.2.3" },
    });

    const init2026 = await rpc(
      app,
      "initialize",
      { protocolVersion: "2026-07-28" },
      { token: STATIC_TOKEN }
    );
    expect(init2026.body.result).toEqual({
      protocolVersion: "2026-07-28",
      capabilities: {
        tools: {},
        resources: { subscribe: false },
        extensions: {
          "io.modelcontextprotocol/skills": { directoryRead: true },
        },
      },
      serverInfo: { name: "custom-skill-loom", version: "1.2.3" },
      resultType: "complete",
      ttlMs: 300000,
      cacheScope: "private",
    });

    const discover = await rpc(
      app,
      "server/discover",
      {},
      { token: STATIC_TOKEN }
    );
    expect(discover.status).toBe(200);
    expect(discover.body.result).toMatchObject({
      protocolVersion: "2026-07-28",
      resultType: "complete",
      ttlMs: 300000,
      cacheScope: "private",
      capabilities: {
        tools: {},
        resources: { subscribe: false },
        extensions: {
          "io.modelcontextprotocol/skills": { directoryRead: true },
        },
      },
      serverInfo: { name: "custom-skill-loom", version: "1.2.3" },
    });

    const notif = await app.request("http://localhost:4041/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${STATIC_TOKEN}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        method: "notifications/initialized",
      }),
    });
    expect(notif.status).toBe(202);
  });

  it("rejects allowAnonymous when bearerToken or verifyToken is also configured", () => {
    expect(() =>
      createMcpApp({
        allowedDecks: ["remote-public"],
        allowAnonymous: true,
        bearerToken: STATIC_TOKEN,
      })
    ).toThrow(ValueError);

    expect(() =>
      createMcpApp({
        allowedDecks: ["remote-public"],
        allowAnonymous: true,
        verifyToken: async () => ({ valid: true }),
      })
    ).toThrow(ValueError);
  });

  it("lists 5 read-only tools in deterministic order with readOnlyHint and schemas", async () => {
    const app = createMcpApp({
      allowedDecks: ["remote-public"],
      bearerToken: STATIC_TOKEN,
    });

    const listRes = await rpc(app, "tools/list", {}, { token: STATIC_TOKEN });
    expect(listRes.status).toBe(200);
    const tools = listRes.body.result?.tools as Array<{
      name: string;
      annotations: Record<string, boolean>;
      inputSchema: Record<string, unknown>;
      outputSchema: Record<string, unknown>;
    }>;
    expect(tools.map((t) => t.name)).toEqual([
      "list_decks",
      "search_skills",
      "get_skill",
      "read_skill_file",
      "get_deck_manifest",
    ]);
    for (const tool of tools) {
      expect(tool.annotations).toEqual({
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      });
      expect(tool.inputSchema).toBeDefined();
      expect(tool.outputSchema).toBeDefined();
    }
  });

  it("executes list_decks and paginated search_skills returning layer-1 metadata only", async () => {
    const app = createMcpApp({
      allowedDecks: ["remote-public"],
      bearerToken: STATIC_TOKEN,
    });

    const decksCall = await rpc(
      app,
      "tools/call",
      { name: "list_decks", arguments: {} },
      { token: STATIC_TOKEN }
    );
    expect(decksCall.body.result?.isError).toBeUndefined();
    const decksStructured = decksCall.body.result?.structuredContent as {
      decks: Array<{ name: string }>;
    };
    expect(decksStructured.decks.map((d) => d.name)).toEqual(["remote-public"]);

    const searchPage1 = await rpc(
      app,
      "tools/call",
      { name: "search_skills", arguments: { limit: 1 } },
      { token: STATIC_TOKEN }
    );
    const page1 = searchPage1.body.result?.structuredContent as {
      skills: Array<Record<string, unknown>>;
      total: number;
      nextCursor?: string;
    };
    expect(page1.total).toBe(2);
    expect(page1.skills).toHaveLength(1);
    expect(page1.skills[0]?.name).toBe("alpha");
    expect(page1.skills[0]?.content).toBeUndefined();
    expect(page1.nextCursor).toBe("1");

    const searchPage2 = await rpc(
      app,
      "tools/call",
      { name: "search_skills", arguments: { limit: 1, cursor: "1" } },
      { token: STATIC_TOKEN }
    );
    const page2 = searchPage2.body.result?.structuredContent as {
      skills: Array<Record<string, unknown>>;
      nextCursor?: string;
    };
    expect(page2.skills.map((s) => s.name)).toEqual(["gamma"]);
    expect(page2.nextCursor).toBeUndefined();
  });

  it("executes get_skill, read_skill_file (text and binary), and get_deck_manifest", async () => {
    const app = createMcpApp({
      allowedDecks: ["remote-public"],
      bearerToken: STATIC_TOKEN,
    });

    const getSkill = await rpc(
      app,
      "tools/call",
      { name: "get_skill", arguments: { skill_name: "alpha" } },
      { token: STATIC_TOKEN }
    );
    const skillData = getSkill.body.result?.structuredContent as {
      name: string;
      content: string;
      files: Array<{ path: string; sha256: string; mimeType: string }>;
    };
    expect(skillData.name).toBe("alpha");
    expect(skillData.content).toContain("# Alpha");
    expect(skillData.files.map((f) => f.path)).toEqual([
      "SKILL.md",
      "assets/icon.bin",
      "references/guide.md",
    ]);

    const readText = await rpc(
      app,
      "tools/call",
      {
        name: "read_skill_file",
        arguments: {
          skill_name: "alpha",
          file_path: "references/guide.md",
        },
      },
      { token: STATIC_TOKEN }
    );
    const textData = readText.body.result?.structuredContent as {
      text?: string;
      sha256: string;
      mimeType: string;
    };
    expect(textData.text).toContain("Step 1: Verify manifest.");
    expect(textData.mimeType).toBe("text/markdown");
    expect(textData.sha256).toMatch(/^[0-9a-f]{64}$/);

    const readBin = await rpc(
      app,
      "tools/call",
      {
        name: "read_skill_file",
        arguments: {
          skill_name: "alpha",
          file_path: "assets/icon.bin",
        },
      },
      { token: STATIC_TOKEN }
    );
    const binData = readBin.body.result?.structuredContent as {
      base64?: string;
      binary: boolean;
    };
    expect(binData.binary).toBe(true);
    expect(Buffer.from(binData.base64!, "base64")).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02, 0x03])
    );

    const manifestCall = await rpc(
      app,
      "tools/call",
      { name: "get_deck_manifest", arguments: { deck: "remote-public" } },
      { token: STATIC_TOKEN }
    );
    const manifestData = manifestCall.body.result?.structuredContent as {
      deck: string;
      revision: string;
      skills: Array<{ name: string }>;
    };
    expect(manifestData.deck).toBe("remote-public");
    expect(manifestData.revision).toMatch(/^[0-9a-f]{64}$/);
    expect(manifestData.skills.map((s) => s.name)).toEqual(["alpha", "gamma"]);
  });

  it("rejects tool calls targeting disallowed decks, private skills, drafts, or traversal paths", async () => {
    const app = createMcpApp({
      allowedDecks: ["remote-public"],
      bearerToken: STATIC_TOKEN,
    });

    const deniedDeck = await rpc(
      app,
      "tools/call",
      { name: "get_deck_manifest", arguments: { deck: "private-only" } },
      { token: STATIC_TOKEN }
    );
    expect(deniedDeck.body.result?.isError).toBe(true);

    const deniedDraft = await rpc(
      app,
      "tools/call",
      { name: "get_skill", arguments: { skill_name: "secret-draft" } },
      { token: STATIC_TOKEN }
    );
    expect(deniedDraft.body.result?.isError).toBe(true);

    const deniedPrivate = await rpc(
      app,
      "tools/call",
      { name: "get_skill", arguments: { skill_name: "beta" } },
      { token: STATIC_TOKEN }
    );
    expect(deniedPrivate.body.result?.isError).toBe(true);

    const traversal = await rpc(
      app,
      "tools/call",
      {
        name: "read_skill_file",
        arguments: {
          skill_name: "alpha",
          file_path: "../beta/SKILL.md",
        },
      },
      { token: STATIC_TOKEN }
    );
    expect(traversal.body.result?.isError).toBe(true);
  });

  it("supports SEP-2640 skills/list and skills/get with static digests", async () => {
    const app = createMcpApp({
      allowedDecks: ["remote-public"],
      bearerToken: STATIC_TOKEN,
    });

    const listRes = await rpc(app, "skills/list", {}, { token: STATIC_TOKEN });
    expect(listRes.body.error).toBeUndefined();
    const listResult = listRes.body.result as {
      skills: Array<{
        uri: string;
        frontmatter: Record<string, unknown>;
        resources: Array<{ uri: string; digest: string; size: number }>;
      }>;
      ttlMs: number;
      cacheScope: string;
    };
    expect(listResult.ttlMs).toBe(300000);
    expect(listResult.cacheScope).toBe("private");
    expect(listResult.skills.map((s) => s.uri)).toEqual([
      "skill://remote-public/alpha/SKILL.md",
      "skill://remote-public/gamma/SKILL.md",
    ]);
    const alpha = listResult.skills[0]!;
    expect(Array.isArray(alpha.resources)).toBe(true);
    expect(alpha.frontmatter.name).toBe("alpha");
    expect(alpha.resources[0]!.digest).toMatch(/^sha256:[0-9a-f]{64}$/);

    const getRes = await rpc(
      app,
      "skills/get",
      { uri: "skill://remote-public/alpha/SKILL.md" },
      { token: STATIC_TOKEN }
    );
    expect(getRes.body.error).toBeUndefined();
    expect(getRes.body.result?.content).toContain("# Alpha");

    const getMissing = await rpc(
      app,
      "skills/get",
      { uri: "skill://private-only/beta/SKILL.md" },
      { token: STATIC_TOKEN }
    );
    expect(getMissing.body.error?.code).toBe(-32602);
  });

  it("supports resources/read for text and binary blobs and rejects traversal", async () => {
    const app = createMcpApp({
      allowedDecks: ["remote-public"],
      bearerToken: STATIC_TOKEN,
    });

    const readText = await rpc(
      app,
      "resources/read",
      { uri: "skill://remote-public/alpha/references/guide.md" },
      { token: STATIC_TOKEN }
    );
    const textContents = readText.body.result?.contents as Array<{
      uri: string;
      mimeType: string;
      text?: string;
    }>;
    expect(textContents[0]?.text).toContain("Step 1: Verify manifest.");
    expect(textContents[0]?.mimeType).toBe("text/markdown");

    const readBlob = await rpc(
      app,
      "resources/read",
      { uri: "skill://remote-public/alpha/assets/icon.bin" },
      { token: STATIC_TOKEN }
    );
    const blobContents = readBlob.body.result?.contents as Array<{
      blob?: string;
    }>;
    expect(Buffer.from(blobContents[0]!.blob!, "base64")).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02, 0x03])
    );

    const readTraversal = await rpc(
      app,
      "resources/read",
      { uri: "skill://remote-public/alpha/../beta/SKILL.md" },
      { token: STATIC_TOKEN }
    );
    expect(readTraversal.body.error?.code).toBe(-32602);
  });

  it("supports resources/directory/read and returns JSON-RPC errors for invalid targets and unknown methods", async () => {
    const app = createMcpApp({
      allowedDecks: ["remote-public"],
      bearerToken: STATIC_TOKEN,
    });

    const dirRoot = await rpc(
      app,
      "resources/directory/read",
      { uri: "skill://remote-public/alpha" },
      { token: STATIC_TOKEN }
    );
    expect(dirRoot.body.error).toBeUndefined();
    const rootEntries = dirRoot.body.result?.entries as Array<{
      name: string;
      type: string;
    }>;
    expect(rootEntries.map((e) => `${e.type}:${e.name}`)).toEqual([
      "file:SKILL.md",
      "directory:assets",
      "directory:references",
    ]);

    const dirSub = await rpc(
      app,
      "resources/directory/read",
      { uri: "skill://remote-public/alpha/references" },
      { token: STATIC_TOKEN }
    );
    const subEntries = dirSub.body.result?.entries as Array<{
      name: string;
      type: string;
    }>;
    expect(subEntries.map((e) => `${e.type}:${e.name}`)).toEqual([
      "file:guide.md",
    ]);

    const dirOnFile = await rpc(
      app,
      "resources/directory/read",
      { uri: "skill://remote-public/alpha/SKILL.md" },
      { token: STATIC_TOKEN }
    );
    expect(dirOnFile.body.error?.code).toBe(-32602);

    const dirMissing = await rpc(
      app,
      "resources/directory/read",
      { uri: "skill://remote-public/alpha/no-such-dir" },
      { token: STATIC_TOKEN }
    );
    expect(dirMissing.body.error?.code).toBe(-32602);

    const subscribe = await rpc(
      app,
      "resources/subscribe",
      { uri: "skill://remote-public/alpha/SKILL.md" },
      { token: STATIC_TOKEN }
    );
    expect(subscribe.body.error?.code).toBe(-32601);

    const unknown = await rpc(
      app,
      "tools/delete_everything",
      {},
      { token: STATIC_TOKEN }
    );
    expect(unknown.body.error?.code).toBe(-32601);
  });

  it("attaches resultType: complete consistently for MCP 2026-07-28 and omits it for legacy versions", async () => {
    const app = createMcpApp({
      allowedDecks: ["remote-public"],
      bearerToken: STATIC_TOKEN,
    });

    const calls: Array<[string, Record<string, unknown>]> = [
      ["tools/list", {}],
      ["tools/call", { name: "list_decks", arguments: {} }],
      ["skills/list", {}],
      ["skills/get", { uri: "skill://remote-public/alpha/SKILL.md" }],
      [
        "resources/read",
        { uri: "skill://remote-public/alpha/references/guide.md" },
      ],
      ["resources/directory/read", { uri: "skill://remote-public/alpha" }],
      ["resources/list", {}],
    ];

    for (const [method, params] of calls) {
      const res2026 = await rpc(app, method, params, {
        token: STATIC_TOKEN,
        protocolVersion: "2026-07-28",
      });
      expect(res2026.body.result?.resultType).toBe("complete");

      const resLegacy = await rpc(app, method, params, {
        token: STATIC_TOKEN,
        protocolVersion: "2025-11-25",
      });
      expect(resLegacy.body.result?.resultType).toBeUndefined();
    }
  });

  it("serves Read-Only REST endpoints with ETag 304, file reads, and immutable blobs", async () => {
    const app = createMcpApp({
      allowedDecks: ["remote-public"],
      bearerToken: STATIC_TOKEN,
    });
    const authHeaders = { Authorization: `Bearer ${STATIC_TOKEN}` };

    const decksRes = await app.request("http://localhost:4041/v1/decks", {
      headers: authHeaders,
    });
    expect(decksRes.status).toBe(200);
    const decksBody = (await decksRes.json()) as {
      decks: Array<{ name: string }>;
    };
    expect(decksBody.decks.map((d) => d.name)).toEqual(["remote-public"]);

    const manifestRes = await app.request(
      "http://localhost:4041/v1/decks/remote-public/manifest",
      { headers: authHeaders }
    );
    expect(manifestRes.status).toBe(200);
    const etag = manifestRes.headers.get("etag");
    expect(etag).toMatch(/^"[0-9a-f]{64}"$/);
    const manifest = (await manifestRes.json()) as {
      revision: string;
      skills: Array<{
        name: string;
        files: Array<{ path: string; sha256: string }>;
      }>;
    };
    expect(etag).toBe(`"${manifest.revision}"`);

    const notModified = await app.request(
      "http://localhost:4041/v1/decks/remote-public/manifest",
      {
        headers: {
          ...authHeaders,
          "If-None-Match": etag!,
        },
      }
    );
    expect(notModified.status).toBe(304);

    const privateManifest = await app.request(
      "http://localhost:4041/v1/decks/private-only/manifest",
      { headers: authHeaders }
    );
    expect(privateManifest.status).toBe(404);

    const skillsSearch = await app.request(
      "http://localhost:4041/v1/skills?q=gamma",
      { headers: authHeaders }
    );
    expect(skillsSearch.status).toBe(200);
    const skillsSearchBody = (await skillsSearch.json()) as {
      skills: Array<{ name: string }>;
    };
    expect(skillsSearchBody.skills.map((s) => s.name)).toEqual(["gamma"]);

    const skillDetail = await app.request(
      "http://localhost:4041/v1/skills/alpha",
      { headers: authHeaders }
    );
    expect(skillDetail.status).toBe(200);
    const detailBody = (await skillDetail.json()) as {
      name: string;
      content: string;
    };
    expect(detailBody.name).toBe("alpha");
    expect(detailBody.content).toContain("# Alpha");

    const fileRes = await app.request(
      "http://localhost:4041/v1/skills/alpha/files/references/guide.md",
      { headers: authHeaders }
    );
    expect(fileRes.status).toBe(200);
    expect(fileRes.headers.get("content-type")).toBe("text/markdown");
    expect(fileRes.headers.get("cache-control")).toBe("private, no-store");
    expect(fileRes.headers.get("content-disposition")).toBe("attachment");
    expect(fileRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(fileRes.headers.get("content-security-policy")).toBe("sandbox");
    expect(await fileRes.text()).toContain("Step 1: Verify manifest.");

    const fileTraversal = await app.request(
      "http://localhost:4041/v1/skills/alpha/files/..%2Fbeta%2FSKILL.md",
      { headers: authHeaders }
    );
    expect(fileTraversal.status).toBe(400);

    const alphaEntry = manifest.skills.find((s) => s.name === "alpha")!;
    const guideFile = alphaEntry.files.find(
      (f) => f.path === "references/guide.md"
    )!;
    const blobRes = await app.request(
      `http://localhost:4041/v1/blobs/${guideFile.sha256}`,
      { headers: authHeaders }
    );
    expect(blobRes.status).toBe(200);
    expect(blobRes.headers.get("cache-control")).toBe("private, no-store");
    expect(blobRes.headers.get("content-disposition")).toBe("attachment");
    expect(blobRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(blobRes.headers.get("content-security-policy")).toBe("sandbox");
    expect(await blobRes.text()).toContain("Step 1: Verify manifest.");

    const badBlob = await app.request(
      "http://localhost:4041/v1/blobs/not-a-sha",
      { headers: authHeaders }
    );
    expect(badBlob.status).toBe(400);

    const privateApp = createMcpApp({
      allowedDecks: ["private-only"],
      bearerToken: STATIC_TOKEN,
    });
    const privManifestRes = await privateApp.request(
      "http://localhost:4041/v1/decks/private-only/manifest",
      { headers: authHeaders }
    );
    const privManifest = (await privManifestRes.json()) as {
      skills: Array<{ files: Array<{ sha256: string }> }>;
    };
    const betaSha = privManifest.skills[0]!.files[0]!.sha256;
    const leakedBlob = await app.request(
      `http://localhost:4041/v1/blobs/${betaSha}`,
      { headers: authHeaders }
    );
    expect(leakedBlob.status).toBe(404);

    const getMcp = await app.request("http://localhost:4041/mcp", {
      headers: authHeaders,
    });
    expect(getMcp.status).toBe(405);
  });

  it("parses entry env config and never leaks raw bearer token in startup banner", () => {
    const config = loadMcpRuntimeConfig({
      MY_SKILLS_MCP_PORT: "4055",
      MY_SKILLS_MCP_HOST: "127.0.0.1",
      MY_SKILLS_MCP_DECKS: "remote-grok, remote-muse",
      MY_SKILLS_MCP_BEARER_TOKEN: "super-secret-value-never-log",
      MY_SKILLS_MCP_PUBLIC_URL: PUBLIC_URL,
      MY_SKILLS_MCP_AUTH_SERVERS:
        "https://auth1.example, https://auth2.example",
      MY_SKILLS_MCP_ALLOWED_ORIGINS: "https://grok.x.ai",
      MY_SKILLS_MCP_INCLUDE_CORE: "1",
    });

    expect(config.port).toBe(4055);
    expect(config.host).toBe("127.0.0.1");
    expect(config.options.allowedDecks).toEqual(["remote-grok", "remote-muse"]);
    expect(config.options.includeCore).toBe(true);
    expect(config.options.authorizationServers).toEqual([
      "https://auth1.example",
      "https://auth2.example",
    ]);
    expect(config.options.allowedOrigins).toEqual(["https://grok.x.ai"]);
    expect(config.authMode).toBe("static-bearer");

    const banner = formatStartupBanner("127.0.0.1", 4055, config);
    expect(banner).toContain("4055");
    expect(banner).toContain("exposedDecks=2");
    expect(banner).toContain("static-bearer");
    expect(banner).not.toContain("super-secret-value-never-log");
  });

  it("formats RFC 9728 resource_metadata URL with path insertion and serves wildcard metadata routes", async () => {
    const app = createMcpApp({
      allowedDecks: ["remote-public"],
      publicResourceUrl: "https://example.com/mcp",
      authorizationServers: AUTH_SERVERS,
      bearerToken: STATIC_TOKEN,
    });

    const unauth = await app.request("http://localhost:4041/v1/decks");
    expect(unauth.status).toBe(401);
    expect(unauth.headers.get("www-authenticate")).toContain(
      'resource_metadata="https://example.com/.well-known/oauth-protected-resource/mcp"'
    );

    const wildcardMeta = await app.request(
      "http://localhost:4041/.well-known/oauth-protected-resource/custom/mcp"
    );
    expect(wildcardMeta.status).toBe(200);
    expect(await wildcardMeta.json()).toEqual({
      resource: "https://example.com/mcp",
      authorization_servers: AUTH_SERVERS,
      scopes_supported: ["skills:read"],
      bearer_methods_supported: ["header"],
    });
  });

  it("disambiguates nested deck names (team vs team/alpha) across skills/list, skills/get, and resources/read", async () => {
    mkdirSync(join(root, "shared-decks/team"), { recursive: true });
    writeFileSync(
      join(root, "shared-decks/team.json"),
      JSON.stringify({
        name: "team",
        description: "Team deck",
        skills: ["alpha"],
      })
    );
    writeFileSync(
      join(root, "shared-decks/team/alpha.json"),
      JSON.stringify({
        name: "team/alpha",
        description: "Nested team alpha deck",
        skills: ["gamma"],
      })
    );

    const app = createMcpApp({
      allowedDecks: ["team", "team/alpha"],
      bearerToken: STATIC_TOKEN,
    });

    const listRes = await rpc(app, "skills/list", {}, { token: STATIC_TOKEN });
    const listedSkills = listRes.body.result!.skills as Array<{ uri: string }>;
    expect(listedSkills.map((s) => s.uri)).toEqual([
      "skill://team/alpha/SKILL.md",
      "skill://team/alpha/gamma/SKILL.md",
    ]);

    const getAlpha = await rpc(
      app,
      "skills/get",
      { uri: "skill://team/alpha/SKILL.md" },
      { token: STATIC_TOKEN }
    );
    expect(getAlpha.body.error).toBeUndefined();
    const alphaResult = getAlpha.body.result as {
      name: string;
      content: string;
    };
    expect(alphaResult.name).toBe("alpha");
    expect(alphaResult.content).toContain("# Alpha");

    const getGamma = await rpc(
      app,
      "skills/get",
      { uri: "skill://team/alpha/gamma/SKILL.md" },
      { token: STATIC_TOKEN }
    );
    expect(getGamma.body.error).toBeUndefined();
    const gammaResult = getGamma.body.result as {
      name: string;
      content: string;
    };
    expect(gammaResult.name).toBe("gamma");
    expect(gammaResult.content).toContain("# Gamma");

    const readAlphaGuide = await rpc(
      app,
      "resources/read",
      { uri: "skill://team/alpha/references/guide.md" },
      { token: STATIC_TOKEN }
    );
    expect(readAlphaGuide.body.error).toBeUndefined();
    const alphaContents = readAlphaGuide.body.result!.contents as Array<{
      text: string;
    }>;
    expect(alphaContents[0]!.text).toContain("Step 1: Verify manifest.");

    const readGammaSkill = await rpc(
      app,
      "resources/read",
      { uri: "skill://team/alpha/gamma/SKILL.md" },
      { token: STATIC_TOKEN }
    );
    expect(readGammaSkill.body.error).toBeUndefined();
    const gammaContents = readGammaSkill.body.result!.contents as Array<{
      text: string;
    }>;
    expect(gammaContents[0]!.text).toContain("# Gamma");
  });

  it("reads manifest-listed files over 600 KiB via resources/read, read_skill_file, and REST /v1/skills/:name/files/*", async () => {
    const largeText = "A".repeat(620 * 1024);
    writeFileSync(
      join(root, "skills/core/alpha/references/large.txt"),
      largeText
    );
    const app = createMcpApp({
      allowedDecks: ["remote-public"],
      bearerToken: STATIC_TOKEN,
    });

    const readRpc = await rpc(
      app,
      "resources/read",
      { uri: "skill://remote-public/alpha/references/large.txt" },
      { token: STATIC_TOKEN }
    );
    expect(readRpc.body.error).toBeUndefined();
    const contents = readRpc.body.result?.contents as Array<{ text?: string }>;
    expect(contents[0]?.text?.length).toBe(largeText.length);

    const readTool = await rpc(
      app,
      "tools/call",
      {
        name: "read_skill_file",
        arguments: {
          skill_name: "alpha",
          file_path: "references/large.txt",
        },
      },
      { token: STATIC_TOKEN }
    );
    expect(readTool.body.result?.isError).toBeUndefined();
    const toolStructured = readTool.body.result?.structuredContent as {
      text?: string;
    };
    expect(toolStructured.text?.length).toBe(largeText.length);

    const restRes = await app.request(
      "http://localhost:4041/v1/skills/alpha/files/references/large.txt",
      { headers: { Authorization: `Bearer ${STATIC_TOKEN}` } }
    );
    expect(restRes.status).toBe(200);
    expect((await restRes.text()).length).toBe(largeText.length);
  });

  it("neutralizes active HTML and SVG responses on REST file and blob endpoints", async () => {
    writeFileSync(
      join(root, "skills/core/alpha/references/xss.html"),
      "<script>alert(1)</script>"
    );
    writeFileSync(
      join(root, "skills/core/alpha/references/vector.svg"),
      "<svg onload='alert(1)'></svg>"
    );
    const app = createMcpApp({
      allowedDecks: ["remote-public"],
      bearerToken: STATIC_TOKEN,
    });
    const authHeaders = { Authorization: `Bearer ${STATIC_TOKEN}` };

    const manifestRes = await app.request(
      "http://localhost:4041/v1/decks/remote-public/manifest",
      { headers: authHeaders }
    );
    const manifest = (await manifestRes.json()) as {
      skills: Array<{
        name: string;
        files: Array<{ path: string; sha256: string }>;
      }>;
    };
    const alpha = manifest.skills.find((s) => s.name === "alpha")!;

    for (const relPath of ["references/xss.html", "references/vector.svg"]) {
      const fileEntry = alpha.files.find((f) => f.path === relPath)!;

      const fileRes = await app.request(
        `http://localhost:4041/v1/skills/alpha/files/${relPath}`,
        { headers: authHeaders }
      );
      expect(fileRes.status).toBe(200);
      expect(fileRes.headers.get("content-type")).toBe(
        "application/octet-stream"
      );
      expect(fileRes.headers.get("content-disposition")).toBe("attachment");
      expect(fileRes.headers.get("x-content-type-options")).toBe("nosniff");
      expect(fileRes.headers.get("content-security-policy")).toBe("sandbox");
      expect(fileRes.headers.get("cache-control")).toBe("private, no-store");

      const blobRes = await app.request(
        `http://localhost:4041/v1/blobs/${fileEntry.sha256}`,
        { headers: authHeaders }
      );
      expect(blobRes.status).toBe(200);
      expect(blobRes.headers.get("content-type")).toBe(
        "application/octet-stream"
      );
      expect(blobRes.headers.get("content-disposition")).toBe("attachment");
      expect(blobRes.headers.get("x-content-type-options")).toBe("nosniff");
      expect(blobRes.headers.get("content-security-policy")).toBe("sandbox");
      expect(blobRes.headers.get("cache-control")).toBe("private, no-store");
    }
  });
});
