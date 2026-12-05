import assert from 'node:assert/strict';
import { test } from 'node:test';
import { termsRows } from './changes.ts';
import {
  PICK_LEAD_DAYS, PICK_ONE_END, PICK_WEEKDAYS, PICK_WORKING_DAYS, TOO_MANY_COPIES, TOO_MANY_UNTIL,
  copiesUntil, describeRule, emptyRecurrence, readRecurrenceForm, recurrenceForm, sameEnd, sameRecurrence, sameRule, untilWarning,
} from './series.ts';

test('a rule and its end in words', () => {
  assert.equal(describeRule({ every: 'week', weekdays: [1] }, { until: '2027-06-30' }), 'every Monday, until 30 Jun 2027');
  assert.equal(describeRule({ every: 'week', weekdays: [4, 1] }, { count: 10 }), 'every Monday and Thursday, 10 times');
  assert.equal(describeRule({ every: 'month', day: 1 }, { until: '2027-01-05' }), 'monthly on day 1, until 5 Jan 2027');
  assert.equal(describeRule({ every: 'month', day: 'last_working_day' }, { count: 1 }), 'monthly on the last working day, 1 time');
  assert.equal(describeRule({ every: 'working_days', n: 3 }, { count: 4 }), 'every 3 working days, 4 times');
  assert.equal(describeRule({ every: 'working_days', n: 1 }, { count: 2 }), 'every working day, 2 times');
  assert.equal(describeRule({ every: 'week', weekdays: [1, 3, 5] }, { count: 2 }), 'every Monday, Wednesday and Friday, 2 times');
});

test('the Repeats form reads as the server takes it, with its default lead time of 5', () => {
  assert.deepEqual(readRecurrenceForm(emptyRecurrence()), { recurrence: { rule: { every: 'week', weekdays: [1] }, end: { count: 10 }, leadDays: 5 }, error: null });
  const monthly = { ...emptyRecurrence(), every: 'month' as const, monthDay: 'last', endKind: 'until' as const, until: '2027-06-30', leadDays: '0' };
  assert.deepEqual(readRecurrenceForm(monthly).recurrence, { rule: { every: 'month', day: 'last_working_day' }, end: { until: '2027-06-30' }, leadDays: 0 });
  assert.deepEqual(readRecurrenceForm({ ...emptyRecurrence(), every: 'working_days', n: '3' }).recurrence?.rule, { every: 'working_days', n: 3 });
});

test('the Repeats form refuses with the server words', () => {
  const err = (over: object) => readRecurrenceForm({ ...emptyRecurrence(), ...over }).error;
  assert.equal(err({ weekdays: [] }), PICK_WEEKDAYS);
  assert.equal(err({ every: 'working_days', n: '61' }), PICK_WORKING_DAYS);
  assert.equal(err({ endKind: 'until', until: '' }), PICK_ONE_END);
  assert.equal(err({ count: '0' }), PICK_ONE_END);
  assert.equal(err({ count: '105' }), TOO_MANY_COPIES);
  assert.equal(err({ leadDays: '31' }), PICK_LEAD_DAYS);
});

test('a series read back into the form gives the same terms', () => {
  const r = { rule: { every: 'week' as const, weekdays: [2, 4] }, end: { until: '2027-03-31' }, leadDays: 3 };
  assert.deepEqual(readRecurrenceForm(recurrenceForm(r)).recurrence, r);
});

test('an until end giving more than 104 copies is warned about', () => {
  // Every working day from Monday 9 Nov 2026: 104 copies end on Thursday 1 Apr 2027.
  assert.equal(copiesUntil({ every: 'working_days', n: 1 }, '2026-11-09', '2027-04-01'), 104);
  assert.equal(copiesUntil({ every: 'week', weekdays: [1] }, '2026-11-09', '2026-11-30'), 4);
  assert.equal(copiesUntil({ every: 'month', day: 1 }, '2026-11-09', '2027-02-01'), 4, '9 Nov, then 1 Dec, 1 Jan and 1 Feb');
  const daily = { ...emptyRecurrence(), every: 'working_days' as const, endKind: 'until' as const, until: '2027-04-01' };
  assert.equal(untilWarning(daily, '2026-11-09'), null);
  assert.equal(untilWarning({ ...daily, until: '2027-04-02' }, '2026-11-09'), TOO_MANY_UNTIL);
  assert.equal(untilWarning({ ...daily, endKind: 'count' }, '2026-11-09'), null);
});

test('a change to a series is set out term by term; a stop gives its reason', () => {
  const rows = termsRows('amend_series', { assigneeId: 'b', effortHours: 3, recurrence: { rule: { every: 'week', weekdays: [1] }, end: { count: 4 }, leadDays: 2 }, title: 'New', reason: 'Why' }, { names: { b: 'Bob' } });
  assert.deepEqual(rows.map((r) => [r.label, r.to]), [
    ['Wording', 'New'],
    ['Assignee', 'Bob'],
    ['Estimate', '3 h'],
    ['Repeats', 'every Monday, 4 times'],
    ['Create each copy', "2 working days before it's due"],
    ['Reason', 'Why'],
  ]);
  assert.deepEqual(termsRows('stop_series', { reason: 'Done' }).map((r) => [r.label, r.to]), [['Reason', 'Done']]);
});

test('rules are compared by meaning: a rule read back from jsonb, keys reordered, is unchanged, so the Change form sends none', () => {
  // Postgres jsonb puts shorter keys first: {"day":1,"every":"month"} and {"n":3,"every":"working_days"}.
  const monthly = JSON.parse('{"rule":{"day":1,"every":"month"},"end":{"count":6},"leadDays":5}');
  const everyThree = JSON.parse('{"rule":{"n":3,"every":"working_days"},"end":{"until":"2027-03-31"},"leadDays":2}');
  for (const stored of [monthly, everyThree]) {
    const typed = readRecurrenceForm(recurrenceForm(stored)).recurrence;
    assert.ok(typed && JSON.stringify(typed.rule) !== JSON.stringify(stored.rule), 'the text differs');
    assert.ok(typed && sameRecurrence(typed, stored), 'the meaning is the same: no rule is sent');
  }
  assert.ok(sameRule({ every: 'week', weekdays: [3, 1] }, { every: 'week', weekdays: [1, 3] }));
  assert.ok(!sameRule({ every: 'month', day: 1 }, { every: 'month', day: 'last_working_day' }));
  assert.ok(!sameRule({ every: 'working_days', n: 2 }, { every: 'working_days', n: 3 }));
  assert.ok(!sameEnd({ count: 2 }, { until: '2027-01-01' }));
  assert.ok(!sameRecurrence({ rule: { every: 'month', day: 1 }, end: { count: 6 }, leadDays: 5 }, { ...monthly, leadDays: 4 }));
});
