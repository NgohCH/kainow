import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TimelineLine } from '../dashboard.ts';
import { timelineListRows, timelineMonth } from './timelineList.ts';

const line = (day: string, label = 'x'): TimelineLine => ({ day, kind: 'tasks_due', label });

test('timelineMonth gives the month in words and the year', () => {
  assert.equal(timelineMonth('2026-12-07'), 'December 2026');
  assert.equal(timelineMonth('2027-01-31'), 'January 2027');
});

test('the Timeline list is one row set: months in date order, Today after the lines on or before today', () => {
  const rows = timelineListRows(
    [
      { month: '2026-11', lines: [line('2026-11-20')] },
      { month: '2026-12', lines: [line('2026-12-03'), line('2026-12-07'), line('2026-12-15')] },
      { month: '2027-01', lines: [line('2027-01-04')] },
    ],
    [],
    '2026-12-07',
  );
  assert.deepEqual([...new Set(rows.map((r) => r.month))], ['2026-11', '2026-12', '2027-01']);
  assert.deepEqual(rows.map((r) => (r.item.today ? 'TODAY' : r.item.line.day)), ['2026-11-20', '2026-12-03', '2026-12-07', 'TODAY', '2026-12-15', '2027-01-04']);
  assert.equal(rows.filter((r) => r.item.today).length, 1);
});

test('hidden kinds drop their lines; a month with nothing left has no rows; Today stays', () => {
  const rows = timelineListRows(
    [
      { month: '2026-10', lines: [{ day: '2026-10-02', kind: 'risk_review', label: 'r' }] },
      { month: '2026-12', lines: [line('2026-12-15')] },
    ],
    ['risk_review'],
    '2026-12-07',
  );
  assert.deepEqual(rows.map((r) => [r.month, r.item.today]), [['2026-12', true], ['2026-12', false]]);
});

test('Today gets a month of its own when no line falls in it', () => {
  const rows = timelineListRows([{ month: '2027-02', lines: [line('2027-02-01')] }], [], '2026-12-07');
  assert.deepEqual(rows.map((r) => r.month), ['2026-12', '2027-02']);
});
