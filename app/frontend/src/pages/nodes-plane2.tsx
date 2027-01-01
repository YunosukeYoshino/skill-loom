import { useState } from "react";
import { useT } from "@/settings/react";
import type { RemoteOverviewResponse } from "@shared/remote-types";
import {
  buildClientSnippet,
  buildMcpLaunchCommand,
  countExposedSkills,
  type RemoteClientId,
} from "./nodes-model";
import { CopyButton } from "./nodes-shared";

const CLIENT_OPTIONS: readonly [RemoteClientId, string][] = [
  ["grok", "Grok Bot"],
  ["muse", "Meta Muse"],
  ["claude", "Claude Code"],
];

export function Plane2RemoteMcpPanel({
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
  const exposedSkills = countExposedSkills(decks, selectedSet, {
    includeCore: overview?.mcp.includeCore,
    coreSkills: overview?.coreSkills,
  });
  const mcpPort = overview?.mcp.port ?? 4041;
  const mcpEndpoint =
    overview?.mcp.publicResourceUrl ?? "https://mcp.example.com/mcp";
  const launchCmd = buildMcpLaunchCommand(
    selectedList,
    mcpPort,
    overview?.mcp.includeCore ?? false
  );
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
              {CLIENT_OPTIONS.map(([id, label]) => (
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
