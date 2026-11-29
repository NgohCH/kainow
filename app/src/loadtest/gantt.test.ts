import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GANTT_LINKS, GANTT_TASKS, ganttLinks, scheduleReport } from './gantt';

test('the Gantt load set has 1,000 links among 500 tasks, none repeated, none a loop, at most 20 per task (D145, C120)', () => {
  const links = ganttLinks();
  assert.equal(links.length, GANTT_LINKS);
  assert.equal(new Set(links.map(([n, m]) => `${n}-${m}`)).size, GANTT_LINKS, 'no link twice');
  for (const [n, m] of links) {
    assert.ok(m < n && m >= 0 && n < GANTT_TASKS, `${n} starts after an earlier task (${m}), so there is no loop`);
  }
  const perTask = new Map<number, number>();
  for (const [n] of links) perTask.set(n, (perTask.get(n) ?? 0) + 1);
  assert.ok(Math.max(...perTask.values()) <= 20);
});

test('the schedule report says which aims were met and how cold was made', () => {
  const md = scheduleReport(
    {
      timings: [
        { what: 'Gantt cold', aimMs: 500, ms: [120, 110, 130], status: 200, note: '480 rows' },
        { what: 'Parent cold', aimMs: 2000, ms: [1900, 2100, 1800], status: 200 },
      ],
      coldBy: 'the version raised',
    },
    { ms: [900, 1000, 1100], aimMs: 2000 },
  );
  assert.match(md, /\| Gantt cold \| 120 \| 130 \| 200 \| 500 ms: met \| 480 rows \|/);
  assert.match(md, /\| Parent cold \| 1900 \| 2100 \| 200 \| 2000 ms: median met, slowest missed \|  \|/);
  assert.match(md, /Cold means the version raised\./);
  assert.match(md, /median 1000 ms, slowest 1100 ms \(aim 2000 ms\)/);
});
