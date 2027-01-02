import { createContext, useContext, type ReactNode } from "react";

export type ConfirmDetail = { label: string; value: ReactNode };

export type ConfirmOptions = {
  title: string;
  body?: ReactNode;
  /** 何が・いくつ・どう戻せるか を key/value で示す */
  details?: ConfirmDetail[];
  confirmLabel: string;
  cancelLabel?: string;
  tone?: "danger" | "default";
};

export type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

export const ConfirmContext = createContext<ConfirmFn | null>(null);

/** window.confirm() の置き換え。`if (!(await confirm({...}))) return;` で使う。 */
export function useConfirm() {
  const ctx = useContext(ConfirmContext);
  if (!ctx) throw new Error("useConfirm outside ConfirmProvider");
  return ctx;
}

export function useOptionalConfirm() {
  return useContext(ConfirmContext);
}
