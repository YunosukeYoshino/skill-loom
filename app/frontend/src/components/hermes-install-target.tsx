import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { WorkbenchMetadata } from "@shared/api-types";
import { api } from "@/api/client";
import { Button, Message } from "./ui";

export function HermesInstallTarget({
  name,
  profiles,
  l,
}: {
  name: string;
  profiles: WorkbenchMetadata["hermesProfiles"];
  l: (ja: string, en: string) => string;
}) {
  const [profile, setProfile] = useState("default");
  const qc = useQueryClient();
  const install = useMutation({
    mutationFn: (target: string) => api.installHermesSkill(name, target),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["workbench"] }),
  });
  const target = profiles.find((item) => item.name === profile) ?? profiles[0];
  if (!target) return null;
  const installed =
    target.skills.includes(name) ||
    (install.isSuccess && install.variables === target.name);

  return (
    <div className="mt-4 grid gap-2">
      <label className="grid gap-1 text-xs">
        {l("Hermes Agent プロファイル", "Hermes Agent profile")}
        <select
          className="rounded border border-[var(--border)] px-2 py-1"
          value={target.name}
          disabled={install.isPending}
          onChange={(event) => {
            setProfile(event.target.value);
            install.reset();
          }}
        >
          {profiles.map(({ name }) => (
            <option key={name} value={name}>
              {name === "default"
                ? l("デフォルト (default)", "Default (default)")
                : name}
            </option>
          ))}
        </select>
      </label>
      <small className="mono [overflow-wrap:anywhere]">
        {target.path}/{name}
      </small>
      <Button
        disabled={installed || install.isPending}
        onClick={() => install.mutate(target.name)}
      >
        {installed
          ? l("インストール済み", "Installed")
          : l("Hermes Agent にインストール", "Install to Hermes Agent")}
      </Button>
      <Message text={install.error?.message} />
    </div>
  );
}
