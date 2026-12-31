import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NodeSyncEvent } from "../../shared/remote-types";
import { UnknownDeckError } from "./decks";
import { NotFoundError, ValueError } from "./errors";
import {
  assignNodeDeck,
  getNode,
  getNodeDesired,
  listNodes,
  publishNodeEvent,
  registerNode,
  reportNodeStatus,
  subscribeNodeEvents,
  unregisterNode,
} from "./nodes";

describe("domain/nodes", () => {
  let root: string;
  let nodesRoot: string;
  let prevCatalogDir: string | undefined;
  let prevExplicit: string | undefined;
  let prevNodesDir: string | undefined;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "skill-loom-nodes-catalog-"));
    nodesRoot = mkdtempSync(join(tmpdir(), "skill-loom-nodes-state-"));

    prevCatalogDir = process.env.MY_SKILLS_CATALOG_DIR;
    prevExplicit = process.env.MY_SKILLS_CATALOG_EXPLICIT;
    prevNodesDir = process.env.MY_SKILLS_NODES_DIR;

    process.env.MY_SKILLS_CATALOG_DIR = root;
    process.env.MY_SKILLS_CATALOG_EXPLICIT = "1";
    process.env.MY_SKILLS_NODES_DIR = nodesRoot;

    mkdirSync(join(root, "skills/core/alpha"), { recursive: true });
    mkdirSync(join(root, "skills/core/beta"), { recursive: true });
    mkdirSync(join(root, "skills/core/core-skill"), { recursive: true });
    mkdirSync(join(root, "project-decks"), { recursive: true });
    mkdirSync(join(root, "shared-decks"), { recursive: true });

    writeFileSync(
      join(root, "skills/core/alpha/SKILL.md"),
      "---\nname: alpha\ndescription: Alpha skill\n---\n\n# Alpha\n"
    );
    writeFileSync(
      join(root, "skills/core/beta/SKILL.md"),
      "---\nname: beta\ndescription: Beta skill\n---\n\n# Beta\n"
    );
    writeFileSync(
      join(root, "skills/core/core-skill/SKILL.md"),
      "---\nname: core-skill\ndescription: Core skill\n---\n\n# Core\n"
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
              "core-skill": {
                repoPath: "skills/core/core-skill",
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
      join(root, "project-decks/dev-box.json"),
      JSON.stringify({
        name: "dev-box",
        description: "Developer workstation deck",
        skills: ["alpha"],
      })
    );
    writeFileSync(
      join(root, "project-decks/bot-deck.json"),
      JSON.stringify({
        name: "bot-deck",
        description: "Bot deck",
        skills: ["beta"],
      })
    );
    writeFileSync(
      join(root, "shared-decks/core.json"),
      JSON.stringify({
        name: "core",
        description: "Core deck",
        skills: ["core-skill"],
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

    rmSync(root, { recursive: true, force: true });
    rmSync(nodesRoot, { recursive: true, force: true });
  });

  it("registers, lists in deterministic id order, and updates idempotently", () => {
    const events: NodeSyncEvent[] = [];
    const unsubscribe = subscribeNodeEvents((event) => events.push(event));
    try {
      const mac = registerNode({
        name: "MacBook Pro (Work)",
        kind: "local-machine",
        deck: "dev-box",
        hostname: "macbook.tailnet.ts.net",
        os: "darwin",
        agentTargets: ["claude-code", "codex"],
      });
      expect(mac.id).toBe("macbook-pro-work");
      expect(mac.deck).toBe("dev-box");
      expect(mac.agentTargets).toEqual(["claude-code", "codex"]);
      expect(mac.driftSkills).toEqual([]);
      expect(mac.appliedSkills).toEqual([]);

      const bot = registerNode({
        id: "alpha-bot",
        name: "Alpha Bot",
        kind: "grok-bot",
        deck: "bot-deck",
      });
      expect(bot.id).toBe("alpha-bot");

      const all = listNodes();
      expect(all.map((n) => n.id)).toEqual(["alpha-bot", "macbook-pro-work"]);

      // Report status, then re-register same id and confirm report history is preserved
      reportNodeStatus("macbook-pro-work", {
        observedRevision: "rev-1",
        driftSkills: ["alpha"],
        appliedSkills: [],
      });

      const updated = registerNode({
        id: "macbook-pro-work",
        name: "MacBook Pro Updated",
        kind: "local-machine",
        deck: "bot-deck",
        os: "darwin-arm64",
      });
      expect(updated.name).toBe("MacBook Pro Updated");
      expect(updated.deck).toBe("bot-deck");
      expect(updated.createdAt).toBe(mac.createdAt);
      expect(updated.observedRevision).toBe("rev-1");
      expect(updated.driftSkills).toEqual(["alpha"]);
      expect(updated.hostname).toBe("macbook.tailnet.ts.net");
      expect(updated.os).toBe("darwin-arm64");

      expect(events.filter((e) => e.type === "node-registered")).toHaveLength(
        3
      );
    } finally {
      unsubscribe();
    }
  });

  it("assigns a deck, builds desired manifest, reports status, and unregisters", () => {
    const events: NodeSyncEvent[] = [];
    const unsubscribe = subscribeNodeEvents((event) => events.push(event));
    try {
      registerNode({
        id: "muse-01",
        name: "Muse VM 01",
        kind: "muse-vm",
        deck: "dev-box",
      });

      const desired1 = getNodeDesired("muse-01");
      expect(desired1.nodeId).toBe("muse-01");
      expect(desired1.deck).toBe("dev-box");
      expect(desired1.manifest.skills.map((s) => s.name)).toEqual(["alpha"]);

      const desiredWithCore = getNodeDesired("muse-01", { includeCore: true });
      expect(desiredWithCore.manifest.skills.map((s) => s.name)).toEqual([
        "alpha",
        "core-skill",
      ]);

      const reassigned = assignNodeDeck("muse-01", "bot-deck");
      expect(reassigned.deck).toBe("bot-deck");
      const deckEvent = events.find((e) => e.type === "deck-updated");
      expect(deckEvent).toBeDefined();
      expect(deckEvent?.nodeId).toBe("muse-01");
      expect(deckEvent?.deck).toBe("bot-deck");
      expect(deckEvent?.revision).toMatch(/^[0-9a-f]{64}$/);

      const desired2 = getNodeDesired("muse-01");
      expect(desired2.deck).toBe("bot-deck");
      expect(desired2.manifest.skills.map((s) => s.name)).toEqual(["beta"]);

      const reportedWithError = reportNodeStatus("muse-01", {
        observedRevision: desired2.revision,
        driftSkills: ["beta"],
        appliedSkills: [],
        error: "local modification detected",
      });
      expect(reportedWithError.lastSeenAt).toBeDefined();
      expect(reportedWithError.observedRevision).toBe(desired2.revision);
      expect(reportedWithError.driftSkills).toEqual(["beta"]);
      expect(reportedWithError.lastError).toBe("local modification detected");

      const reportedClean = reportNodeStatus("muse-01", {
        observedRevision: desired2.revision,
        driftSkills: [],
        appliedSkills: ["beta"],
      });
      expect(reportedClean.driftSkills).toEqual([]);
      expect(reportedClean.appliedSkills).toEqual(["beta"]);
      expect(reportedClean.lastError).toBeUndefined();
      expect(events.filter((e) => e.type === "node-reported")).toHaveLength(2);

      unregisterNode("muse-01");
      expect(() => getNode("muse-01")).toThrow(NotFoundError);
      expect(listNodes()).toEqual([]);
    } finally {
      unsubscribe();
    }
  });

  it("rejects invalid node ids and unknown decks", () => {
    for (const badId of [
      "",
      "../escape",
      "foo/bar",
      "UpperCase",
      "-leading",
      "trailing-",
      "a".repeat(65),
      "has space",
      "dot.id",
    ]) {
      expect(() =>
        registerNode({
          id: badId,
          name: "Bad Node",
          kind: "local-machine",
          deck: "dev-box",
        })
      ).toThrow(ValueError);
      expect(() => getNode(badId)).toThrow(ValueError);
      expect(() => unregisterNode(badId)).toThrow(ValueError);
    }

    expect(() =>
      registerNode({
        name: "!!!",
        kind: "local-machine",
        deck: "dev-box",
      })
    ).toThrow(ValueError);

    expect(() =>
      registerNode({
        id: "node-unknown-deck",
        name: "Unknown Deck Node",
        kind: "local-machine",
        deck: "does-not-exist",
      })
    ).toThrow(UnknownDeckError);

    registerNode({
      id: "node-ok",
      name: "OK Node",
      kind: "local-machine",
      deck: "dev-box",
    });
    expect(() => assignNodeDeck("node-ok", "missing-deck")).toThrow(
      UnknownDeckError
    );
    expect(() => getNode("non-existent-node")).toThrow(NotFoundError);
    expect(() => unregisterNode("non-existent-node")).toThrow(NotFoundError);
  });

  it("isolates failing event subscribers when publishing events", () => {
    const received: NodeSyncEvent[] = [];
    const unsubBad = subscribeNodeEvents(() => {
      throw new Error("boom");
    });
    const unsubGood = subscribeNodeEvents((event) => {
      received.push(event);
    });
    try {
      publishNodeEvent({
        type: "heartbeat",
        nodeId: "n1",
        timestamp: new Date().toISOString(),
      });
      expect(received).toHaveLength(1);
      expect(received[0]?.type).toBe("heartbeat");
    } finally {
      unsubBad();
      unsubGood();
    }
  });
});
