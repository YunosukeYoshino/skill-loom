import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { matchesNordicSkill, NordicSkillList } from "./nordic-skill-list";

const row = {
  name: "inspect",
  description: "Review a patch",
  category: "engineering",
  source: "Example/Repository",
};

test("Nordic skill search matches names, descriptions, categories and sources", () => {
  for (const query of ["INSPECT", "patch", "ENGINEERING", "example/"]) {
    expect(matchesNordicSkill(row, query)).toBe(true);
  }
  expect(matchesNordicSkill(row, "missing")).toBe(false);
});

test("Nordic skill list keeps the selected row and renders caller controls", () => {
  const html = renderToStaticMarkup(
    <NordicSkillList
      rows={[row]}
      label="Global skills"
      skillLabel="Skill"
      selected="inspect"
      onSelect={() => undefined}
      state={() => "active"}
      columns={[
        { label: "Status", width: 188, render: () => <input type="radio" /> },
      ]}
    />
  );
  expect(html).toContain('aria-pressed="true"');
  expect(html).toContain('data-state="active"');
  expect(html).toContain("Review a patch");
  expect(html).toContain('type="radio"');
});
