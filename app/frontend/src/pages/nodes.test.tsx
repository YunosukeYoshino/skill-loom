import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { NodeRecord, RemoteOverviewResponse } from "@shared/remote-types";
import { ConfirmProvider } from "@/components/dialog";
import { UiSettingsProvider } from "@/settings/react";
import { NodesPage } from "./nodes";
import {
  buildClientSnippet,
  buildConnectSyncCommand,
  buildConnectWatchCommand,
  buildMcpLaunchCommand,
  countExposedSkills,
  hubAuthLabel,
  nodeSyncState,
  normalizeMcpEndpoint,
  shellQuote,
  summarizeNodes,
} from "./nodes-model";

const SAMPLE_OVERVIEW: RemoteOverviewResponse = {
  hubAuthMode: "tailscale-id",
  decks: [
    {
      name: "workstation",
      kind: "project",
      description: "Main desktop deck",
      skillCount: 2,
      revision: "920eea3d12345678",
      skills: ["alpha", "beta"],
    },
    {
      name: "remote-muse",
      kind: "project",
      description: "Safe remote agent skills",
      skillCount: 2,
      revision: "aaaabbbbccccdddd",
      skills: ["alpha", "gamma"],
    },
  ],
  coreSkills: ["beta", "core-only"],
  mcp: {
    port: 4041,
    authMode: "static-bearer",
    publicResourceUrl: "https://mcp.example.com/mcp",
    allowedDecks: ["remote-muse"],
    includeCore: false,
  },
};

const SAMPLE_NODES: NodeRecord[] = [
  {
    id: "mbp-main",
    name: "MacBook Pro",
    kind: "local-machine",
    deck: "workstation",
    hostname: "mbp.tailnet.ts.net",
    agentTargets: ["claude-code"],
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:05:00Z",
    lastSeenAt: "2026-01-01T00:05:00Z",
    observedRevision: "920eea3d12345678",
    driftSkills: [],
    appliedSkills: ["alpha", "beta"],
  },
  {
    id: "win-work",
    name: "Work WSL",
    kind: "local-machine",
    deck: "workstation",
    agentTargets: [],
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:05:00Z",
    observedRevision: "7f02aa1199999999",
    driftSkills: ["imozuru"],
    appliedSkills: ["alpha"],
  },
  {
    id: "muse-vm",
    name: "Meta Muse VM",
    kind: "muse-vm",
    deck: "remote-muse",
    agentTargets: [],
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:05:00Z",
    driftSkills: [],
    appliedSkills: [],
  },
];

async function renderNodesPage(
  nodes: NodeRecord[],
  overview: RemoteOverviewResponse = SAMPLE_OVERVIEW
) {
  const queryClient = new QueryClient();
  queryClient.setQueryData(["nodes"], { nodes });
  queryClient.setQueryData(["remote-overview"], overview);
  const rootRoute = createRootRoute();
  const route = createRoute({
    getParentRoute: () => rootRoute,
    path: "/nodes",
    component: NodesPage,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([route]),
    history: createMemoryHistory({ initialEntries: ["/nodes"] }),
  });
  await router.load();

  try {
    return renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <UiSettingsProvider>
          <ConfirmProvider>
            <RouterProvider router={router} />
          </ConfirmProvider>
        </UiSettingsProvider>
      </QueryClientProvider>
    );
  } finally {
    queryClient.clear();
  }
}

describe("nodes-model", () => {
  test("classifies node states against desired revision and summarizes KPI counts", () => {
    expect(nodeSyncState(SAMPLE_NODES[0]!, "920eea3d12345678")).toBe("synced");
    expect(nodeSyncState(SAMPLE_NODES[0]!, "different-rev")).toBe("pending");
    expect(nodeSyncState(SAMPLE_NODES[1]!)).toBe("drift");
    expect(nodeSyncState(SAMPLE_NODES[2]!)).toBe("pending");
    expect(nodeSyncState({ ...SAMPLE_NODES[0]!, lastError: "HTTP 500" })).toBe(
      "error"
    );

    const summary = summarizeNodes(
      SAMPLE_NODES,
      new Map([["workstation", "920eea3d12345678"]])
    );
    expect(summary).toEqual({
      total: 3,
      synced: 1,
      drifted: 1,
      pending: 1,
      localCount: 2,
      remoteCount: 1,
      firstDriftedLabel: "win-work · imozuru",
    });

    const staleSummary = summarizeNodes(
      SAMPLE_NODES,
      new Map([["workstation", "newer-revision"]])
    );
    expect(staleSummary.synced).toBe(0);
    expect(staleSummary.pending).toBe(2);
  });

  test("builds POSIX-quoted CLI, MCP launch commands, deduplicated skill counts, and client snippets", () => {
    expect(shellQuote("a'b$(whoami)")).toBe("'a'\\''b$(whoami)'");
    expect(buildConnectWatchCommand("https://hub.ts.net/", "mbp-main")).toBe(
      "./skill-loom connect watch --hub 'https://hub.ts.net' --node 'mbp-main'"
    );
    expect(
      buildConnectSyncCommand("https://hub.ts.net", "win-work", true)
    ).toBe(
      "./skill-loom connect sync --hub 'https://hub.ts.net' --node 'win-work' --force"
    );
    expect(buildMcpLaunchCommand(["remote-muse", "core"], 5055, true)).toBe(
      "MY_SKILLS_MCP_DECKS='core,remote-muse' MY_SKILLS_MCP_PORT=5055 MY_SKILLS_MCP_INCLUDE_CORE=1 ./skill-loom mcp"
    );
    expect(buildMcpLaunchCommand(["$(id)"], 4041)).toBe(
      "MY_SKILLS_MCP_DECKS='$(id)' MY_SKILLS_MCP_PORT=4041 MY_SKILLS_MCP_INCLUDE_CORE=0 ./skill-loom mcp"
    );
    expect(buildMcpLaunchCommand([], 4041)).toBe(
      "MY_SKILLS_MCP_DECKS='' MY_SKILLS_MCP_PORT=4041 MY_SKILLS_MCP_INCLUDE_CORE=0 ./skill-loom mcp"
    );

    expect(
      countExposedSkills(
        SAMPLE_OVERVIEW.decks,
        new Set(["workstation", "remote-muse"])
      )
    ).toBe(3);
    expect(
      countExposedSkills(SAMPLE_OVERVIEW.decks, new Set(["remote-muse"]), {
        includeCore: true,
        coreSkills: SAMPLE_OVERVIEW.coreSkills,
      })
    ).toBe(4);
    expect(
      countExposedSkills(SAMPLE_OVERVIEW.decks, new Set(), {
        includeCore: true,
        coreSkills: SAMPLE_OVERVIEW.coreSkills,
      })
    ).toBe(0);
    expect(hubAuthLabel("tailscale-and-bearer")).toBe("Tailscale ID + Bearer");

    expect(normalizeMcpEndpoint("https://mcp.example.test")).toBe(
      "https://mcp.example.test/mcp"
    );
    expect(normalizeMcpEndpoint("https://mcp.example.test/mcp/")).toBe(
      "https://mcp.example.test/mcp"
    );
    expect(buildClientSnippet("grok", "https://mcp.example.com")).toContain(
      "https://mcp.example.com/mcp"
    );
    expect(buildClientSnippet("muse", "https://mcp.example.com/mcp")).toContain(
      "RFC 9728"
    );
    expect(
      buildClientSnippet("claude", "https://mcp.example.com/mcp")
    ).toContain('"skill-loom-remote"');
  });
});

describe("NodesPage", () => {
  test("renders empty state and populated two-plane UI with accessible semantics", async () => {
    const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: { getItem: () => '{"locale":"en"}' },
    });
    try {
      const emptyHtml = await renderNodesPage([]);
      expect(emptyHtml).toContain("No nodes registered yet");
      expect(emptyHtml).toContain('role="tablist"');
      expect(emptyHtml).toContain('aria-selected="true"');
      expect(emptyHtml).toContain("drafts/*");
      expect(emptyHtml).toContain("Always Blocked");
      expect(emptyHtml).toContain("Client Connection Snippets");
      expect(emptyHtml.indexOf("Client Connection Snippets")).toBeLessThan(
        emptyHtml.indexOf("Deck Allowlist")
      );
      expect(emptyHtml).toContain("nodes-client-tab");

      const populatedHtml = await renderNodesPage(SAMPLE_NODES);
      expect(populatedHtml).toContain("MacBook Pro");
      expect(populatedHtml).toContain("mbp-main");
      expect(populatedHtml).toContain("920eea3d");
      expect(populatedHtml).toContain("Drift (1)");
      expect(populatedHtml).toContain("Tailscale ID");
      expect(populatedHtml).toContain(
        "./skill-loom connect watch --hub &#x27;https://skill-loom.tailnet.ts.net&#x27; --node &#x27;mbp-main&#x27;"
      );
      expect(populatedHtml).toContain('role="region"');
      expect(populatedHtml).toContain('scope="col"');
      expect(populatedHtml).toContain('scope="row"');

      const originOnlyHtml = await renderNodesPage([], {
        ...SAMPLE_OVERVIEW,
        mcp: {
          ...SAMPLE_OVERVIEW.mcp,
          publicResourceUrl: "https://mcp.example.test",
        },
      });
      expect(originOnlyHtml).toContain(
        '<pre class="nodes-cmd">https://mcp.example.test/mcp</pre>'
      );

      const missingDeckHtml = await renderNodesPage(
        [{ ...SAMPLE_NODES[0]!, deck: "removed-deck" }],
        { ...SAMPLE_OVERVIEW, decks: [] }
      );
      expect(missingDeckHtml).toContain('value="removed-deck"');
      expect(missingDeckHtml).toContain("disabled");
    } finally {
      if (storage) Object.defineProperty(globalThis, "localStorage", storage);
      else Reflect.deleteProperty(globalThis, "localStorage");
    }
  });
});
