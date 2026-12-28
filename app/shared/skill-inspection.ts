export type InspectionFinding = {
  rule: string;
  severity: string;
  category: string;
  count: number;
  example: string;
};

export type InspectionGaps = {
  status: string;
  partialFiles: number;
  uninspectedFiles: number;
  reasons: string[];
  signals: InspectionFinding[];
};

export type NotInspectedReason =
  | { kind: "not-installed" }
  | { kind: "version-mismatch"; found: string }
  | { kind: "timeout"; seconds: number }
  | { kind: "missing" }
  | { kind: "failed"; detail: string };

export type SkillInspection =
  | {
      skill: string;
      state: "inspected";
      warnings: InspectionFinding[];
      gaps: InspectionGaps | null;
      reportPath: string;
    }
  | { skill: string; state: "not-inspected"; reason: NotInspectedReason };

export type InspectedSkill = Extract<SkillInspection, { state: "inspected" }>;

export type NotInspectedGroup = {
  reason: NotInspectedReason;
  skills: string[];
};

export type InspectionPayload = { inspections: SkillInspection[] };

export const SKILLSPECTOR_VERSION = "2.14.0";

export const SKILLSPECTOR_INSTALL_COMMAND = `uv tool install --python=3.13 'skillspector==${SKILLSPECTOR_VERSION}'`;

export function needsInstall(reason: NotInspectedReason): boolean {
  return reason.kind === "not-installed" || reason.kind === "version-mismatch";
}

export function reinspectCommand(skills: string[]): string {
  return `skill-loom external inspect ${skills.join(" ")}`;
}

export function summarizeInspections(inspections: SkillInspection[]): {
  inspected: InspectedSkill[];
  notInspected: NotInspectedGroup[];
} {
  const inspected: InspectedSkill[] = [];
  const byReason = new Map<string, NotInspectedGroup>();
  for (const inspection of inspections) {
    if (inspection.state === "inspected") {
      inspected.push(inspection);
      continue;
    }
    const key = JSON.stringify(inspection.reason);
    const group = byReason.get(key);
    if (group) group.skills.push(inspection.skill);
    else
      byReason.set(key, {
        reason: inspection.reason,
        skills: [inspection.skill],
      });
  }
  return { inspected, notInspected: [...byReason.values()] };
}
