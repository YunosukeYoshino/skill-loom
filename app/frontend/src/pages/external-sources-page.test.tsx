import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { ExternalSourcesPayload } from "@shared/api-types";
import { ConfirmProvider } from "@/components/dialog";
import { router } from "@/router";
import { UiSettingsProvider } from "@/settings/react";

async function renderSources(totalUpdatable: number) {
  const queryClient = new QueryClient();
  queryClient.setQueryData<ExternalSourcesPayload>(["external-sources"], {
    page: "external-sources",
    title: "External sources",
    message: "",
    decks: [],
    sources: ["alpha", "beta"].map((name) => ({
      source: `owner/${name}`,
      owner: "owner",
      repo: name,
      sourceUrl: `https://github.com/owner/${name}.git`,
      skills: [name],
      statusLabel: totalUpdatable ? "更新あり 1" : "最新",
      updatable: totalUpdatable ? [name] : [],
      checked: true,
      error: null,
    })),
    totalUpdatable,
    updateStatusBySource: {},
  });
  const memoryRouter = createRouter({
    routeTree: router.routeTree,
    history: createMemoryHistory({ initialEntries: ["/external-sources"] }),
  });
  await memoryRouter.load();
  return renderToStaticMarkup(
    <QueryClientProvider client={queryClient}>
      <UiSettingsProvider>
        <ConfirmProvider>
          <RouterProvider router={memoryRouter} />
        </ConfirmProvider>
      </UiSettingsProvider>
    </QueryClientProvider>
  );
}

test("External sources offers a bulk update only when skills have updates", async () => {
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: () => null },
  });
  try {
    expect(await renderSources(2)).toContain("Update all with updates (2)");
    expect(await renderSources(0)).not.toContain("Update all with updates");
  } finally {
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});
