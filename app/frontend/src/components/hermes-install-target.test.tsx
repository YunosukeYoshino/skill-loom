import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { HermesInstallTarget } from "./hermes-install-target";

test("renders independent Hermes profile switches from installed skill status", () => {
  const markup = renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <HermesInstallTarget
        name="demo"
        profiles={[
          {
            name: "default",
            path: "~/.hermes/skills",
            skills: [],
            excluded: [],
          },
          {
            name: "personal",
            path: "~/.hermes/profiles/personal/skills",
            skills: ["demo"],
            excluded: [],
          },
          {
            name: "work",
            path: "~/.hermes/profiles/work/skills",
            skills: ["other"],
            excluded: ["demo"],
          },
        ]}
        l={(_ja, en) => en}
      />
    </QueryClientProvider>
  );
  const switches = markup.match(/<input [^>]*role="switch"[^>]*>/g) ?? [];
  expect(switches).toHaveLength(3);
  expect(switches[0]).toContain('aria-label="Hermes Agent: Default (default)"');
  expect(switches[0]).not.toContain('checked=""');
  expect(switches[1]).toContain('aria-label="Hermes Agent: personal"');
  expect(switches[1]).toContain('checked=""');
  expect(switches[2]).toContain('aria-label="Hermes Agent: work"');
  expect(switches[2]).not.toContain('checked=""');
  expect(markup).toContain("~/.hermes/profiles/personal/skills/demo");
  expect(markup).toMatch(
    /aria-label="Exclude from bulk sync: work"[^>]*checked=""/
  );
});
