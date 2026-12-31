import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import {
  applyNodeSync,
  NODE_STATE_FILENAME,
  type FetchLike,
} from "./connectClient";
import { ValueError } from "./domain/errors";
import { getNode, registerNode } from "./domain/nodes";
import { createNodeRoutes } from "./nodeRoutes";

describe("connectClient", () => {
  let catalogRoot: string;
  let nodesRoot: string;
  let targetDir: string;
  let trashRoot: string;
  let prevCatalogDir: string | undefined;
  let prevExplicit: string | undefined;
  let prevNodesDir: string | undefined;
  let prevToken: string | undefined;
  let prevTsUser: string | undefined;
  let prevTrashBin: string | undefined;

  const HUB_URL = "http://hub.internal";

  function createHubApp(options?: { hubToken?: string }) {
    const app = new Hono();
    app.route("/api", createNodeRoutes(options));
    return app;
  }

  beforeEach(() => {
    catalogRoot = mkdtempSync(join(tmpdir(), "skill-loom-connect-catalog-"));
    nodesRoot = mkdtempSync(join(tmpdir(), "skill-loom-connect-nodes-"));
    targetDir = mkdtempSync(join(tmpdir(), "skill-loom-connect-target-"));
    trashRoot = mkdtempSync(join(tmpdir(), "skill-loom-connect-trash-"));

    prevCatalogDir = process.env.MY_SKILLS_CATALOG_DIR;
    prevExplicit = process.env.MY_SKILLS_CATALOG_EXPLICIT;
    prevNodesDir = process.env.MY_SKILLS_NODES_DIR;
    prevToken = process.env.MY_SKILLS_HUB_TOKEN;
    prevTsUser = process.env.MY_SKILLS_HUB_TAILSCALE_USER;
    prevTrashBin = process.env.MY_SKILLS_TRASH_BIN;

    const trashStubPath = join(trashRoot, "trash-stub");
    const trashedDir = join(trashRoot, "items");
    mkdirSync(trashedDir, { recursive: true });
    writeFileSync(
      trashStubPath,
      `#!/usr/bin/env bash\nset -euo pipefail\nfor path in "$@"; do mv -- "$path" "${trashedDir}/$(basename "$path")"; done\n`
    );
    chmodSync(trashStubPath, 0o755);

    process.env.MY_SKILLS_CATALOG_DIR = catalogRoot;
    process.env.MY_SKILLS_CATALOG_EXPLICIT = "1";
    process.env.MY_SKILLS_NODES_DIR = nodesRoot;
    process.env.MY_SKILLS_TRASH_BIN = trashStubPath;
    delete process.env.MY_SKILLS_HUB_TOKEN;
    delete process.env.MY_SKILLS_HUB_TAILSCALE_USER;

    mkdirSync(join(catalogRoot, "skills/core/alpha/scripts"), {
      recursive: true,
    });
    mkdirSync(join(catalogRoot, "skills/core/beta"), { recursive: true });
    mkdirSync(join(catalogRoot, "project-decks"), { recursive: true });
    mkdirSync(join(catalogRoot, "shared-decks"), { recursive: true });

    writeFileSync(
      join(catalogRoot, "skills/core/alpha/SKILL.md"),
      "---\nname: alpha\ndescription: Alpha skill\n---\n\n# Alpha v1\n"
    );
    const scriptPath = join(catalogRoot, "skills/core/alpha/scripts/run.sh");
    writeFileSync(scriptPath, "#!/bin/sh\necho alpha\n");
    chmodSync(scriptPath, 0o755);

    writeFileSync(
      join(catalogRoot, "skills/core/beta/SKILL.md"),
      "---\nname: beta\ndescription: Beta skill\n---\n\n# Beta v1\n"
    );

    writeFileSync(
      join(catalogRoot, "skills.lock.json"),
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
      join(catalogRoot, "project-decks/laptop.json"),
      JSON.stringify({
        name: "laptop",
        description: "Laptop skills",
        skills: ["alpha", "beta"],
      })
    );

    registerNode({
      id: "front-pc",
      name: "Front PC",
      kind: "local-machine",
      deck: "laptop",
    });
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
    if (prevTrashBin === undefined) delete process.env.MY_SKILLS_TRASH_BIN;
    else process.env.MY_SKILLS_TRASH_BIN = prevTrashBin;

    rmSync(catalogRoot, { recursive: true, force: true });
    rmSync(nodesRoot, { recursive: true, force: true });
    rmSync(targetDir, { recursive: true, force: true });
    rmSync(trashRoot, { recursive: true, force: true });
  });

  it("performs initial sync with SHA-256 verification and reports status to Hub, then skips blobs on second sync", async () => {
    const app = createHubApp({ hubToken: "node-secret" });
    let blobRequests = 0;
    const countingFetch: FetchLike = async (req: Request) => {
      if (new URL(req.url).pathname.startsWith("/api/blobs/")) {
        blobRequests += 1;
      }
      return app.fetch(req);
    };

    const dryRes = await applyNodeSync({
      hubUrl: HUB_URL,
      nodeId: "front-pc",
      targetDir,
      token: "node-secret",
      dryRun: true,
      fetchImpl: countingFetch,
    });
    expect(dryRes.applied).toBe(false);
    expect(dryRes.reportSent).toBe(false);
    expect(dryRes.plan.toInstall).toEqual(["alpha", "beta"]);
    expect(blobRequests).toBe(0);
    expect(existsSync(join(targetDir, "alpha"))).toBe(false);

    const first = await applyNodeSync({
      hubUrl: HUB_URL,
      nodeId: "front-pc",
      targetDir,
      token: "node-secret",
      fetchImpl: countingFetch,
    });
    expect(first.applied).toBe(true);
    expect(first.reportSent).toBe(true);
    expect(first.plan.toInstall).toEqual(["alpha", "beta"]);
    expect(blobRequests).toBe(3);

    expect(readFileSync(join(targetDir, "alpha/SKILL.md"), "utf-8")).toContain(
      "# Alpha v1"
    );
    expect(
      lstatSync(join(targetDir, "alpha/scripts/run.sh")).mode & 0o111
    ).not.toBe(0);
    expect(existsSync(join(targetDir, NODE_STATE_FILENAME))).toBe(true);

    const nodeAfterFirst = getNode("front-pc");
    expect(nodeAfterFirst.observedRevision).toBe(first.plan.revision);
    expect(nodeAfterFirst.appliedSkills).toEqual(["alpha", "beta"]);
    expect(nodeAfterFirst.driftSkills).toEqual([]);
    expect(nodeAfterFirst.lastSeenAt).toBeDefined();

    blobRequests = 0;
    const second = await applyNodeSync({
      hubUrl: HUB_URL,
      nodeId: "front-pc",
      targetDir,
      token: "node-secret",
      fetchImpl: countingFetch,
    });
    expect(second.applied).toBe(false);
    expect(second.reportSent).toBe(true);
    expect(second.plan.unchanged).toEqual(["alpha", "beta"]);
    expect(second.plan.toInstall).toEqual([]);
    expect(second.plan.toUpdate).toEqual([]);
    expect(second.plan.toRemove).toEqual([]);
    expect(second.plan.drifted).toEqual([]);
    expect(blobRequests).toBe(0);
  });

  it("protects locally modified skills on drift when force is false and resyncs when force is true", async () => {
    const app = createHubApp();

    await applyNodeSync({
      hubUrl: HUB_URL,
      nodeId: "front-pc",
      targetDir,
      fetchImpl: app.fetch,
    });

    const localAlphaPath = join(targetDir, "alpha/SKILL.md");
    writeFileSync(
      localAlphaPath,
      "---\nname: alpha\ndescription: Alpha skill\n---\n\n# Local Edit\n"
    );

    writeFileSync(
      join(catalogRoot, "skills/core/beta/SKILL.md"),
      "---\nname: beta\ndescription: Beta skill\n---\n\n# Beta v2\n"
    );

    const safeSync = await applyNodeSync({
      hubUrl: HUB_URL,
      nodeId: "front-pc",
      targetDir,
      force: false,
      fetchImpl: app.fetch,
    });
    expect(safeSync.plan.drifted).toEqual(["alpha"]);
    expect(safeSync.plan.toUpdate).toEqual(["beta"]);
    expect(safeSync.applied).toBe(true);
    expect(safeSync.reportSent).toBe(true);

    expect(readFileSync(localAlphaPath, "utf-8")).toContain("# Local Edit");
    expect(readFileSync(join(targetDir, "beta/SKILL.md"), "utf-8")).toContain(
      "# Beta v2"
    );

    const nodeWithDrift = getNode("front-pc");
    expect(nodeWithDrift.driftSkills).toEqual(["alpha"]);
    expect(nodeWithDrift.appliedSkills).toEqual(["beta"]);

    const forcedSync = await applyNodeSync({
      hubUrl: HUB_URL,
      nodeId: "front-pc",
      targetDir,
      force: true,
      fetchImpl: app.fetch,
    });
    expect(forcedSync.plan.drifted).toEqual(["alpha"]);
    expect(forcedSync.applied).toBe(true);
    expect(readFileSync(localAlphaPath, "utf-8")).toContain("# Alpha v1");

    const nodeClean = getNode("front-pc");
    expect(nodeClean.driftSkills).toEqual([]);
    expect(nodeClean.appliedSkills).toEqual(["alpha", "beta"]);
  });

  it("never overwrites or deletes unmanaged skill directories", async () => {
    const app = createHubApp();

    mkdirSync(join(targetDir, "personal-local"), { recursive: true });
    writeFileSync(
      join(targetDir, "personal-local/SKILL.md"),
      "---\nname: personal-local\ndescription: Local only\n---\n# Keep me\n"
    );

    mkdirSync(join(targetDir, "alpha"), { recursive: true });
    writeFileSync(
      join(targetDir, "alpha/SKILL.md"),
      "---\nname: alpha\ndescription: Unmanaged alpha\n---\n# Unmanaged Alpha\n"
    );

    const res = await applyNodeSync({
      hubUrl: HUB_URL,
      nodeId: "front-pc",
      targetDir,
      force: true,
      fetchImpl: app.fetch,
    });

    expect(res.plan.toInstall).toEqual(["beta"]);
    expect(res.plan.toUpdate).toEqual([]);
    expect(res.plan.toRemove).toEqual([]);
    expect(
      readFileSync(join(targetDir, "personal-local/SKILL.md"), "utf-8")
    ).toContain("# Keep me");
    expect(readFileSync(join(targetDir, "alpha/SKILL.md"), "utf-8")).toContain(
      "# Unmanaged Alpha"
    );
    expect(readFileSync(join(targetDir, "beta/SKILL.md"), "utf-8")).toContain(
      "# Beta v1"
    );
  });

  it("cleanly removes managed skills dropped from the deck while protecting drifted ones", async () => {
    const app = createHubApp();

    await applyNodeSync({
      hubUrl: HUB_URL,
      nodeId: "front-pc",
      targetDir,
      fetchImpl: app.fetch,
    });
    expect(existsSync(join(targetDir, "beta"))).toBe(true);

    writeFileSync(
      join(catalogRoot, "project-decks/laptop.json"),
      JSON.stringify({
        name: "laptop",
        description: "Laptop skills",
        skills: ["alpha"],
      })
    );

    const removedRes = await applyNodeSync({
      hubUrl: HUB_URL,
      nodeId: "front-pc",
      targetDir,
      fetchImpl: app.fetch,
    });
    expect(removedRes.plan.toRemove).toEqual(["beta"]);
    expect(removedRes.applied).toBe(true);
    expect(existsSync(join(targetDir, "beta"))).toBe(false);
    expect(existsSync(join(trashRoot, "items", "beta", "SKILL.md"))).toBe(true);
    expect(existsSync(join(targetDir, "alpha"))).toBe(true);

    writeFileSync(join(targetDir, "alpha/SKILL.md"), "# Modified alpha\n");
    writeFileSync(
      join(catalogRoot, "project-decks/laptop.json"),
      JSON.stringify({
        name: "laptop",
        description: "Laptop skills",
        skills: [],
      })
    );

    const protectedRes = await applyNodeSync({
      hubUrl: HUB_URL,
      nodeId: "front-pc",
      targetDir,
      force: false,
      fetchImpl: app.fetch,
    });
    expect(protectedRes.plan.drifted).toEqual(["alpha"]);
    expect(protectedRes.plan.toRemove).toEqual([]);
    expect(existsSync(join(targetDir, "alpha"))).toBe(true);

    const forcedRemove = await applyNodeSync({
      hubUrl: HUB_URL,
      nodeId: "front-pc",
      targetDir,
      force: true,
      fetchImpl: app.fetch,
    });
    expect(forcedRemove.applied).toBe(true);
    expect(existsSync(join(targetDir, "alpha"))).toBe(false);
  });

  it("aborts without partial application when a blob SHA-256 is tampered", async () => {
    const app = createHubApp();
    let blobCalls = 0;

    const tamperedFetch: FetchLike = async (req: Request) => {
      const res = await app.fetch(req);
      if (new URL(req.url).pathname.startsWith("/api/blobs/")) {
        blobCalls += 1;
        if (blobCalls === 2) {
          const original = new Uint8Array(await res.arrayBuffer());
          const corrupted = new Uint8Array(original);
          corrupted[0] = (corrupted[0] ?? 0) ^ 0xff;
          return new Response(corrupted, {
            status: res.status,
            headers: res.headers,
          });
        }
      }
      return res;
    };

    await expect(
      applyNodeSync({
        hubUrl: HUB_URL,
        nodeId: "front-pc",
        targetDir,
        fetchImpl: tamperedFetch,
      })
    ).rejects.toThrow(ValueError);

    expect(existsSync(join(targetDir, "alpha"))).toBe(false);
    expect(existsSync(join(targetDir, "beta"))).toBe(false);
    expect(existsSync(join(targetDir, NODE_STATE_FILENAME))).toBe(false);
  });

  it("rejects desired manifest when response nodeId mismatches requested nodeId", async () => {
    const app = createHubApp();
    const mismatchedFetch: FetchLike = async (req: Request) => {
      const res = await app.fetch(req);
      if (new URL(req.url).pathname.endsWith("/desired")) {
        const body = (await res.json()) as Record<string, unknown>;
        return new Response(
          JSON.stringify({ ...body, nodeId: "different-node" }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return res;
    };

    await expect(
      applyNodeSync({
        hubUrl: HUB_URL,
        nodeId: "front-pc",
        targetDir,
        fetchImpl: mismatchedFetch,
      })
    ).rejects.toThrow(ValueError);

    expect(existsSync(join(targetDir, "alpha"))).toBe(false);
    expect(existsSync(join(targetDir, NODE_STATE_FILENAME))).toBe(false);
  });

  it("protects unmanaged directories named after Object.prototype keys like constructor even with force", async () => {
    mkdirSync(join(catalogRoot, "skills/core/constructor"), {
      recursive: true,
    });
    writeFileSync(
      join(catalogRoot, "skills/core/constructor/SKILL.md"),
      "---\nname: constructor\ndescription: Remote constructor skill\n---\n# Remote Constructor\n"
    );
    writeFileSync(
      join(catalogRoot, "skills.lock.json"),
      JSON.stringify(
        {
          version: 1,
          custom: {
            repo: "example/catalog",
            skills: {
              alpha: { repoPath: "skills/core/alpha", category: "core" },
              beta: { repoPath: "skills/core/beta", category: "core" },
              constructor: {
                repoPath: "skills/core/constructor",
                category: "core",
              },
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
      join(catalogRoot, "project-decks/laptop.json"),
      JSON.stringify({
        name: "laptop",
        description: "Laptop skills",
        skills: ["alpha", "constructor"],
      })
    );

    mkdirSync(join(targetDir, "constructor"), { recursive: true });
    writeFileSync(
      join(targetDir, "constructor/SKILL.md"),
      "# Unmanaged Local Constructor\n"
    );

    const app = createHubApp();
    const res = await applyNodeSync({
      hubUrl: HUB_URL,
      nodeId: "front-pc",
      targetDir,
      force: true,
      fetchImpl: app.fetch,
    });

    expect(res.plan.toInstall).toEqual(["alpha"]);
    expect(res.plan.drifted).toEqual([]);
    expect(
      readFileSync(join(targetDir, "constructor/SKILL.md"), "utf-8")
    ).toContain("# Unmanaged Local Constructor");
  });

  it("aborts overwriting a managed skill modified during blob fetch on non-force sync and reports it as drifted", async () => {
    const app = createHubApp();
    await applyNodeSync({
      hubUrl: HUB_URL,
      nodeId: "front-pc",
      targetDir,
      fetchImpl: app.fetch,
    });

    writeFileSync(
      join(catalogRoot, "skills/core/alpha/SKILL.md"),
      "---\nname: alpha\ndescription: Alpha skill\n---\n\n# Alpha v2\n"
    );
    writeFileSync(
      join(catalogRoot, "skills/core/beta/SKILL.md"),
      "---\nname: beta\ndescription: Beta skill\n---\n\n# Beta v2\n"
    );

    let mutatedDuringFetch = false;
    const racingFetch: FetchLike = async (req: Request) => {
      if (
        !mutatedDuringFetch &&
        new URL(req.url).pathname.startsWith("/api/blobs/")
      ) {
        mutatedDuringFetch = true;
        writeFileSync(
          join(targetDir, "alpha/SKILL.md"),
          "---\nname: alpha\ndescription: Alpha skill\n---\n\n# Edited Mid-Fetch\n"
        );
      }
      return app.fetch(req);
    };

    const res = await applyNodeSync({
      hubUrl: HUB_URL,
      nodeId: "front-pc",
      targetDir,
      force: false,
      fetchImpl: racingFetch,
    });

    expect(res.plan.drifted).toEqual(["alpha"]);
    expect(res.plan.toUpdate).toEqual(["beta"]);
    expect(readFileSync(join(targetDir, "alpha/SKILL.md"), "utf-8")).toContain(
      "# Edited Mid-Fetch"
    );
    expect(readFileSync(join(targetDir, "beta/SKILL.md"), "utf-8")).toContain(
      "# Beta v2"
    );
    const node = getNode("front-pc");
    expect(node.driftSkills).toEqual(["alpha"]);
    expect(node.appliedSkills).toEqual(["beta"]);
  });

  it("protects an unmanaged directory created mid-fetch during initial install", async () => {
    const app = createHubApp();
    let createdMidFetch = false;
    const racingFetch: FetchLike = async (req: Request) => {
      if (
        !createdMidFetch &&
        new URL(req.url).pathname.startsWith("/api/blobs/")
      ) {
        createdMidFetch = true;
        mkdirSync(join(targetDir, "alpha"), { recursive: true });
        writeFileSync(
          join(targetDir, "alpha/SKILL.md"),
          "# Local Unmanaged Mid-Fetch\n"
        );
      }
      return app.fetch(req);
    };

    const res = await applyNodeSync({
      hubUrl: HUB_URL,
      nodeId: "front-pc",
      targetDir,
      force: true,
      fetchImpl: racingFetch,
    });

    expect(res.plan.drifted).toEqual(["alpha"]);
    expect(res.plan.toInstall).toEqual(["beta"]);
    expect(readFileSync(join(targetDir, "alpha/SKILL.md"), "utf-8")).toContain(
      "# Local Unmanaged Mid-Fetch"
    );
    expect(readFileSync(join(targetDir, "beta/SKILL.md"), "utf-8")).toContain(
      "# Beta v1"
    );
  });

  it("persists managed state incrementally so a first applied skill stays managed if a later skill fails on symlink rejection", async () => {
    const app = createHubApp();
    writeFileSync(
      join(catalogRoot, "project-decks/laptop.json"),
      JSON.stringify({
        name: "laptop",
        description: "Laptop skills",
        skills: ["beta"],
      })
    );
    await applyNodeSync({
      hubUrl: HUB_URL,
      nodeId: "front-pc",
      targetDir,
      fetchImpl: app.fetch,
    });

    const decoyDir = join(trashRoot, "decoy-beta");
    mkdirSync(decoyDir, { recursive: true });
    rmSync(join(targetDir, "beta"), { recursive: true, force: true });
    symlinkSync(decoyDir, join(targetDir, "beta"));

    writeFileSync(
      join(catalogRoot, "project-decks/laptop.json"),
      JSON.stringify({
        name: "laptop",
        description: "Laptop skills",
        skills: ["alpha", "beta"],
      })
    );

    await expect(
      applyNodeSync({
        hubUrl: HUB_URL,
        nodeId: "front-pc",
        targetDir,
        force: true,
        fetchImpl: app.fetch,
      })
    ).rejects.toThrow(ValueError);

    expect(existsSync(join(targetDir, "alpha/SKILL.md"))).toBe(true);
    const persisted = JSON.parse(
      readFileSync(join(targetDir, NODE_STATE_FILENAME), "utf-8")
    ) as { managed: Record<string, { treeHash: string }> };
    expect(Object.hasOwn(persisted.managed, "alpha")).toBe(true);

    rmSync(join(targetDir, "beta"), { force: true });
    const recovered = await applyNodeSync({
      hubUrl: HUB_URL,
      nodeId: "front-pc",
      targetDir,
      fetchImpl: app.fetch,
    });
    expect(recovered.plan.unchanged).toEqual(["alpha"]);
    expect(recovered.plan.toUpdate).toEqual([]);
    expect(recovered.plan.drifted).toEqual(["beta"]);
  });
});
