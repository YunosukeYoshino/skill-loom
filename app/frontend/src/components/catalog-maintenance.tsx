import {
  useEffect,
  useState,
  useSyncExternalStore,
  type RefObject,
} from "react";
import {
  useIsMutating,
  useMutation,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { useNavigate, useRouter } from "@tanstack/react-router";
import type { GlobalPayload } from "@shared/api-types";
import { api } from "@/api/client";
import { applyErrorBody, errMessage, renderApiMessage } from "@/api/messages";
import { useT } from "@/settings/react";
import { useOptionalConfirm } from "./confirm-context";

const MAINTENANCE_RESTORE_KEY = ["catalog-maintenance", "restore"] as const;
const MAINTENANCE_CHECK_CUSTOM_KEY = [
  "catalog-maintenance",
  "check-custom",
] as const;
const MAINTENANCE_CHECK_EXTERNAL_KEY = [
  "catalog-maintenance",
  "check-external",
] as const;

export function useRestoreAllMutating() {
  return useIsMutating({ mutationKey: MAINTENANCE_RESTORE_KEY }) > 0;
}

let sidebarNotice = "";
const noticeListeners = new Set<() => void>();

export function setSidebarMaintenanceNotice(message: string) {
  if (sidebarNotice === message) return;
  sidebarNotice = message;
  for (const listener of noticeListeners) listener();
}

export function useSidebarMaintenanceNotice() {
  return useSyncExternalStore(
    (listener) => {
      noticeListeners.add(listener);
      return () => {
        noticeListeners.delete(listener);
      };
    },
    () => sidebarNotice,
    () => sidebarNotice
  );
}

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

function invalidateRestoredQueries(qc: QueryClient) {
  for (const queryKey of [
    ["workbench"],
    ["external-sources"],
    ["external-source"],
  ]) {
    void qc.invalidateQueries({ queryKey });
  }
}

function useCatalogMaintenance(
  onChecked?: () => void,
  onNotice?: (message: string) => void
) {
  const t = useT();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const router = useRouter();
  const confirm = useOptionalConfirm();
  const [localNotice, setLocalNotice] = useState("");
  const report = (text: string) => {
    setLocalNotice(text);
    onNotice?.(text);
  };

  const checkCustom = useMutation({
    mutationKey: MAINTENANCE_CHECK_CUSTOM_KEY,
    mutationFn: () => api.checkCustomUpdates(),
    onMutate: () => {
      report("");
      return { startedAt: router.latestLocation.href };
    },
    onSuccess: (data, _vars, ctx) => {
      qc.setQueryData(["global", false], data);
      void qc.invalidateQueries({ queryKey: ["workbench"] });
      onChecked?.();
      if (router.latestLocation.href === ctx?.startedAt) {
        void navigate({ to: "/global" });
      }
    },
    onError: (err) => report(errMessage(t, err) ?? ""),
  });

  const checkExternal = useMutation({
    mutationKey: MAINTENANCE_CHECK_EXTERNAL_KEY,
    mutationFn: () => api.checkAllUpdates(),
    onMutate: () => {
      report("");
      return { startedAt: router.latestLocation.href };
    },
    onSuccess: async (data, _vars, ctx) => {
      await qc.cancelQueries({ queryKey: ["external-sources"] });
      qc.setQueryData(["external-sources"], data);
      if (data.checkAll?.status !== "running") {
        void qc.invalidateQueries({ queryKey: ["external-source"] });
      }
      void qc.invalidateQueries({ queryKey: ["workbench"] });
      onChecked?.();
      if (router.latestLocation.href === ctx?.startedAt) {
        void navigate({ to: "/external-sources" });
      }
    },
    onError: (err) => report(errMessage(t, err) ?? ""),
  });

  const restoreAll = useMutation({
    mutationKey: MAINTENANCE_RESTORE_KEY,
    mutationFn: () => api.restoreAll(true),
    onSuccess: (data) => {
      qc.setQueryData(["global", false], { ...data, message: undefined });
      invalidateRestoredQueries(qc);
      report(renderApiMessage(t, data.message) || t("api.updateComplete"));
    },
    onError: (err) => {
      applyErrorBody<GlobalPayload>(err, (body) =>
        qc.setQueryData(["global", false], { ...body, message: undefined })
      );
      invalidateRestoredQueries(qc);
      report(errMessage(t, err) ?? "");
    },
  });

  const restorePreview = useMutation({
    mutationKey: MAINTENANCE_RESTORE_KEY,
    mutationFn: () => api.restoreAll(false),
    onMutate: () => {
      report("");
    },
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
  const customPending =
    checkCustom.isPending ||
    useIsMutating({ mutationKey: MAINTENANCE_CHECK_CUSTOM_KEY }) > 0;
  const externalPending =
    checkExternal.isPending ||
    useIsMutating({ mutationKey: MAINTENANCE_CHECK_EXTERNAL_KEY }) > 0;
  const restorePending =
    restorePreview.isPending || restoreAll.isPending || useRestoreAllMutating();
  const busy = customPending || externalPending || restorePending;

  return (
    <>
      <button
        type="button"
        className="refined-button refined-button-secondary"
        disabled={busy}
        onClick={() => checkCustom.mutate()}
      >
        {customPending ? t("common.checking") : t("global.checkUpdates")}
      </button>
      <button
        type="button"
        className="refined-button refined-button-secondary"
        disabled={busy}
        onClick={() => checkExternal.mutate()}
      >
        {externalPending
          ? t("common.checking")
          : t("global.checkExternalUpdates")}
      </button>
      <button
        type="button"
        className="refined-button refined-button-secondary"
        disabled={busy}
        onClick={() => restorePreview.mutate()}
      >
        {restorePending ? t("common.processing") : t("global.restoreAll")}
      </button>
      {!onNotice && localNotice ? (
        <p className="m-0 text-xs text-[var(--muted)] [overflow-wrap:anywhere]">
          {localNotice}
        </p>
      ) : null}
    </>
  );
}
