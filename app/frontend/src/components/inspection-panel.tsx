import { useSyncExternalStore } from "react";
import {
  type InspectedSkill,
  type InspectionFinding,
  needsInstall,
  type NotInspectedGroup,
  type NotInspectedReason,
  reinspectCommand,
  SKILLSPECTOR_INSTALL_COMMAND,
  SKILLSPECTOR_VERSION,
  summarizeInspections,
} from "@shared/skill-inspection";
import {
  currentInspections,
  dismissInspections,
  subscribeInspections,
} from "@/api/inspections";
import type { Translator } from "@/api/messages";
import { useT } from "@/settings/react";

function signalText({ rule, count, example }: InspectionFinding): string {
  return `${rule} ×${count} ${example}`.trim();
}

function reasonText(
  t: Translator,
  reason: NotInspectedReason,
  names: string[]
): string {
  const skills = names.join(", ");
  const version = SKILLSPECTOR_VERSION;
  switch (reason.kind) {
    case "not-installed":
      return t("inspection.notInstalled", { skills, version });
    case "version-mismatch":
      return t("inspection.versionMismatch", {
        skills,
        version,
        found: reason.found,
      });
    case "timeout":
      return t("inspection.timeout", { skills, seconds: reason.seconds });
    case "missing":
      return t("inspection.missing", { skills });
    case "failed":
      return t("inspection.failed", { skills, detail: reason.detail });
  }
}

function InspectedRows({ inspection }: { inspection: InspectedSkill }) {
  const t = useT();
  const { skill, warnings, gaps, reportPath } = inspection;
  return (
    <>
      {warnings.map((warning) => (
        <li key={warning.rule}>
          {t("inspection.finding", { skill, ...warning })}
        </li>
      ))}
      {warnings.length === 0 ? (
        <li>{t("inspection.none", { skill })}</li>
      ) : null}
      {gaps ? (
        <li>
          {t("inspection.incomplete", {
            skill,
            status: gaps.status,
            uninspected: gaps.uninspectedFiles,
            partial: gaps.partialFiles,
            details: [...gaps.reasons, ...gaps.signals.map(signalText)].join(
              ", "
            ),
          })}
        </li>
      ) : null}
      <li className="text-xs text-[var(--color-ink-2)]">
        {t("inspection.report", { skill, path: reportPath })}
      </li>
    </>
  );
}

function CommandRow({ label, command }: { label: string; command: string }) {
  return (
    <span className="block text-xs">
      {label} <code>{command}</code>
    </span>
  );
}

function NotInspectedRow({ reason, skills }: NotInspectedGroup) {
  const t = useT();
  return (
    <li>
      {reasonText(t, reason, skills)}
      {needsInstall(reason) ? (
        <CommandRow
          label={t("inspection.install")}
          command={SKILLSPECTOR_INSTALL_COMMAND}
        />
      ) : null}
      {reason.kind === "missing" ? null : (
        <CommandRow
          label={t("inspection.again")}
          command={reinspectCommand(skills)}
        />
      )}
    </li>
  );
}

export function InspectionPanel() {
  const t = useT();
  const inspections = useSyncExternalStore(
    subscribeInspections,
    currentInspections,
    currentInspections
  );
  if (inspections.length === 0) return null;
  const { inspected, notInspected } = summarizeInspections(inspections);
  return (
    <section
      aria-label={t("inspection.title")}
      aria-live="polite"
      className="mb-3 rounded-[var(--radius-md)] border border-[var(--color-warn)] bg-[var(--color-warn-soft)] px-3.5 py-2.5 text-sm text-[var(--color-ink)] [overflow-wrap:anywhere]"
    >
      <div className="flex items-center justify-between gap-3">
        <strong>{t("inspection.title")}</strong>
        <button
          type="button"
          aria-label={t("inspection.dismiss")}
          onClick={dismissInspections}
          className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-[var(--radius-sm)]"
        >
          ×
        </button>
      </div>
      <ul className="m-0 grid max-h-[40vh] list-none gap-1 overflow-y-auto p-0">
        {inspected.map((inspection) => (
          <InspectedRows key={inspection.skill} inspection={inspection} />
        ))}
        {notInspected.map(({ reason, skills }) => (
          <NotInspectedRow
            key={JSON.stringify(reason)}
            reason={reason}
            skills={skills}
          />
        ))}
      </ul>
      <p className="mt-2 mb-0 text-xs text-[var(--color-ink-2)]">
        {t("inspection.osv")}
      </p>
    </section>
  );
}
