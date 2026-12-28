import { describe, expect, test } from "bun:test";
import { inspectionLines, parseInspectionReport } from "./skill-inspection";

const COMPLETE = {
  is_complete: true,
  status: "complete",
  partially_inspected_files: 0,
  entirely_uninspected_files: 0,
  ledger_exceptions: [],
};

function issue(id: string, severity: string, file = "SKILL.md", line = 3) {
  return {
    id,
    severity,
    category: "Data Exfiltration",
    pattern: "SECRET-PATTERN",
    finding: "SECRET-FINDING",
    code_snippet: "SECRET-SNIPPET",
    location: { file, start_line: line },
  };
}

function report(issues: unknown[], completeness: object = {}) {
  return {
    issues,
    analysis_completeness: { ...COMPLETE, ...completeness },
  };
}

function linesFor(value: unknown): string[] {
  const parsed = parseInspectionReport(value);
  if (!parsed) throw new Error("the fixture must be a report");
  return inspectionLines([
    {
      skill: "paper-crane",
      state: "inspected",
      ...parsed,
      reportPath: "/reports/paper-crane.json",
    },
  ]);
}

describe("parseInspectionReport", () => {
  test("groups findings by rule and keeps every severity", () => {
    const parsed = parseInspectionReport(
      report([
        issue("LP3", "LOW"),
        issue("E1", "MEDIUM", "a.sh", 1),
        issue("E1", "HIGH", "b.sh", 9),
        issue("P1", "CRITICAL"),
      ])
    );
    expect(
      parsed?.warnings.map(({ rule, severity, count, example }) => [
        rule,
        severity,
        count,
        example,
      ])
    ).toEqual([
      ["P1", "CRITICAL", 1, "SKILL.md:3"],
      ["E1", "HIGH", 2, "b.sh:9"],
      ["LP3", "LOW", 1, "SKILL.md:3"],
    ]);
    expect(parsed?.gaps).toBeNull();
  });

  test("moves coverage signals and partial status out of the warnings", () => {
    const parsed = parseInspectionReport(
      report(
        [issue("AE1", "HIGH"), issue("AE4", "LOW"), issue("AE2", "HIGH")],
        {
          is_complete: false,
          status: "partial",
          partially_inspected_files: 1,
          entirely_uninspected_files: 2,
          ledger_exceptions: [
            { reason_code: "reference_missing" },
            { reason_code: "reference_missing" },
          ],
        }
      )
    );
    expect(parsed?.warnings.map(({ rule }) => rule)).toEqual(["AE2"]);
    expect(parsed?.gaps).toMatchObject({
      status: "partial",
      partialFiles: 1,
      uninspectedFiles: 2,
      reasons: ["reference_missing"],
    });
    expect(parsed?.gaps?.signals.map(({ rule }) => rule)).toEqual([
      "AE1",
      "AE4",
    ]);
  });

  test("treats an unknown completeness status as a gap", () => {
    expect(
      parseInspectionReport({ issues: [], analysis_completeness: {} })?.gaps
        ?.status
    ).toBe("unknown");
  });

  test("rejects values that are not a report", () => {
    const values = [null, [], "text", {}, { issues: [] }, { issues: "none" }];
    for (const value of values) expect(parseInspectionReport(value)).toBeNull();
  });
});

describe("inspectionLines", () => {
  test("writes one line per rule without the matched content", () => {
    const lines = linesFor(
      report([issue("E1", "HIGH", "run.sh", 4), issue("E1", "HIGH")])
    );
    expect(lines).toEqual([
      "Warning: paper-crane: HIGH Data Exfiltration: E1 x2 (e.g. run.sh:4)",
      "  Details: /reports/paper-crane.json",
    ]);
    expect(lines.join("\n")).not.toContain("SECRET");
  });

  test("does not call a skill without findings safe", () => {
    expect(linesFor(report([]))[0]).toBe(
      "paper-crane: no findings reported (this does not prove safety)"
    );
  });

  test("drops terminal controls and shortens long paths", () => {
    const [line = ""] = linesFor(
      report([issue("E1", "HIGH", `\u001b[2J\u202e\n${"a".repeat(500)}`)])
    );
    expect(line).not.toMatch(/[\p{C}]/u);
    expect(line.length).toBeLessThan(250);
  });

  test("puts skills that share a reason on one line, with the way forward", () => {
    const lines = inspectionLines([
      {
        skill: "paper-crane",
        state: "not-inspected",
        reason: { kind: "not-installed" },
      },
      {
        skill: "tin-kettle",
        state: "not-inspected",
        reason: { kind: "not-installed" },
      },
      {
        skill: "wool-hat",
        state: "not-inspected",
        reason: { kind: "timeout", seconds: 135 },
      },
    ]);
    expect(lines).toEqual([
      "Warning: not inspected: paper-crane, tin-kettle: SkillSpector 2.14.0 is not installed",
      "  Install: uv tool install --python=3.13 'skillspector==2.14.0'",
      "  Inspect again: skill-loom external inspect paper-crane tin-kettle",
      "Warning: not inspected: wool-hat: no result within 135 seconds",
      "  Inspect again: skill-loom external inspect wool-hat",
    ]);
  });
});
