import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { WorkbenchMetadata } from "@shared/api-types";
import { api } from "@/api/client";
import { useConfirm } from "./dialog";
import { Button, Message } from "./ui";

type Profile = WorkbenchMetadata["hermesProfiles"][number];
type Localize = (ja: string, en: string) => string;

function profileLabel(name: string, l: Localize): string {
  return name === "default"
    ? l("デフォルト (default)", "Default (default)")
    : name;
}

export function HermesBulkSync({
  profiles,
  l,
}: {
  profiles?: Profile[];
  l: Localize;
}) {
  if (!profiles?.length) return null;
  return (
    <details className="flex-none border-b border-[var(--border)] bg-[var(--color-paper-2)] px-5 py-2 text-xs">
      <summary className="cursor-pointer">
        {l("Hermes Agent 一括反映", "Hermes Agent bulk sync")}
      </summary>
      <div className="mt-2 grid gap-2">
        {profiles.map((profile) => (
          <HermesBulkProfile key={profile.name} profile={profile} l={l} />
        ))}
      </div>
    </details>
  );
}

function HermesBulkProfile({ profile, l }: { profile: Profile; l: Localize }) {
  const confirm = useConfirm();
  const qc = useQueryClient();
  const label = profileLabel(profile.name, l);
  const action = l(
    "グローバルのActiveを全部入れる",
    "Install all Global Active skills"
  );
  const sync = useMutation({
    mutationFn: async () => {
      const preview = await api.previewHermesSync(profile.name);
      const details = [
        { label: l("追加", "To add"), names: preview.add },
        {
          label: l("インストール不可", "Not installable"),
          names: preview.notInstallable,
        },
        { label: l("除外", "Excluded"), names: preview.excluded },
        { label: l("削除", "To remove"), names: preview.remove },
        {
          label: l("既存・変更なし", "Existing, unchanged"),
          names: preview.skipped,
        },
      ].map(({ label, names }) => ({
        label: `${label} (${names.length})`,
        value: (
          <span className="[overflow-wrap:anywhere]">
            {names.join(", ") || "—"}
          </span>
        ),
      }));
      const accepted = await confirm({
        title: `Hermes Agent: ${label}`,
        details,
        confirmLabel: l("反映する", "Apply to profile"),
      });
      if (accepted) return api.applyHermesSync(profile.name, preview.token);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["workbench"] }),
  });
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <strong>{label}</strong>
        <span className="text-[var(--muted)]">
          {l(
            `除外 ${profile.excluded.length} 件`,
            `${profile.excluded.length} excluded`
          )}
        </span>
        <Button
          aria-label={`${action}: ${label}`}
          disabled={sync.isPending}
          onClick={() => sync.mutate()}
        >
          {sync.isPending ? l("処理中…", "Working…") : action}
        </Button>
      </div>
      <Message text={sync.error?.message} />
      {sync.data && (
        <div role="status">
          {l(
            `${sync.data.added.length} 件追加、${sync.data.removed.length} 件削除`,
            `Added ${sync.data.added.length}, removed ${sync.data.removed.length}.`
          )}
          {sync.data.errors.map(({ name, message }) => (
            <p key={name}>
              {name}: {message}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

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

function profileSwitchState(profile: Profile, name: string, pending: boolean) {
  const installed = profile.skills.includes(name);
  const unmanaged = installed && !profile.managed.includes(name);
  return { installed, unmanaged, disabled: pending || unmanaged };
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
    onSettled: () => qc.invalidateQueries({ queryKey: ["workbench"] }),
  });
  const exclusion = useMutation({
    mutationFn: (excluded: boolean) =>
      api.setHermesExclusion(name, profile.name, excluded),
    onSettled: () => qc.invalidateQueries({ queryKey: ["workbench"] }),
  });
  const label = profileLabel(profile.name, l);
  const pending = toggle.isPending || exclusion.isPending;
  const exclusionLabel = l("一括反映から除外", "Exclude from bulk sync");
  const { installed, unmanaged, disabled } = profileSwitchState(
    profile,
    name,
    pending
  );

  return (
    <div>
      <label className="nordic-projection-target">
        <span>
          {label}
          <small>
            {profile.path}/{name}
          </small>
          {unmanaged && (
            <small>
              {l("インストール済み・管理対象外", "Installed, not managed")}
            </small>
          )}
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
          className="cursor-pointer disabled:cursor-default disabled:opacity-50 aria-busy:cursor-wait"
          aria-busy={pending}
          checked={installed}
          disabled={disabled}
          onChange={(event) => {
            exclusion.reset();
            toggle.mutate(event.currentTarget.checked);
          }}
        />
      </label>
      <label className="mb-2 flex items-center gap-2 text-xs">
        <input
          type="checkbox"
          aria-label={`${exclusionLabel}: ${label}`}
          checked={profile.excluded.includes(name)}
          disabled={pending}
          onChange={(event) => {
            toggle.reset();
            exclusion.mutate(event.currentTarget.checked);
          }}
        />
        {exclusionLabel}
      </label>
      <Message text={toggle.error?.message ?? exclusion.error?.message} />
    </div>
  );
}
