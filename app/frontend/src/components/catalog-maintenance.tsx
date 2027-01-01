import { useEffect, useState, type RefObject } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { api } from "@/api/client";
import { errMessage, renderApiMessage } from "@/api/messages";
import { useT } from "@/settings/react";
import { useOptionalConfirm } from "./confirm-context";

/** 外側クリックと Esc でポップオーバー／メニューを閉じる共通フック */
export function useDismissOnOutside(
  ref: RefObject<HTMLElement | null>,
  open: boolean,
  onClose: () => void
) {
  useEffect(() => {
    if (!open) return;
    const ownDialog = ref.current?.closest("dialog") ?? null;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      const targetDialog =
        target instanceof Element ? target.closest("dialog") : null;
      if (targetDialog && targetDialog !== ownDialog) return;
      if (!ref.current?.contains(target)) onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const hasChildDialog = Array.from(
        document.querySelectorAll("dialog[open]")
      ).some((dialog) => dialog !== ownDialog);
      if (hasChildDialog) return;
      onClose();
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [ref, open, onClose]);
}

function useCatalogMaintenance(
  onChecked?: () => void,
  onNotice?: (message: string) => void
) {
  const t = useT();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const confirm = useOptionalConfirm();
  const [localNotice, setLocalNotice] = useState("");
  const report = (text: string) => {
    setLocalNotice(text);
    onNotice?.(text);
  };

  const checkCustom = useMutation({
    mutationFn: () => api.checkCustomUpdates(),
    onSuccess: (data) => {
      qc.setQueryData(["global", false], data);
      void qc.invalidateQueries({ queryKey: ["workbench"] });
      onChecked?.();
      void navigate({ to: "/global" });
    },
    onError: (err) => report(errMessage(t, err) ?? ""),
  });

  const checkExternal = useMutation({
    mutationFn: () => api.checkAllUpdates(),
    onSuccess: async (data) => {
      await qc.cancelQueries({ queryKey: ["external-sources"] });
      qc.setQueryData(["external-sources"], data);
      void qc.invalidateQueries({ queryKey: ["workbench"] });
      onChecked?.();
      void navigate({ to: "/external-sources" });
    },
    onError: (err) => report(errMessage(t, err) ?? ""),
  });

  const restoreAll = useMutation({
    mutationFn: () => api.restoreAll(true),
    onSuccess: (data) => {
      qc.setQueryData(["global", false], data);
      void qc.invalidateQueries({ queryKey: ["workbench"] });
      report(renderApiMessage(t, data.message) || t("api.updateComplete"));
    },
    onError: (err) => report(errMessage(t, err) ?? ""),
  });

  const restorePreview = useMutation({
    mutationFn: () => api.restoreAll(false),
    onSuccess: (preview) => {
      if (!confirm) {
        restoreAll.mutate();
        return;
      }
      void confirm({
        title: t("global.restoreAllConfirm"),
        body: renderApiMessage(t, preview.message) || undefined,
        confirmLabel: t("global.restoreAll"),
      }).then((ok) => {
        if (ok) restoreAll.mutate();
      });
    },
    onError: (err) => report(errMessage(t, err) ?? ""),
  });

  return {
    checkCustom,
    checkExternal,
    restorePreview,
    restoreAll,
    localNotice,
  };
}

export function CatalogMaintenanceButtons({
  onChecked,
  onNotice,
}: {
  onChecked?: () => void;
  onNotice?: (message: string) => void;
}) {
  const t = useT();
  const {
    checkCustom,
    checkExternal,
    restorePreview,
    restoreAll,
    localNotice,
  } = useCatalogMaintenance(onChecked, onNotice);
  const busy =
    checkCustom.isPending ||
    checkExternal.isPending ||
    restorePreview.isPending ||
    restoreAll.isPending;

  return (
    <>
      <button
        type="button"
        className="refined-button refined-button-secondary"
        disabled={busy}
        onClick={() => checkCustom.mutate()}
      >
        {checkCustom.isPending
          ? t("common.checking")
          : t("global.checkUpdates")}
      </button>
      <button
        type="button"
        className="refined-button refined-button-secondary"
        disabled={busy}
        onClick={() => checkExternal.mutate()}
      >
        {checkExternal.isPending
          ? t("common.checking")
          : t("global.checkExternalUpdates")}
      </button>
      <button
        type="button"
        className="refined-button refined-button-secondary"
        disabled={busy}
        onClick={() => restorePreview.mutate()}
      >
        {restorePreview.isPending || restoreAll.isPending
          ? t("common.processing")
          : t("global.restoreAll")}
      </button>
      {!onNotice && localNotice ? (
        <p className="m-0 text-xs text-[var(--muted)] [overflow-wrap:anywhere]">
          {localNotice}
        </p>
      ) : null}
    </>
  );
}
