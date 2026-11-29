import assert from 'node:assert/strict';
import { test } from 'node:test';
import { subProjectReport } from './sub-projects';

test('the sub-projects report says which aims were met, met only at the median, or missed (D144)', () => {
  const md = subProjectReport({
    timings: [
      { what: 'Grid, page 1', aimMs: 2000, ms: [1800, 1900, 1850], status: 200 },
      { what: 'Grid, page 15', aimMs: 2000, ms: [1700, 1750, 2200], status: 200 },
      { what: 'Home', aimMs: 2000, ms: [3500, 3600, 3900], status: 200 },
      { what: 'Authorising one shared item', ms: [120], status: 201 },
    ],
    fanOut: { seconds: 8.9, aimSeconds: 30, progressSeen: ['Applied to 0 of 300', 'Applied to 300 of 300'], applied: 300, total: 300 },
    removalSeconds: null,
  });
  assert.match(md, /\| Grid, page 1 \| 1850 \| 1900 \| 200 \| 2000 ms: met \|/);
  assert.match(md, /\| Grid, page 15 \| 1750 \| 2200 \| 200 \| 2000 ms: median met, slowest missed \|/);
  assert.match(md, /\| Home \| 3600 \| 3900 \| 200 \| 2000 ms: MISSED \|/);
  assert.match(md, /\| Authorising one shared item \| 120 \| 120 \| 201 \|  \|/);
  assert.match(md, /300 sub-projects: 8\.9 s \(aim 30 s: met\); applied 300 of 300\./);
  assert.match(md, /Applied to 0 of 300 → Applied to 300 of 300\./);
  assert.match(md, /cancelled: not complete within 180 s\./);
});
