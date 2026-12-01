import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { runBounded } from './bounded';

const sleep = (n: number) => new Promise<void>((r) => setTimeout(r, n));

describe('runBounded', () => {
  test('never runs more than the limit at once, starts items in input order and records outcomes in input order', async () => {
    let inFlight = 0;
    let most = 0;
    const started: number[] = [];
    // Later items finish first, so completion order differs from input order.
    const out = await runBounded([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 4, async (n) => {
      started.push(n);
      inFlight += 1;
      most = Math.max(most, inFlight);
      await sleep(5 + (10 - n) * 2);
      inFlight -= 1;
      if (n === 6) throw new Error('six');
      return n * 10;
    });
    assert.equal(most, 4);
    assert.deepEqual(started, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    assert.deepEqual(
      out.map((o) => (o.status === 'done' ? o.value : o.status === 'failed' ? (o.error as Error).message : o.status)),
      [0, 10, 20, 30, 40, 50, 'six', 70, 80, 90],
    );
  });

  test('fewer items than the limit all start at once', async () => {
    let inFlight = 0;
    let most = 0;
    await runBounded([1, 2], 4, async () => {
      inFlight += 1;
      most = Math.max(most, inFlight);
      await sleep(5);
      inFlight -= 1;
    });
    assert.equal(most, 2);
    assert.deepEqual(await runBounded([], 4, async () => 1), []);
  });

  test('a stopping failure starts nothing more; items in flight settle; the rest are recorded not started', async () => {
    const settled: number[] = [];
    const out = await runBounded(
      [0, 1, 2, 3, 4, 5, 6, 7],
      4,
      async (n) => {
        if (n === 1) throw Object.assign(new Error('throttled'), { stop: true });
        await sleep(20);
        settled.push(n);
        return n;
      },
      (err) => (err as { stop?: boolean }).stop === true,
    );
    assert.deepEqual(settled.sort(), [0, 2, 3], 'the three already running finish');
    assert.deepEqual(
      out.map((o) => o.status),
      ['done', 'failed', 'done', 'done', 'skipped', 'skipped', 'skipped', 'skipped'],
    );
  });

  test('a failure that does not stop lets every item run', async () => {
    const out = await runBounded([0, 1, 2, 3, 4, 5], 2, async (n) => {
      if (n % 2 === 0) throw new Error('even');
      return n;
    }, () => false);
    assert.deepEqual(out.map((o) => o.status), ['failed', 'done', 'failed', 'done', 'failed', 'done']);
  });
});
