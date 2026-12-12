import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { WorkbenchMetadata } from "@shared/api-types";
import { api } from "@/api/client";
import { Message } from "./ui";

type Profile = WorkbenchMetadata["hermesProfiles"][number];
type Localize = (ja: string, en: string) => string;

export function HermesInstallTarget({
  name,
  profiles,
  l,
}: {
  name: string;
  profiles: Profile[];
  l: Localize;
}) {
  if (!profiles.length) return null;
  return (
    <div className="mt-4" role="group" aria-label="Hermes Agent">
      <h3>Hermes Agent</h3>
      {profiles.map((profile) => (
        <HermesProfileToggle
          key={`${name}/${profile.name}`}
          name={name}
          profile={profile}
          l={l}
        />
      ))}
    </div>
  );
}

function HermesProfileToggle({
  name,
  profile,
  l,
}: {
  name: string;
  profile: Profile;
  l: Localize;
}) {
  const qc = useQueryClient();
  const toggle = useMutation({
    mutationFn: async (checked: boolean) => {
      if (checked) await api.installHermesSkill(name, profile.name);
      else await api.uninstallHermesSkill(name, profile.name);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["workbench"] }),
  });
  const label =
    profile.name === "default"
      ? l("デフォルト (default)", "Default (default)")
      : profile.name;

  return (
    <div>
      <label className="nordic-projection-target">
        <span>
          {label}
          <small>
            {profile.path}/{name}
          </small>
          {toggle.isPending && (
            <small role="status">
              {toggle.variables
                ? l("インストール中…", "Installing…")
                : l("アンインストール中…", "Uninstalling…")}
            </small>
          )}
        </span>
        <input
          type="checkbox"
          role="switch"
          aria-label={`Hermes Agent: ${label}`}
          className="cursor-pointer disabled:cursor-wait disabled:opacity-50"
          checked={profile.skills.includes(name)}
          disabled={toggle.isPending}
          onChange={(event) => toggle.mutate(event.currentTarget.checked)}
        />
      </label>
      <Message text={toggle.error?.message} />
    </div>
  );
}
