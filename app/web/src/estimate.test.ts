import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PEOPLE_EFFORT_NOTE, formatDays, formatEstimate, overviewEffortLine, parseEstimate, taskEstimateLine } from './estimate.ts';

const WRITE = 'Write an estimate in hours or days, such as 6 h or 1.5 d.';
const RANGE = 'An estimate must be more than 0 and at most 9999 hours.';

test('parseEstimate reads hours and working days', () => {
  for (const text of ['6 h', '6h', '6', '6 hours', ' 6 H ']) assert.deepEqual(parseEstimate(text, 8), { hours: 6 }, text);
  for (const text of ['1.5 d', '1.5d', '1.5 days']) assert.deepEqual(parseEstimate(text, 8), { hours: 12 }, text);
  assert.deepEqual(parseEstimate('1 day', 8), { hours: 8 });
  assert.deepEqual(parseEstimate('1.5 d', 7.5), { hours: 11.25 });
  assert.deepEqual(parseEstimate('0.333 h', 8), { hours: 0.33 });
});

test('parseEstimate refuses blank, unreadable and out-of-range text', () => {
  assert.deepEqual(parseEstimate('', 8), { error: WRITE });
  assert.deepEqual(parseEstimate('abc', 8), { error: WRITE });
  assert.deepEqual(parseEstimate('6 weeks', 8), { error: WRITE });
  assert.deepEqual(parseEstimate('0', 8), { error: RANGE });
  assert.deepEqual(parseEstimate('10000 h', 8), { error: RANGE });
  assert.deepEqual(parseEstimate('9999 h', 8), { hours: 9999 });
});

test('formatEstimate shows days with hours, and hours under a day', () => {
  assert.equal(formatEstimate(12, 8), '1.5 d (12 h)');
  assert.equal(formatEstimate(6, 8), '6 h');
  assert.equal(formatEstimate(11.25, 7.5), '1.5 d (11.25 h)');
  assert.equal(formatEstimate(8, 8), '1 d (8 h)');
});

test('a stored estimate put in the box reads back as the same hours', async () => {
  const { estimateText, readEstimateBox } = await import('./estimate.ts');
  for (const [h, d] of [[12, 8], [12.5, 8], [11.25, 7.5], [0.25, 8], [9999, 24], [8, 8], [40, 7.5]] as const) {
    assert.deepEqual(readEstimateBox(estimateText(h), d), { hours: h, error: null }, `${h} h at ${d} h a day`);
  }
  assert.equal(estimateText(null), '');
  assert.equal(estimateText(12), '12 h');
});

test('taskEstimateLine adds the estimate to the subtasks and leaves a cancelled subtask out', () => {
  const subs = [
    { effortHours: 8, status: 'completed' },
    { effortHours: 4, status: 'in_progress' },
    { effortHours: 40, status: 'cancelled' },
    { effortHours: null, status: 'not_started' },
  ];
  assert.equal(taskEstimateLine({ effortHours: 16 }, subs, 8), 'Estimate: 2 d. Subtasks: 1.5 d. Total: 3.5 d');
  assert.equal(taskEstimateLine({ effortHours: 16 }, [], 8), 'Estimate: 2 d');
  assert.equal(taskEstimateLine({ effortHours: null }, subs, 8), 'Subtasks: 1.5 d');
  assert.equal(taskEstimateLine({ effortHours: null }, [{ effortHours: 5, status: 'cancelled' }, { effortHours: null, status: 'not_started' }], 8), null);
  assert.equal(taskEstimateLine({ effortHours: null }, [], 8), null);
});

test('overviewEffortLine says open, done and how many have no estimate, in days', () => {
  const e = (openHours: number, doneHours: number, withoutEstimate: number) => ({ openHours, doneHours, withoutEstimate, byPerson: [] });
  assert.equal(overviewEffortLine(e(336, 144, 6), 8), 'Estimated effort: 42 d open · 18 d done · 6 tasks without an estimate');
  assert.equal(overviewEffortLine(e(12, 0, 1), 8), 'Estimated effort: 1.5 d open · 0 d done · 1 task without an estimate');
  assert.equal(overviewEffortLine(e(12, 4, 0), 8), 'Estimated effort: 1.5 d open · 0.5 d done');
  assert.equal(formatDays(28, 8), '3.5 d');
});

test('the People note says what the total is not', () => {
  assert.equal(PEOPLE_EFFORT_NOTE, "The total of estimates on their open tasks here. It doesn't show how busy someone is.");
});
