import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CHART_HEIGHT, barGeometry, cellText, chartLayout, chartTable, chartTableLinks, chartText, columnLines, isEmpty, legendItems, linkAction, markName, shortLabel } from './chart.ts';
import type { ChartValue } from './homeValues.ts';

const progress: ChartValue = {
  kind: 'chart',
  shape: 'bars',
  title: 'Progress of my projects',
  period: 'Tasks completed to date',
  series: [{ key: 'value', label: 'Completed', tone: 'done' }],
  rows: [
    { label: 'Campus Wi-Fi', cells: [{ value: 72, link: '#/projects/p1' }] },
    { label: 'Library move', cells: [{ value: null, text: 'Progress not yet measurable', link: '#/projects/p2' }] },
  ],
  more: 0,
  unit: 'percent',
};

const weeks: ChartValue = {
  kind: 'chart',
  shape: 'columns',
  title: 'My tasks due by week',
  period: 'Next 6 weeks',
  series: [{ key: 'due', label: 'Tasks due', tone: 'none' }],
  rows: [
    { label: 'Overdue', cells: [{ value: 2, link: '#/my-tasks?show=overdue' }] },
    { label: '30 Nov – 6 Dec', cells: [{ value: 0, link: '#/my-tasks?due=2026-11-30..2026-12-06' }] },
    { label: '7–13 Dec', cells: [{ value: 5, link: '#/my-tasks?due=2026-12-07..2026-12-13' }] },
  ],
  more: 0,
  unit: 'count',
};

const states: ChartValue = {
  kind: 'chart',
  shape: 'stack',
  title: 'My tasks by state',
  period: 'Open now, and completed in the last 30 days',
  series: [
    { key: 'not_started', label: 'Not started', tone: 'none' },
    { key: 'in_progress', label: 'In progress', tone: 'none' },
    { key: 'blocked', label: 'Blocked', tone: 'blocked' },
    { key: 'completed', label: 'Completed', tone: 'done' },
  ],
  rows: [{ label: 'My tasks', cells: [{ value: 3, link: '#/my-tasks?status=not_started' }, { value: 1, link: '#/my-tasks?status=in_progress' }, { value: 0, link: '#/my-tasks?status=blocked' }, { value: 6, link: '#/my-tasks?show=completed' }] }],
  more: 0,
  unit: 'count',
};

const depts: ChartValue = {
  kind: 'chart',
  shape: 'grouped',
  title: 'Overdue and blocked tasks by department',
  period: 'Now, by owning department',
  series: [
    { key: 'overdue', label: 'Overdue', tone: 'overdue' },
    { key: 'blocked', label: 'Blocked', tone: 'blocked' },
  ],
  rows: [
    { label: 'Finance', cells: [{ value: 4, link: '#/leadership?department=d1' }, { value: 1, link: '#/leadership?department=d1' }] },
    { label: 'Library', cells: [{ value: 0, link: '#/leadership?department=d2' }, { value: 2, link: '#/leadership?department=d2' }] },
  ],
  more: 3,
  unit: 'count',
};

test('chartText gives one sentence per row for bars, with a null cell in its own words', () => {
  assert.equal(chartText(progress), 'Campus Wi-Fi: 72%. Library move: Progress not yet measurable.');
});

test('chartText for columns writes counts', () => {
  assert.equal(chartText(weeks), 'Overdue: 2. 30 Nov – 6 Dec: 0. 7–13 Dec: 5.');
});

test('chartText for a stack names every state with its count', () => {
  assert.equal(chartText(states), 'My tasks: 3 Not started, 1 In progress, 0 Blocked, 6 Completed.');
});

test('chartText for grouped bars names each series, and says how many more', () => {
  assert.equal(chartText(depts), 'Finance: 4 Overdue, 1 Blocked. Library: 0 Overdue, 2 Blocked. And 3 more.');
});

test('chartText is the empty text when there is nothing to draw', () => {
  assert.equal(chartText({ ...states, empty: 'You have no open tasks.' }), 'You have no open tasks.');
});

test('a null cell with no text of its own says Not available', () => {
  assert.equal(cellText(progress, { value: null, link: null }), 'Not available');
  assert.equal(cellText(weeks, { value: 0, link: null }), '0');
});

test('chartTable for grouped bars has a column per series and a row per department', () => {
  assert.deepEqual(chartTable(depts), {
    head: ['Name', 'Overdue', 'Blocked'],
    rows: [
      ['Finance', '4', '1'],
      ['Library', '0', '2'],
    ],
  });
});

test('chartTable names the first column When for week columns, and writes percents and null text', () => {
  assert.deepEqual(chartTable(weeks).head, ['When', 'Tasks due']);
  assert.deepEqual(chartTable(progress).rows, [['Campus Wi-Fi', '72%'], ['Library move', 'Progress not yet measurable']]);
});

test('chartTable lays a stack out a state per row, so it stays narrow, with its links alongside', () => {
  assert.deepEqual(chartTable(states), {
    head: ['State', 'My tasks'],
    rows: [['Not started', '3'], ['In progress', '1'], ['Blocked', '0'], ['Completed', '6']],
  });
  assert.deepEqual(chartTableLinks(states)[3], ['#/my-tasks?show=completed']);
  assert.deepEqual(chartTableLinks(depts)[1], ['#/leadership?department=d2', '#/leadership?department=d2']);
});

test('each mark has its own name: row, value and what the link does', () => {
  assert.equal(markName(progress, 0, 0), 'Campus Wi-Fi, 72%, open the project');
  assert.equal(markName(states, 0, 3), 'My tasks, 6 Completed, show these tasks');
  assert.equal(markName(depts, 1, 1), 'Library, 2 Blocked, show the projects');
});

test('linkAction says what a link opens', () => {
  assert.equal(linkAction('#/projects/p1'), 'open the project');
  assert.equal(linkAction('#/projects?has=overdue'), 'show the projects');
  assert.equal(linkAction('#/my-tasks?status=blocked'), 'show these tasks');
  assert.equal(linkAction('#/analytics?panel=trends&status=draft'), 'open Analytics');
  assert.equal(linkAction('#/somewhere'), 'open');
});

const zero = (shape: ChartValue['shape'], unit: ChartValue['unit']): ChartValue => ({
  ...depts,
  shape,
  unit,
  more: 0,
  rows: [
    { label: 'A', cells: [{ value: 0, link: 'x' }, { value: 0, link: 'x' }] },
    { label: 'B', cells: [{ value: 0, link: 'x' }, { value: 0, link: 'x' }] },
  ],
});

test('barGeometry never gives a negative or NaN size for all-zero values, in every shape and width', () => {
  for (const shape of ['bars', 'columns', 'stack', 'grouped'] as const) {
    for (const unit of ['count', 'percent'] as const) {
      for (const width of [0, 120, 343, 1200]) {
        const g = barGeometry(zero(shape, unit), width);
        assert.ok(Number.isFinite(g.height) && g.height > 0, `${shape} height`);
        for (const m of g.marks) {
          for (const n of [m.x, m.y, m.w, m.h, ...(m.hit ? [m.hit.x, m.hit.y, m.hit.w, m.hit.h] : [])]) assert.ok(Number.isFinite(n) && n >= 0, `${shape} ${unit} ${width}: ${n}`);
          assert.equal(m.w === 0 || m.h === 0, true, `${shape}: a zero has no visible mark`);
        }
      }
    }
  }
});

test('barGeometry keeps every mark inside the width and scales percent bars to 100', () => {
  const g = barGeometry(progress, 300);
  const wifi = g.marks.find((m) => m.row === 0)!;
  const lib = g.marks.find((m) => m.row === 1)!;
  assert.equal(lib.w, 0);
  assert.ok(wifi.w > 0 && wifi.x + wifi.w <= 300);
  // 72% of the room left for bars after the value text.
  const room = g.marks[0].hit!.w;
  assert.ok(wifi.w < room);
  for (const t of g.texts) assert.ok(t.x >= 0 && t.x <= 300, `text ${t.text} at ${t.x}`);
});

test('a stack leaves a 2 px gap between its segments, and a zero segment takes no room', () => {
  const g = barGeometry(states, 300);
  const shown = g.marks.filter((m) => m.w > 0).sort((a, b) => a.x - b.x);
  assert.equal(shown.length, 3);
  for (let i = 1; i < shown.length; i++) assert.equal(Math.round((shown[i].x - (shown[i - 1].x + shown[i - 1].w)) * 100) / 100, 2);
  const end = shown[shown.length - 1];
  assert.ok(Math.abs(end.x + end.w - 300) < 0.01);
});

test('columns stand upright, and lie down as bars only when their slots are under 24 px', () => {
  const wide = barGeometry(weeks, 600);
  assert.equal(wide.layout, 'vertical');
  const narrow = barGeometry({ ...weeks, rows: Array.from({ length: 12 }, (_, i) => ({ label: `${i + 1} Sep – ${i + 7} Oct`, cells: [{ value: i, link: null }] })) }, 270);
  assert.equal(narrow.layout, 'horizontal');
});

test('columnLines wraps a week label into lines that fit, or gives null', () => {
  assert.deepEqual(columnLines('30 Nov – 6 Dec', 60), ['30 Nov –', '6 Dec']);
  assert.deepEqual(columnLines('Overdue', 60), ['Overdue']);
  assert.equal(columnLines('Overdue', 20), null);
});

// WCAG 2.2 target size (2.5.8): every link target is at least 24 by 24 px.
const fiftieth = (shape: 'grouped' | 'stack'): ChartValue => ({
  ...(shape === 'grouped' ? depts : states),
  more: 0,
  rows: [{ label: 'Finance', cells: (shape === 'grouped' ? [1, 49] : [1, 0, 0, 49]).map((value) => ({ value, link: '#/projects?has=blocked' })) }],
});

test('grouped bars give every series link a target at least 24 px each way, at 320 px with a 1-of-50 share', () => {
  const g = barGeometry(fiftieth('grouped'), 320);
  assert.equal(g.marks.length, 2);
  for (const m of g.marks) assert.ok(m.hit && m.hit.w >= 24 && m.hit.h >= 24, JSON.stringify(m.hit));
  const [a, b] = g.marks.map((m) => m.hit!);
  assert.ok(a.y + a.h <= b.y, 'the targets do not overlap');
});

test('a stack has no links on its segments (the legend carries them), and a 1-of-50 segment still shows 4 px', () => {
  const g = barGeometry(fiftieth('stack'), 320);
  for (const m of g.marks) assert.equal(m.hit, null);
  const shown = g.marks.filter((m) => m.w > 0);
  assert.equal(shown.length, 2);
  assert.ok(shown[0].w >= 4, `smallest is ${shown[0].w}`);
  const end = shown[1];
  assert.ok(Math.abs(end.x + end.w - 320) < 0.01, 'still ends at the edge');
});

test('single-series bars and upright columns give targets at least 24 px each way', () => {
  for (const g of [barGeometry(progress, 320), barGeometry(weeks, 320)]) for (const m of g.marks) assert.ok(m.hit && m.hit.w >= 24 && m.hit.h >= 24, JSON.stringify(m.hit));
  // Twelve columns in 280 px would be 23 px wide: they lie down as bars instead.
  const twelve = barGeometry({ ...weeks, rows: Array.from({ length: 12 }, (_, i) => ({ label: `${i + 1}`, cells: [{ value: i, link: 'x' }] })) }, 280);
  assert.equal(twelve.layout, 'horizontal');
});

test('legendItems turns a single stack into linked words with counts, each with its own name', () => {
  const items = legendItems(states);
  assert.deepEqual(items.map((i) => i.text), ['3 Not started', '1 In progress', '0 Blocked', '6 Completed']);
  assert.equal(items[2].name, 'Blocked, 0, show these tasks');
  assert.equal(items[3].link, '#/my-tasks?show=completed');
  assert.deepEqual(legendItems(depts).map((i) => [i.text, i.link]), [['Overdue', null], ['Blocked', null]]);
});

const weekly = (n = 12): ChartValue => ({
  ...weeks,
  title: 'Tasks that became overdue each week',
  period: 'Last 12 weeks',
  series: [{ key: 'became_overdue', label: 'Became overdue', tone: 'overdue' }],
  rows: Array.from({ length: n }, (_, i) => ({ label: i % 2 ? `${i + 1}–${i + 7} Oct` : `${i + 20} Sep – ${i + 26} Sep`, cells: [{ value: i % 5, link: null }] })),
});

test('chartLayout: a series of weeks is vertical, a list of names is horizontal', () => {
  assert.equal(chartLayout(weekly()), 'vertical');
  assert.equal(chartLayout(progress), 'horizontal');
  assert.equal(chartLayout({ ...progress, title: 'Projects by state' }), 'horizontal');
  assert.equal(chartLayout(depts), 'horizontal');
  assert.equal(chartLayout(states), 'horizontal');
});

test('twelve weekly columns stay upright and inside the width from 311 px (a 375 px phone) up', () => {
  for (const w of [311, 343, 600]) {
    const g = barGeometry(weekly(), w);
    assert.equal(g.layout, 'vertical', `${w}`);
    for (const t of g.texts) assert.ok(t.x >= 0 && t.x <= w, `${t.text} at ${t.x} of ${w}`);
    assert.equal(g.height, CHART_HEIGHT);
  }
});

test('abbreviated week labels keep the month and a start day', () => {
  assert.equal(shortLabel('30 Nov – 6 Dec'), '30 Nov');
  assert.equal(shortLabel('7–13 Dec'), '7 Dec');
  assert.equal(shortLabel('Overdue'), 'Overdue');
});

test('a single-series bar has its label and its value on one line', () => {
  const g = barGeometry(progress, 320);
  const label = g.texts.find((t) => t.kind === 'label' && t.text === 'Campus Wi-Fi')!;
  const value = g.texts.find((t) => t.kind === 'value')!;
  assert.equal(value.y, label.y);
  assert.equal(value.anchor, 'end');
  assert.equal(value.x, 320);
});

test('isEmpty is true only for a non-blank empty text, and chartText agrees', () => {
  assert.equal(isEmpty(states), false);
  assert.equal(isEmpty({ ...states, empty: '' }), false);
  assert.equal(chartText({ ...states, empty: '' }), chartText(states));
  assert.equal(isEmpty({ ...states, empty: 'Nothing yet.' }), true);
});
