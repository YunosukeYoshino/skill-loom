import { useId, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui";
import { useT } from "@/settings/react";
import type {
  DeckSummary,
  NodeKind,
  NodeRecord,
  RemoteOverviewResponse,
} from "@shared/remote-types";
import {
  buildConnectSyncCommand,
  buildConnectWatchCommand,
  deckRevisionMap,
  hubAuthLabel,
  NODE_KINDS,
  shortRevision,
  summarizeNodes,
} from "./nodes-model";
import { CopyButton, NodeStatusPill } from "./nodes-shared";

function NodeRegisterForm({
  decks,
  busy,
  onSubmit,
}: {
  decks: readonly DeckSummary[];
  busy: boolean;
  onSubmit: (input: {
    name: string;
    kind: NodeKind;
    deck: string;
  }) => Promise<unknown>;
}) {
  const t = useT();
  const nameId = useId();
  const kindId = useId();
  const deckId = useId();
  const [name, setName] = useState("");
  const [kind, setKind] = useState<NodeKind>("local-machine");
  const [deck, setDeck] = useState(decks[0]?.name ?? "");
  const effectiveDeck = deck || decks[0]?.name || "";

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || !effectiveDeck) return;
    try {
      await onSubmit({ name: name.trim(), kind, deck: effectiveDeck });
      setName("");
    } catch {
      // Keep user inputs intact so failed registration can be corrected and retried.
    }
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
          disabled={decks.length === 0}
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
  desiredRevision,
  hubOrigin,
  busy,
  onUnregister,
}: {
  node: NodeRecord;
  desiredRevision?: string;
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
          <NodeStatusPill node={node} desiredRevision={desiredRevision} />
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

function NodeDeckSelect({
  node,
  decks,
  busy,
  onAssignDeck,
}: {
  node: NodeRecord;
  decks: readonly DeckSummary[];
  busy: boolean;
  onAssignDeck: (nodeId: string, deck: string) => void;
}) {
  const t = useT();
  const hasCurrentDeck = decks.some((deck) => deck.name === node.deck);

  return (
    <select
      aria-label={t("nodes.table.deckAria", { node: node.id })}
      className="nodes-select"
      disabled={busy || decks.length === 0}
      value={node.deck}
      onChange={(e) => onAssignDeck(node.id, e.target.value)}
    >
      {!hasCurrentDeck ? <option value={node.deck}>{node.deck}</option> : null}
      {decks.map((deck) => (
        <option key={deck.name} value={deck.name}>
          {deck.name} ({deck.skillCount})
        </option>
      ))}
    </select>
  );
}

function NodesTable({
  nodes,
  decks,
  desiredRevisions,
  selectedId,
  busy,
  onSelect,
  onAssignDeck,
}: {
  nodes: readonly NodeRecord[];
  decks: readonly DeckSummary[];
  desiredRevisions: ReadonlyMap<string, string>;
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
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelect(node.id);
                    }}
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
                  <NodeDeckSelect
                    node={node}
                    decks={decks}
                    busy={busy}
                    onAssignDeck={onAssignDeck}
                  />
                </td>
                <td
                  data-label={t("nodes.table.revision")}
                  className="nodes-cell font-[family-name:var(--font-mono)] text-xs text-[var(--color-ink-2)]"
                >
                  {shortRevision(node.observedRevision)}
                </td>
                <td className="nodes-cell" data-label={t("nodes.table.status")}>
                  <NodeStatusPill
                    node={node}
                    desiredRevision={desiredRevisions.get(node.deck)}
                  />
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
  desiredRevisions,
}: {
  nodes: readonly NodeRecord[];
  overview: RemoteOverviewResponse | undefined;
  desiredRevisions: ReadonlyMap<string, string>;
}) {
  const t = useT();
  const summary = summarizeNodes(nodes, desiredRevisions);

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
  busy,
  onToggleRegister,
}: {
  showRegister: boolean;
  busy: boolean;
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
        <Button
          type="button"
          variant="secondary"
          disabled={busy}
          onClick={onToggleRegister}
        >
          {showRegister ? t("common.cancel") : t("nodes.form.open")}
        </Button>
      </div>
    </div>
  );
}

export function Plane1NodesPanel({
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
  onRegister: (input: {
    name: string;
    kind: NodeKind;
    deck: string;
  }) => Promise<unknown>;
  onAssignDeck: (nodeId: string, deck: string) => void;
  onUnregister: (node: NodeRecord) => void;
}) {
  const [showRegister, setShowRegister] = useState(false);
  const formSessionRef = useRef(0);
  const decks = overview?.decks ?? [];
  const desiredRevisions = deckRevisionMap(decks);
  const activeNode = nodes.find((n) => n.id === selectedId) ?? nodes[0] ?? null;

  const toggleRegister = () => {
    formSessionRef.current += 1;
    setShowRegister((prev) => !prev);
  };

  return (
    <div className="nodes-panel-body">
      <Plane1KpiGrid
        nodes={nodes}
        overview={overview}
        desiredRevisions={desiredRevisions}
      />

      <section className="nodes-card">
        <Plane1CardHeader
          showRegister={showRegister}
          busy={busy}
          onToggleRegister={toggleRegister}
        />

        {showRegister ? (
          <NodeRegisterForm
            decks={decks}
            busy={busy}
            onSubmit={async (input) => {
              const session = formSessionRef.current;
              await onRegister(input);
              if (formSessionRef.current === session) setShowRegister(false);
            }}
          />
        ) : null}

        <NodesTable
          nodes={nodes}
          decks={decks}
          desiredRevisions={desiredRevisions}
          selectedId={activeNode?.id ?? ""}
          busy={busy}
          onSelect={onSelect}
          onAssignDeck={onAssignDeck}
        />

        {activeNode ? (
          <NodeInspector
            node={activeNode}
            desiredRevision={desiredRevisions.get(activeNode.deck)}
            hubOrigin={hubOrigin}
            busy={busy}
            onUnregister={onUnregister}
          />
        ) : null}
      </section>
    </div>
  );
}
