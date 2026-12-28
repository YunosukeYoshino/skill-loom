export async function mapWithWorkers<T, R>(
  items: T[],
  workers: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const lanes = Math.min(workers, items.length);
  const settled = await Promise.allSettled(
    Array.from({ length: lanes }, async () => {
      while (next < items.length) {
        const index = next++;
        results[index] = await worker(items[index] as T, index);
      }
    })
  );
  const rejected = settled.find((lane) => lane.status === "rejected");
  if (rejected) throw rejected.reason;
  return results;
}
