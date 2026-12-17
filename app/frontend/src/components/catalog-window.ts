import type { SkillRow } from "@shared/api-types";

const BATCH_SIZE = 36;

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
