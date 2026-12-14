import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { UiSettingsProvider } from "@/settings/react";
import { NordicSkillState } from "./nordic-skill-state";

test("Global state icons retain localized radio names, tooltips and selection", () => {
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: () => '{"locale":"ja"}' },
  });
  try {
    const html = renderToStaticMarkup(
      <UiSettingsProvider>
        <NordicSkillState
          name="alpha"
          groupLabel="alpha 状態"
          state="archive"
          canActivate={false}
          onChange={() => {}}
        />
      </UiSettingsProvider>
    );
    expect(html).toContain('role="radiogroup" aria-label="alpha 状態"');
    expect(html).toMatch(
      /title="有効"><input[^>]*aria-label="有効"[^>]*disabled/
    );
    expect(html).toMatch(
      /title="アーカイブ"><input[^>]*aria-label="アーカイブ"[^>]*checked/
    );
    expect(html).toContain(
      'title="無効"><input type="radio" aria-label="無効"'
    );
    expect(html.match(/<svg[^>]*aria-hidden="true"/g)).toHaveLength(3);
  } finally {
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});
