import { useId, useRef, useState, type KeyboardEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";
import { errMessage } from "@/api/messages";
import { useConfirm } from "@/components/dialog";
import { Message, WorkbenchShell } from "@/components/ui";
import { useT } from "@/settings/react";
import type { NodeRecord } from "@shared/remote-types";
import { Plane1NodesPanel } from "./nodes-plane1";
import { Plane2RemoteMcpPanel } from "./nodes-plane2";
import "@/styles/nodes.css";

type PlaneTab = "plane1" | "plane2";
type FeedbackBanner = { tone: "ok" | "error"; text: string };

function currentHubOrigin(): string {
  if (typeof window !== "undefined" && window.location?.origin) {
    return window.location.origin;
  }
  return "https://skill-loom.tailnet.ts.net";
}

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

  const isBrowser = typeof window !== "undefined";
  const nodesQuery = useQuery({
    queryKey: ["nodes"],
    queryFn: api.nodes,
    refetchInterval: isBrowser ? 5_000 : false,
  });
  const overviewQuery = useQuery({
    queryKey: ["remote-overview"],
    queryFn: api.remoteOverview,
    refetchInterval: isBrowser ? 15_000 : false,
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
        <NodesFeedback
          feedback={feedback}
          queryError={nodesQuery.error ?? overviewQuery.error}
        />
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
            onRegister={(input) => mutations.register.mutateAsync(input)}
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
