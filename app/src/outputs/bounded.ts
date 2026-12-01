/** What became of one item given to `runBounded`, at the item's own index. */
export type BoundedOutcome<R> = { status: 'done'; value: R } | { status: 'failed'; error: unknown } | { status: 'skipped' };

/**
 * Runs `work` over `items` with at most `limit` running at once, starting items in input order. When an item fails
 * with an error `stops` accepts (a provider's throttle), nothing more is started: items already running settle, and
 * the rest are recorded `skipped`. Outcomes come back in input order whatever order they finished in.
 */
export async function runBounded<T, R>(
  items: readonly T[],
  limit: number,
  work: (item: T, index: number) => Promise<R>,
  stops: (err: unknown) => boolean = () => false,
): Promise<BoundedOutcome<R>[]> {
  const out: BoundedOutcome<R>[] = items.map(() => ({ status: 'skipped' }));
  let next = 0;
  let stopped = false;
  const worker = async (): Promise<void> => {
    while (!stopped && next < items.length) {
      const i = next++;
      try {
        out[i] = { status: 'done', value: await work(items[i], i) };
      } catch (error) {
        out[i] = { status: 'failed', error };
        if (stops(error)) stopped = true;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return out;
}
