import { afterEach, beforeEach, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { dismissInspections, recordInspections } from "@/api/inspections";
import { UiSettingsProvider } from "@/settings/react";
import { InspectionPanel } from "./inspection-panel";

const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

beforeEach(() => {
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: () => '{"locale":"en"}' },
  });
});

afterEach(() => {
  dismissInspections();
  if (storage) Object.defineProperty(globalThis, "localStorage", storage);
  else Reflect.deleteProperty(globalThis, "localStorage");
});

function render(): string {
  return renderToStaticMarkup(
    <UiSettingsProvider>
      <InspectionPanel />
    </UiSettingsProvider>
  );
}

const inspected = {
  skill: "paper-crane",
  state: "inspected",
  warnings: [
    {
      rule: "E1",
      severity: "LOW",
      category: "Data Exfiltration",
      count: 2,
      example: "run.sh:4",
    },
  ],
  gaps: {
    status: "partial",
    partialFiles: 1,
    uninspectedFiles: 0,
    reasons: ["reference_missing"],
    signals: [],
  },
  reportPath: "/reports/paper-crane.json",
};

test("shows nothing until a response carries inspections", () => {
  recordInspections({ message: "saved" });
  expect(render()).toBe("");
});

test("shows findings, gaps and the OSV notice until dismissed", () => {
  recordInspections({ inspections: [inspected] });
  recordInspections({ message: "another response" });
  const html = render();
  expect(html).toContain("paper-crane: LOW Data Exfiltration: E1 ×2 run.sh:4");
  expect(html).toContain("inspection incomplete [partial]");
  expect(html).toContain("OSV.dev");
  dismissInspections();
  expect(render()).toBe("");
});

test("a newer result replaces the same skill's and says it was not inspected", () => {
  recordInspections({ inspections: [inspected] });
  recordInspections({
    inspections: [
      {
        skill: "paper-crane",
        state: "not-inspected",
        reason: { kind: "not-installed" },
      },
    ],
  });
  const html = render();
  expect(html).not.toContain("E1 ×2");
  expect(html).toContain("Not inspected: paper-crane.");
  expect(html).toContain("skill-loom external inspect paper-crane");
});
