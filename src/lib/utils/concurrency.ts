/**
 * Runs an async worker across `items` with strictly bounded concurrency and
 * optional AbortSignal cancellation to prevent OOM spikes during large imports.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number, signal?: AbortSignal) => Promise<R>,
  signal?: AbortSignal
): Promise<R[]> {
  if (items.length === 0) return [];
  const limit = Math.max(1, Math.floor(concurrency));
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (nextIndex < items.length) {
      if (signal?.aborted) return;
      const current = nextIndex;
      nextIndex += 1;
      const item = items[current]!;
      results[current] = await worker(item, current, signal);
    }
  }

  const workerCount = Math.min(limit, items.length);
  const runners: Array<Promise<void>> = [];
  for (let i = 0; i < workerCount; i += 1) {
    runners.push(runWorker());
  }

  await Promise.all(runners);
  return results;
}
