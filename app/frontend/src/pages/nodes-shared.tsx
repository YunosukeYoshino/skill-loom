import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui";
import { useT } from "@/settings/react";
import type { NodeRecord } from "@shared/remote-types";
import { nodeSyncState } from "./nodes-model";

export function CopyButton({ text }: { text: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = async () => {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        setCopied(false);
        timerRef.current = null;
      }, 1600);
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

export function NodeStatusPill({
  node,
  desiredRevision,
}: {
  node: NodeRecord;
  desiredRevision?: string;
}) {
  const t = useT();
  const state = nodeSyncState(node, desiredRevision);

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
