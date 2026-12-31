import {
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";
import { errMessage } from "@/api/messages";
import { useConfirm } from "@/components/dialog";
import { Button, Message, WorkbenchShell } from "@/components/ui";
import { useT } from "@/settings/react";
import type {
  DeckSummary,
  NodeKind,
  NodeRecord,
  RemoteOverviewResponse,
} from "@shared/remote-types";
import {
  buildClientSnippet,
  buildConnectSyncCommand,
  buildConnectWatchCommand,
  buildMcpLaunchCommand,
  countExposedSkills,
  hubAuthLabel,
  NODE_KINDS,
  nodeSyncState,
  shortRevision,
  summarizeNodes,
  type RemoteClientId,
} from "./nodes-model";
import "@/styles/nodes.css";

type PlaneTab = "plane1" | "plane2";

function currentHubOrigin(): string {
  if (typeof window !== "undefined" && window.location?.origin) {
    return window.location.origin;
  }
  return "https://skill-loom.tailnet.ts.net";
}

function CopyButton({ text }: { text: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard API may be blocked in insecure contexts.
    }
  };

  return (
    <Button type="button" variant="secondary" onClick={handleCopy}>
      {copied ? t("nodes.copied") : t("nodes.copy")}
    </Button>
  );
}

function NodeStatusPill({ node }: { node: NodeRecord }) {
  const t = useT();
  const state = nodeSyncState(node);

  if (state === "error") {
    return (
      <span className="nodes-pill nodes-pill-danger">
        <span className="nodes-pill-dot" aria-hidden="true" />
        {t("nodes.status.error")}
      </span>
    );
  }
  if (state === "drift") {
    return (
      <span className="nodes-pill nodes-pill-warn">
        <span className="nodes-pill-dot" aria-hidden="true" />
        {t("nodes.status.drift", { count: node.driftSkills.length })}
      </span>
    );
  }
  if (state === "synced") {
    return (
      <span className="nodes-pill nodes-pill-ok">
        <span className="nodes-pill-dot" aria-hidden="true" />
        {t("nodes.status.synced")}
      </span>
    );
  }
  return (
    <span className="nodes-pill nodes-pill-neutral">
      <span className="nodes-pill-dot" aria-hidden="true" />
      {t("nodes.status.pending")}
    </span>
  );
}

function NodeRegisterForm({
  decks,
  busy,
  onSubmit,
}: {
  decks: readonly DeckSummary[];
  busy: boolean;
  onSubmit: (input: { name: string; kind: NodeKind; deck: string }) => void;
}) {
  const t = useT();
  const nameId = useId();
  const kindId = useId();
  const deckId = useId();
  const [name, setName] = useState("");
  const [kind, setKind] = useState<NodeKind>("local-machine");
  const [deck, setDeck] = useState(decks[0]?.name ?? "");
  const effectiveDeck = deck || decks[0]?.name || "";

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || !effectiveDeck) return;
    onSubmit({ name: name.trim(), kind, deck: effectiveDeck });
    setName("");
  };

  return (
    <form className="nodes-register-form" onSubmit={handleSubmit}>
      <div className="nodes-field">
        <label htmlFor={nameId}>{t("nodes.form.name")}</label>
        <input
          id={nameId}
          type="text"
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="mbp-main"
          className="nodes-input"
        />
      </div>
      <div className="nodes-field">
        <label htmlFor={kindId}>{t("nodes.form.kind")}</label>
        <select
          id={kindId}
          value={kind}
          onChange={(e) => setKind(e.target.value as NodeKind)}
          className="nodes-select"
        >
          {NODE_KINDS.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </div>
      <div className="nodes-field">
        <label htmlFor={deckId}>{t("nodes.form.deck")}</label>
        <select
          id={deckId}
          value={effectiveDeck}
          onChange={(e) => setDeck(e.target.value)}
          className="nodes-select"
        >
          {decks.map((d) => (
            <option key={d.name} value={d.name}>
              {d.name} ({d.skillCount})
            </option>
          ))}
        </select>
      </div>
      <div className="nodes-field">
        <span className="sr-only">{t("nodes.form.register")}</span>
      </div>
      <Button type="submit" disabled={busy || !name.trim() || !effectiveDeck}>
        {t("nodes.form.register")}
      </Button>
    </form>
  );
}

function NodeInspector({
  node,
  hubOrigin,
  busy,
  onUnregister,
}: {
  node: NodeRecord;
  hubOrigin: string;
  busy: boolean;
  onUnregister: (node: NodeRecord) => void;
}) {
  const t = useT();
  const watchCmd = buildConnectWatchCommand(hubOrigin, node.id);
  const syncCmd = buildConnectSyncCommand(hubOrigin, node.id);

  return (
    <section className="nodes-inspector" aria-label={t("nodes.inspector.aria")}>
      <div className="nodes-inspector-head">
        <div>
          <strong>{node.id}</strong>{" "}
          <span className="nodes-row-sub">
            deck={node.deck} · rev={shortRevision(node.observedRevision)} ·{" "}
            {t("nodes.inspector.applied", {
              count: node.appliedSkills.length,
            })}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <NodeStatusPill node={node} />
          <Button
            type="button"
            variant="danger"
            disabled={busy}
            onClick={() => onUnregister(node)}
          >
            {t("nodes.inspector.unregister")}
          </Button>
        </div>
      </div>

      {node.driftSkills.length > 0 ? (
        <p className="nodes-card-desc">
          {t("nodes.inspector.driftDetail", {
            skills: node.driftSkills.join(", "),
          })}
        </p>
      ) : null}

      {node.lastError ? (
        <p className="nodes-card-desc text-[var(--color-danger)]">
          {node.lastError}
        </p>
      ) : null}

      <div className="nodes-cmd-row">
        <pre className="nodes-cmd">{watchCmd}</pre>
        <CopyButton text={watchCmd} />
      </div>
      <div className="nodes-cmd-row">
        <pre className="nodes-cmd">{syncCmd}</pre>
        <CopyButton text={syncCmd} />
      </div>
    </section>
  );
}

function NodesTable({
  nodes,
  decks,
  selectedId,
  busy,
  onSelect,
  onAssignDeck,
}: {
  nodes: readonly NodeRecord[];
  decks: readonly DeckSummary[];
  selectedId: string;
  busy: boolean;
  onSelect: (id: string) => void;
  onAssignDeck: (nodeId: string, deck: string) => void;
}) {
  const t = useT();
  const captionId = useId();

  if (nodes.length === 0) {
    return <p className="nodes-card-desc">{t("nodes.empty")}</p>;
  }

  return (
    <div
      tabIndex={0}
      role="region"
      aria-labelledby={captionId}
      className="nodes-table-wrap"
    >
      <table className="nodes-table">
        <caption id={captionId} className="sr-only">
          {t("nodes.table.caption")}
        </caption>
        <thead className="nodes-thead">
          <tr>
            <th scope="col" className="nodes-th">
              {t("nodes.table.node")}
            </th>
            <th scope="col" className="nodes-th">
              {t("nodes.table.kind")}
            </th>
            <th scope="col" className="nodes-th">
              {t("nodes.table.deck")}
            </th>
            <th scope="col" className="nodes-th">
              {t("nodes.table.revision")}
            </th>
            <th scope="col" className="nodes-th">
              {t("nodes.table.status")}
            </th>
          </tr>
        </thead>
        <tbody className="nodes-tbody">
          {nodes.map((node) => {
            const isSelected = node.id === selectedId;
            return (
              <tr
                key={node.id}
                className="nodes-row"
                data-selected={isSelected}
                onClick={() => onSelect(node.id)}
              >
                <th scope="row" className="nodes-cell">
                  <button
                    type="button"
                    className="nodes-row-btn"
                    onClick={() => onSelect(node.id)}
                  >
                    <span className="nodes-row-name">{node.name}</span>
                    <span className="nodes-row-sub">
                      {node.id}
                      {node.hostname ? ` · ${node.hostname}` : ""}
                    </span>
                  </button>
                </th>
                <td className="nodes-cell" data-label={t("nodes.table.kind")}>
                  <span className="nodes-kind-chip">{node.kind}</span>
                </td>
                <td
                  className="nodes-cell"
                  data-label={t("nodes.table.deck")}
                  onClick={(e) => e.stopPropagation()}
                >
                  <select
                    aria-label={t("nodes.table.deckAria", { node: node.id })}
                    className="nodes-select"
                    disabled={busy}
                    value={node.deck}
                    onChange={(e) => onAssignDeck(node.id, e.target.value)}
                  >
                    {decks.map((deck) => (
                      <option key={deck.name} value={deck.name}>
                        {deck.name} ({deck.skillCount})
                      </option>
                    ))}
                  </select>
                </td>
                <td
                  data-label={t("nodes.table.revision")}
                  className="nodes-cell font-[family-name:var(--font-mono)] text-xs text-[var(--color-ink-2)]"
                >
                  {shortRevision(node.observedRevision)}
                </td>
                <td className="nodes-cell" data-label={t("nodes.table.status")}>
                  <NodeStatusPill node={node} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Plane1KpiGrid({
  nodes,
  overview,
}: {
  nodes: readonly NodeRecord[];
  overview: RemoteOverviewResponse | undefined;
}) {
  const t = useT();
  const summary = summarizeNodes(nodes);

  return (
    <div className="nodes-kpi-grid">
      <div className="nodes-kpi-card">
        <span className="nodes-kpi-label">{t("nodes.kpi.registered")}</span>
        <span className="nodes-kpi-value">{summary.total}</span>
        <span className="nodes-kpi-sub">
          {t("nodes.kpi.registeredSub", {
            local: summary.localCount,
            remote: summary.remoteCount,
          })}
        </span>
      </div>
      <div className="nodes-kpi-card">
        <span className="nodes-kpi-label">{t("nodes.kpi.inSync")}</span>
        <span className="nodes-kpi-value">
          {summary.synced} / {summary.total}
        </span>
        <span className="nodes-kpi-sub">{t("nodes.kpi.verifiedSub")}</span>
      </div>
      <div className="nodes-kpi-card">
        <span className="nodes-kpi-label">{t("nodes.kpi.drift")}</span>
        <span
          className={`nodes-kpi-value ${summary.drifted > 0 ? "warn" : ""}`}
        >
          {summary.drifted}
        </span>
        <span className="nodes-kpi-sub">
          {summary.firstDriftedLabel ?? t("nodes.kpi.noDrift")}
        </span>
      </div>
      <div className="nodes-kpi-card">
        <span className="nodes-kpi-label">{t("nodes.kpi.guard")}</span>
        <span className="nodes-kpi-value compact">
          {overview ? hubAuthLabel(overview.hubAuthMode) : "—"}
        </span>
        <span className="nodes-kpi-sub">{t("nodes.kpi.guardSub")}</span>
      </div>
    </div>
  );
}

function Plane1CardHeader({
  showRegister,
  onToggleRegister,
}: {
  showRegister: boolean;
  onToggleRegister: () => void;
}) {
  const t = useT();
  return (
    <div className="nodes-card-head">
      <div>
        <h2 className="nodes-card-title">{t("nodes.plane1.heading")}</h2>
        <p className="nodes-card-desc">{t("nodes.plane1.desc")}</p>
      </div>
      <div className="flex items-center gap-2">
        <span className="nodes-pill nodes-pill-ok">
          <span className="nodes-pill-dot" aria-hidden="true" />
          {t("nodes.plane1.sseLive")}
        </span>
        <Button type="button" variant="secondary" onClick={onToggleRegister}>
          {showRegister ? t("common.cancel") : t("nodes.form.open")}
        </Button>
      </div>
    </div>
  );
}

function Plane1NodesPanel({
  nodes,
  overview,
  hubOrigin,
  busy,
  selectedId,
  onSelect,
  onRegister,
  onAssignDeck,
  onUnregister,
}: {
  nodes: readonly NodeRecord[];
  overview: RemoteOverviewResponse | undefined;
  hubOrigin: string;
  busy: boolean;
  selectedId: string;
  onSelect: (id: string) => void;
  onRegister: (input: { name: string; kind: NodeKind; deck: string }) => void;
  onAssignDeck: (nodeId: string, deck: string) => void;
  onUnregister: (node: NodeRecord) => void;
}) {
  const [showRegister, setShowRegister] = useState(false);
  const decks = overview?.decks ?? [];
  const activeNode = nodes.find((n) => n.id === selectedId) ?? nodes[0] ?? null;

  return (
    <div className="nodes-panel-body">
      <Plane1KpiGrid nodes={nodes} overview={overview} />

      <section className="nodes-card">
        <Plane1CardHeader
          showRegister={showRegister}
          onToggleRegister={() => setShowRegister((prev) => !prev)}
        />

        {showRegister ? (
          <NodeRegisterForm
            decks={decks}
            busy={busy}
            onSubmit={(input) => {
              onRegister(input);
              setShowRegister(false);
            }}
          />
        ) : null}

        <NodesTable
          nodes={nodes}
          decks={decks}
          selectedId={activeNode?.id ?? ""}
          busy={busy}
          onSelect={onSelect}
          onAssignDeck={onAssignDeck}
        />

        {activeNode ? (
          <NodeInspector
            node={activeNode}
            hubOrigin={hubOrigin}
            busy={busy}
            onUnregister={onUnregister}
          />
        ) : null}
      </section>
    </div>
  );
}

function Plane2RemoteMcpPanel({
  overview,
}: {
  overview: RemoteOverviewResponse | undefined;
}) {
  const t = useT();
  const [selectedOverride, setSelectedOverride] = useState<string[] | null>(
    null
  );
  const [activeClient, setActiveClient] = useState<RemoteClientId>("grok");

  const decks = overview?.decks ?? [];
  const selectedList = selectedOverride ?? overview?.mcp.allowedDecks ?? [];
  const selectedSet = new Set(selectedList);
  const exposedSkills = countExposedSkills(decks, selectedSet);
  const mcpPort = overview?.mcp.port ?? 4041;
  const mcpEndpoint =
    overview?.mcp.publicResourceUrl ?? `https://mcp.example.com/mcp`;
  const launchCmd = buildMcpLaunchCommand(selectedList, mcpPort);
  const snippet = buildClientSnippet(activeClient, mcpEndpoint);

  const toggleDeck = (name: string) => {
    const next = new Set(selectedList);
    if (next.has(name)) next.delete(name);
    else next.add(name);
    setSelectedOverride([...next].sort());
  };

  return (
    <div className="nodes-panel-body">
      <div className="nodes-kpi-grid cols-3">
        <div className="nodes-kpi-card">
          <span className="nodes-kpi-label">{t("nodes.mcp.surface")}</span>
          <span className="nodes-kpi-value ok compact">
            Read-Only (:{mcpPort})
          </span>
          <span className="nodes-kpi-sub">MCP Tools · SEP-2640 · REST /v1</span>
        </div>
        <div className="nodes-kpi-card">
          <span className="nodes-kpi-label">{t("nodes.mcp.exposed")}</span>
          <span className="nodes-kpi-value">{exposedSkills}</span>
          <span className="nodes-kpi-sub">
            {t("nodes.mcp.exposedDecks", { count: selectedSet.size })}
          </span>
        </div>
        <div className="nodes-kpi-card">
          <span className="nodes-kpi-label">{t("nodes.mcp.auth")}</span>
          <span className="nodes-kpi-value compact">
            {overview?.mcp.authMode ?? "none (fail-closed)"}
          </span>
          <span className="nodes-kpi-sub">RFC 9728 · scope skills:read</span>
        </div>
      </div>

      <section className="nodes-card">
        <div className="nodes-card-head">
          <div>
            <h2 className="nodes-card-title">{t("nodes.mcp.allowHeading")}</h2>
            <p className="nodes-card-desc">{t("nodes.mcp.allowDesc")}</p>
          </div>
          <span className="nodes-pill nodes-pill-ok">
            <span className="nodes-pill-dot" aria-hidden="true" />
            Fail-Closed
          </span>
        </div>

        <div className="nodes-allow-list">
          {decks.map((deck) => {
            const enabled = selectedSet.has(deck.name);
            return (
              <div key={deck.name} className="nodes-allow-row">
                <div>
                  <span className="nodes-row-name font-[family-name:var(--font-mono)] text-xs">
                    {deck.name} ({deck.skillCount})
                  </span>
                  {deck.description ? (
                    <span className="nodes-card-desc">{deck.description}</span>
                  ) : null}
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={enabled}
                  aria-label={t("nodes.mcp.toggleDeck", { deck: deck.name })}
                  className="nodes-switch"
                  onClick={() => toggleDeck(deck.name)}
                />
              </div>
            );
          })}
          <div className="nodes-allow-row locked">
            <div>
              <span className="nodes-row-name font-[family-name:var(--font-mono)] text-xs">
                drafts/*
              </span>
              <span className="nodes-card-desc">
                {t("nodes.mcp.draftsBlocked")}
              </span>
            </div>
            <span className="nodes-pill nodes-pill-danger">
              {t("nodes.mcp.alwaysBlocked")}
            </span>
          </div>
        </div>

        <div className="nodes-cmd-row">
          <pre className="nodes-cmd">{launchCmd}</pre>
          <CopyButton text={launchCmd} />
        </div>

        <div className="nodes-surface-grid">
          <div className="nodes-surface-card">
            <div className="nodes-surface-title">
              <span>MCP Tools</span>
              <span className="nodes-pill nodes-pill-ok">5 RO</span>
            </div>
            <div className="nodes-surface-body font-[family-name:var(--font-mono)]">
              list_decks · list_skills · search_skills · get_skill ·
              get_skill_file
            </div>
          </div>
          <div className="nodes-surface-card">
            <div className="nodes-surface-title">
              <span>SEP-2640</span>
              <span className="nodes-pill nodes-pill-ok">SHA-256</span>
            </div>
            <div className="nodes-surface-body">{t("nodes.mcp.sepDesc")}</div>
          </div>
          <div className="nodes-surface-card">
            <div className="nodes-surface-title">
              <span>REST /v1/*</span>
              <span className="nodes-pill nodes-pill-ok">no-store</span>
            </div>
            <div className="nodes-surface-body">{t("nodes.mcp.restDesc")}</div>
          </div>
        </div>
      </section>

      <section className="nodes-card">
        <div className="nodes-card-head">
          <div>
            <h2 className="nodes-card-title">
              {t("nodes.mcp.snippetsHeading")}
            </h2>
            <p className="nodes-card-desc">{t("nodes.mcp.snippetsDesc")}</p>
          </div>
          <div className="flex items-center gap-2">
            <div className="nodes-client-pills">
              {(
                [
                  ["grok", "Grok Bot"],
                  ["muse", "Meta Muse"],
                  ["claude", "Claude Code"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={activeClient === id}
                  className="nodes-client-pill"
                  onClick={() => setActiveClient(id)}
                >
                  {label}
                </button>
              ))}
            </div>
            <CopyButton text={snippet} />
          </div>
        </div>
        <pre className="nodes-pre">{snippet}</pre>
      </section>
    </div>
  );
}

type FeedbackBanner = { tone: "ok" | "error"; text: string };

function NodesFeedback({
  feedback,
  queryError,
}: {
  feedback: FeedbackBanner | null;
  queryError: unknown;
}) {
  const t = useT();
  const errorText =
    feedback?.tone === "error"
      ? feedback.text
      : queryError
        ? (errMessage(t, queryError) ?? t("error.fallback"))
        : null;

  return (
    <>
      {feedback?.tone === "ok" ? <Message text={feedback.text} /> : null}
      {errorText ? (
        <div
          role="alert"
          className="rounded-[var(--radius-md)] border border-[var(--color-danger)] bg-[var(--color-danger-soft)] px-3.5 py-2.5 text-sm text-[var(--color-danger)]"
        >
          {errorText}
        </div>
      ) : null}
    </>
  );
}

function nextPlaneFromKey(key: string, current: PlaneTab): PlaneTab | null {
  if (key === "Home") return "plane1";
  if (key === "End") return "plane2";
  if (key === "ArrowLeft" || key === "ArrowRight") {
    return current === "plane1" ? "plane2" : "plane1";
  }
  return null;
}

function PlaneTabBar({
  activeTab,
  nodeCount,
  plane1TabId,
  plane2TabId,
  onChange,
}: {
  activeTab: PlaneTab;
  nodeCount: number;
  plane1TabId: string;
  plane2TabId: string;
  onChange: (next: PlaneTab) => void;
}) {
  const t = useT();
  const plane1Ref = useRef<HTMLButtonElement>(null);
  const plane2Ref = useRef<HTMLButtonElement>(null);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = nextPlaneFromKey(event.key, activeTab);
    if (!next) return;
    event.preventDefault();
    onChange(next);
    const target = next === "plane1" ? plane1Ref.current : plane2Ref.current;
    target?.focus();
  };

  return (
    <div
      role="tablist"
      aria-label={t("nodes.tabs.aria")}
      className="nodes-tablist"
      onKeyDown={handleKeyDown}
    >
      <button
        ref={plane1Ref}
        type="button"
        role="tab"
        id={plane1TabId}
        aria-selected={activeTab === "plane1"}
        tabIndex={activeTab === "plane1" ? 0 : -1}
        className="nodes-tab"
        onClick={() => onChange("plane1")}
      >
        {t("nodes.tabs.plane1")}
        <span className="nodes-pill nodes-pill-neutral">{nodeCount}</span>
      </button>
      <button
        ref={plane2Ref}
        type="button"
        role="tab"
        id={plane2TabId}
        aria-selected={activeTab === "plane2"}
        tabIndex={activeTab === "plane2" ? 0 : -1}
        className="nodes-tab"
        onClick={() => onChange("plane2")}
      >
        {t("nodes.tabs.plane2")}
        <span className="nodes-pill nodes-pill-ok">RO</span>
      </button>
    </div>
  );
}

function useNodesMutations(
  selectedNodeId: string,
  setSelectedNodeId: (id: string) => void,
  setFeedback: (banner: FeedbackBanner | null) => void
) {
  const t = useT();
  const qc = useQueryClient();
  const refreshNodes = () => void qc.invalidateQueries({ queryKey: ["nodes"] });
  const reportError = (err: unknown) =>
    setFeedback({
      tone: "error",
      text: errMessage(t, err) ?? t("error.fallback"),
    });

  const register = useMutation({
    mutationFn: api.registerNode,
    onSuccess: (created) => {
      setSelectedNodeId(created.id);
      setFeedback({
        tone: "ok",
        text: t("nodes.feedback.registered", { node: created.id }),
      });
      refreshNodes();
    },
    onError: reportError,
  });

  const assignDeck = useMutation({
    mutationFn: ({ nodeId, deck }: { nodeId: string; deck: string }) =>
      api.assignNodeDeck(nodeId, deck),
    onSuccess: (updated) => {
      setFeedback({
        tone: "ok",
        text: t("nodes.feedback.deckUpdated", {
          node: updated.id,
          deck: updated.deck,
        }),
      });
      refreshNodes();
    },
    onError: reportError,
  });

  const unregister = useMutation({
    mutationFn: (nodeId: string) => api.unregisterNode(nodeId),
    onSuccess: ({ removed }) => {
      if (selectedNodeId === removed) setSelectedNodeId("");
      setFeedback({
        tone: "ok",
        text: t("nodes.feedback.unregistered", { node: removed }),
      });
      refreshNodes();
    },
    onError: reportError,
  });

  return {
    register,
    assignDeck,
    unregister,
    busy: register.isPending || assignDeck.isPending || unregister.isPending,
  };
}

export function NodesPage() {
  const t = useT();
  const confirm = useConfirm();
  const plane1TabId = useId();
  const plane2TabId = useId();
  const [activeTab, setActiveTab] = useState<PlaneTab>("plane1");
  const [selectedNodeId, setSelectedNodeId] = useState("");
  const [feedback, setFeedback] = useState<FeedbackBanner | null>(null);

  const nodesQuery = useQuery({ queryKey: ["nodes"], queryFn: api.nodes });
  const overviewQuery = useQuery({
    queryKey: ["remote-overview"],
    queryFn: api.remoteOverview,
  });
  const mutations = useNodesMutations(
    selectedNodeId,
    setSelectedNodeId,
    setFeedback
  );

  const handleUnregister = async (node: NodeRecord) => {
    const ok = await confirm({
      title: t("nodes.confirm.unregisterTitle", { node: node.id }),
      body: t("nodes.confirm.unregisterBody"),
      confirmLabel: t("nodes.inspector.unregister"),
      tone: "danger",
    });
    if (ok) mutations.unregister.mutate(node.id);
  };

  const nodes = nodesQuery.data?.nodes ?? [];
  const overview = overviewQuery.data;
  const projectDecks = (overview?.decks ?? [])
    .filter((d) => d.kind === "project")
    .map((d) => d.name);

  return (
    <WorkbenchShell
      current="nodes"
      title={t("nodes.title")}
      sub={t("nodes.subtitle")}
      decks={projectDecks}
    >
      <div className="nodes-page">
        <NodesFeedback feedback={feedback} queryError={nodesQuery.error} />
        <PlaneTabBar
          activeTab={activeTab}
          nodeCount={nodes.length}
          plane1TabId={plane1TabId}
          plane2TabId={plane2TabId}
          onChange={setActiveTab}
        />

        <div
          role="tabpanel"
          aria-labelledby={plane1TabId}
          hidden={activeTab !== "plane1"}
        >
          <Plane1NodesPanel
            nodes={nodes}
            overview={overview}
            hubOrigin={currentHubOrigin()}
            busy={mutations.busy}
            selectedId={selectedNodeId}
            onSelect={setSelectedNodeId}
            onRegister={(input) => mutations.register.mutate(input)}
            onAssignDeck={(nodeId, deck) =>
              mutations.assignDeck.mutate({ nodeId, deck })
            }
            onUnregister={handleUnregister}
          />
        </div>

        <div
          role="tabpanel"
          aria-labelledby={plane2TabId}
          hidden={activeTab !== "plane2"}
        >
          <Plane2RemoteMcpPanel overview={overview} />
        </div>
      </div>
    </WorkbenchShell>
  );
}
