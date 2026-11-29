import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ParentScheduleReply, ParentScheduleRow } from '../dashboard.ts';
import { localText, parentGanttLayout, sharedItemText } from './parentGantt.ts';

const row = (id: string, over: Partial<ParentScheduleRow> = {}): ParentScheduleRow => ({
  id, name: `Sub ${id}`, status: 'active', earliestStart: '2026-12-01', latestDue: '2027-02-10', percentDone: 40,
  forecastFinish: '2027-02-10', lateDays: 0, finishesLast: false, ...over,
});
const reply = (rows: ParentScheduleRow[], over: Partial<ParentScheduleReply> = {}): ParentScheduleReply => ({
  today: '2026-11-29', plannedEnd: '2027-02-28', forecastFinish: '2027-03-14', page: 1, pages: 2, total: 12, rows, ...over,
});

test('each sub-project has its bar, % done, forecast and marks, in words', () => {
  const l = parentGanttLayout(reply([
    row('a', { forecastFinish: '2027-03-14', lateDays: 10, finishesLast: true }),
    row('b'),
    row('c', { earliestStart: null, latestDue: null, forecastFinish: null, percentDone: 0, status: 'draft' }),
  ]));
  const [a, b, c] = l.rows;
  assert.deepEqual(a.labels, ['40% done', 'Forecast finish 14 Mar 2027', 'Forecast: 10 working days late', '◆ Finishes last']);
  assert.ok(a.forecast, 'a forecast past its latest due date is drawn');
  assert.ok(a.bar && a.forecast && a.forecast.x === a.bar.x && a.forecast.width > a.bar.width);
  assert.deepEqual(b.labels, ['40% done', 'Forecast finish 10 Feb 2027']);
  assert.equal(b.forecast, null, 'a forecast on its latest due date adds no bar');
  assert.equal(c.bar, null);
  assert.deepEqual(c.labels, ['0% done', 'No forecast']);
  assert.ok(l.widthRem > 0 && l.todayX > 0 && l.plannedEndX !== null && l.plannedEndX > l.todayX);
  assert.equal(
    l.summary,
    'Forecast finish 14 Mar 2027, planned end 28 Feb 2027. Showing 3 of 12 sub-projects, page 1 of 2. 1 forecast late: Sub a. Finishes last: Sub a.',
  );
});

test('an empty page says so', () => {
  const l = parentGanttLayout(reply([], { total: 0, pages: 1, forecastFinish: null, plannedEnd: null }));
  assert.equal(l.summary, 'No sub-projects to show.');
});

test('an expanded row lists shared items and counts local ones', () => {
  assert.equal(sharedItemText({ sharedItemId: 's', title: 'Fire drill', plannedStart: '2026-12-01', dueOn: '2026-12-10', forecastFinish: '2026-12-16', lateDays: 4, ownDates: true }),
    'Fire drill: 1 Dec 2026 to 10 Dec 2026, forecast 16 Dec 2026 (4 working days late), own dates');
  assert.equal(sharedItemText({ sharedItemId: 's', title: 'Fire drill', plannedStart: null, dueOn: '2026-12-10', forecastFinish: null, lateDays: 0, ownDates: false }),
    'Fire drill: due 10 Dec 2026, no forecast');
  assert.equal(localText(5, 2), '5 local items (2 late)');
  assert.equal(localText(1, 0), '1 local item (0 late)');
});
