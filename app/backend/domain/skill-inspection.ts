import {
  type InspectedSkill,
  type InspectionFinding,
  type InspectionGaps,
  needsInstall,
  type NotInspectedGroup,
  type NotInspectedReason,
  reinspectCommand,
  SKILLSPECTOR_INSTALL_COMMAND,
  SKILLSPECTOR_VERSION,
  type SkillInspection,
  summarizeInspections,
} from "../../shared/skill-inspection";
import { sortNames } from "./inventory";

const COVERAGE_RULES = new Set(["AE1", "AE4", "AE5", "AE7"]);

const SEVERITY_ORDER = ["CRITICAL", "HIGH", "MEDIUM", "LOW"];
const TEXT_LIMIT = 120;

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function records(value: unknown): JsonRecord[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function sanitizedExcerpt(value: unknown): string {
  if (typeof value !== "string") return "";
  const plain = value.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, "");
  return plain.length > TEXT_LIMIT ? `${plain.slice(0, TEXT_LIMIT)}…` : plain;
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function locationText(value: unknown): string {
  if (!isRecord(value)) return "";
  const file = sanitizedExcerpt(value.file);
  const line = count(value.start_line);
  return file && line > 0 ? `${file}:${line}` : file;
}

function severityRank(severity: string): number {
  const index = SEVERITY_ORDER.indexOf(severity);
  return index === -1 ? SEVERITY_ORDER.length : index;
}

function groupByRule(issues: JsonRecord[]): InspectionFinding[] {
  const groups = new Map<string, InspectionFinding>();
  for (const issue of issues) {
    const rule = sanitizedExcerpt(issue.id) || "unknown";
    const severity = sanitizedExcerpt(issue.severity) || "UNKNOWN";
    const group = groups.get(rule);
    if (!group) {
      groups.set(rule, {
        rule,
        severity,
        category: sanitizedExcerpt(issue.category),
        count: 1,
        example: locationText(issue.location),
      });
      continue;
    }
    group.count += 1;
    if (severityRank(severity) < severityRank(group.severity)) {
      group.severity = severity;
      group.example = locationText(issue.location);
    }
  }
  return [...groups.values()].sort(
    (left, right) =>
      severityRank(left.severity) - severityRank(right.severity) ||
      (left.rule < right.rule ? -1 : 1)
  );
}

function readGaps(
  completeness: JsonRecord,
  signals: InspectionFinding[]
): InspectionGaps | null {
  const status = sanitizedExcerpt(completeness.status) || "unknown";
  const complete = completeness.is_complete === true && status === "complete";
  if (complete && signals.length === 0) return null;
  const reasons = records(completeness.ledger_exceptions)
    .map((entry) => sanitizedExcerpt(entry.reason_code))
    .filter(Boolean);
  return {
    status,
    partialFiles: count(completeness.partially_inspected_files),
    uninspectedFiles: count(completeness.entirely_uninspected_files),
    reasons: sortNames(new Set(reasons)),
    signals,
  };
}

export function parseInspectionReport(
  report: unknown
): { warnings: InspectionFinding[]; gaps: InspectionGaps | null } | null {
  if (!isRecord(report)) return null;
  const { issues, analysis_completeness: completeness } = report;
  if (!Array.isArray(issues) || !isRecord(completeness)) return null;
  const findings = groupByRule(records(issues));
  return {
    warnings: findings.filter(({ rule }) => !COVERAGE_RULES.has(rule)),
    gaps: readGaps(
      completeness,
      findings.filter(({ rule }) => COVERAGE_RULES.has(rule))
    ),
  };
}

function findingText(finding: InspectionFinding): string {
  const example = finding.example ? ` (e.g. ${finding.example})` : "";
  return `${finding.rule} x${finding.count}${example}`;
}

function gapsText(gaps: InspectionGaps): string {
  const details = [
    `files not inspected: ${gaps.uninspectedFiles}`,
    `files partly inspected: ${gaps.partialFiles}`,
    ...gaps.reasons,
    ...gaps.signals.map(findingText),
  ];
  return `inspection incomplete [${gaps.status}]: ${details.join(", ")}`;
}

function reasonText(reason: NotInspectedReason): string {
  switch (reason.kind) {
    case "not-installed":
      return `SkillSpector ${SKILLSPECTOR_VERSION} is not installed`;
    case "version-mismatch":
      return `SkillSpector ${SKILLSPECTOR_VERSION} is required, found ${reason.found}`;
    case "timeout":
      return `no result within ${reason.seconds} seconds`;
    case "missing":
      return "no installed copy found";
    case "failed":
      return `SkillSpector failed (${reason.detail})`;
  }
}

export function inspectionStartLine(skillCount: number): string {
  return `Inspecting ${skillCount} external skill(s) with SkillSpector ${SKILLSPECTOR_VERSION}. Dependency names and versions are sent to OSV.dev unless SKILLSPECTOR_OSV_DB_PATH is set.`;
}

function inspectedLines(inspection: InspectedSkill): string[] {
  const { skill, warnings, gaps, reportPath } = inspection;
  const findings = warnings.map(
    (warning) =>
      `Warning: ${skill}: ${warning.severity} ${warning.category}: ${findingText(warning)}`
  );
  if (findings.length === 0)
    findings.push(
      `${skill}: no findings reported (this does not prove safety)`
    );
  if (gaps) findings.push(`Warning: ${skill}: ${gapsText(gaps)}`);
  return [...findings, `  Details: ${reportPath}`];
}

function notInspectedLines(group: NotInspectedGroup): string[] {
  const { reason, skills } = group;
  const lines = [
    `Warning: not inspected: ${skills.join(", ")}: ${reasonText(reason)}`,
  ];
  if (needsInstall(reason))
    lines.push(`  Install: ${SKILLSPECTOR_INSTALL_COMMAND}`);
  if (reason.kind !== "missing")
    lines.push(`  Inspect again: ${reinspectCommand(skills)}`);
  return lines;
}

export function inspectionLines(inspections: SkillInspection[]): string[] {
  const { inspected, notInspected } = summarizeInspections(inspections);
  return [
    ...inspected.flatMap(inspectedLines),
    ...notInspected.flatMap(notInspectedLines),
  ];
}
