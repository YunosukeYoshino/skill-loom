import { expect, test } from "bun:test";
import { catalogWindow, sortCatalogRows } from "./catalog-window";

const rows = Array.from({ length: 304 }, (_, index) => ({
  name: `skill-${index}`,
  category: "engineering",
  description: "",
  source: "custom",
  state: "off",
}));

test("Global appends every batch in order without replacing the inspected skill", () => {
  let view = catalogWindow(rows, undefined, "all");
  expect(view.visible).toEqual(rows.slice(0, 36));
  expect(view.selected).toBe(rows[0]);
  for (const count of [72, 108, 144, 180, 216, 252, 288, 304]) {
    expect(view.hasMore).toBe(true);
    view = catalogWindow(
      rows,
      rows[20].name,
      "all",
      view.advance(view.progress)
    );
    expect(view.visible).toEqual(rows.slice(0, count));
    expect(view.selected).toBe(rows[20]);
  }
  expect(view.hasMore).toBe(false);
});

test("a new sort resets the prefix, keeps a matching selection and ignores queued loads", () => {
  const first = catalogWindow(rows, rows[20].name, "asc");
  const more = catalogWindow(
    rows,
    rows[20].name,
    "asc",
    first.advance(first.progress)
  );
  const descending = [...rows].reverse();
  const sorted = catalogWindow(
    descending,
    rows[20].name,
    "desc",
    more.progress
  );
  const late = more.advance(sorted.progress);
  const view = catalogWindow(descending, rows[20].name, "desc", late);
  expect(view.visible).toEqual(descending.slice(0, 36));
  expect(view.selected).toBe(rows[20]);
});

test("short and empty results have no further batch or stale selection", () => {
  const short = catalogWindow(rows.slice(2, 5), rows[0].name, "short");
  expect(short.selected).toBe(rows[2]);
  expect(short.hasMore).toBe(false);
  const empty = catalogWindow([], rows[0].name, "empty");
  expect(empty.selected).toBeUndefined();
  expect(empty.hasMore).toBe(false);
});

test("sortCatalogRows places active skills first, then off and archive, sorted alphabetically within each group", () => {
  const sample = ["gamma", "delta", "alpha", "ext-two", "beta", "ext-one"].map(
    (name) => ({
      name,
      category: "dev",
      description: "",
      source: "custom",
      state: "off",
    })
  );
  const states = {
    alpha: "active",
    beta: "active",
    "ext-one": "active",
    "ext-two": "off",
    gamma: "off",
    delta: "archive",
  } as const;

  expect(sortCatalogRows(sample, states, false).map((r) => r.name)).toEqual([
    "alpha",
    "beta",
    "ext-one",
    "ext-two",
    "gamma",
    "delta",
  ]);
  expect(sortCatalogRows(sample, states, true).map((r) => r.name)).toEqual([
    "ext-one",
    "beta",
    "alpha",
    "gamma",
    "ext-two",
    "delta",
  ]);
});
