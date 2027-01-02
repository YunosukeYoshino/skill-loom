import type { SkillRow, Tristate } from "@shared/api-types";

const BATCH_SIZE = 36;

const STATE_SORT_ORDER: Record<Tristate, number> = {
  active: 0,
  off: 1,
  archive: 2,
};

export function sortCatalogRows(
  rows: SkillRow[],
  states: Record<string, Tristate>,
  descending: boolean
): SkillRow[] {
  return [...rows].sort((a, b) => {
    const order =
      STATE_SORT_ORDER[states[a.name] ?? "off"] -
      STATE_SORT_ORDER[states[b.name] ?? "off"];
    if (order !== 0) return order;
    return a.name.localeCompare(b.name) * (descending ? -1 : 1);
  });
}

export function initialProgress(query: string) {
  return { query, limit: BATCH_SIZE };
}

export function catalogWindow(
  filtered: SkillRow[],
  selectedName: string | undefined,
  query: string,
  previous = initialProgress(query)
) {
  const progress = previous.query === query ? previous : initialProgress(query);
  const visible = filtered.slice(0, progress.limit);
  const selected =
    filtered.find((row) => row.name === selectedName) ?? filtered[0];
  const next = Math.min(visible.length + BATCH_SIZE, filtered.length);
  return {
    progress,
    visible,
    selected,
    hasMore: visible.length < filtered.length,
    advance: (current: typeof progress) =>
      current === progress && next > visible.length
        ? { query, limit: next }
        : current,
  };
}
