import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Calendar } from '../notifications/calendar';
import { type SeriesDates, copiesDue, dueDates, readRecurrence } from './rules';

const cal = (holidays: string[] = []): Calendar => ({ dayCounting: 'working', weekdays: [1, 2, 3, 4, 5], holidays: new Set(holidays) });
const refusal = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    return (e as { message: string }).message;
  }
  return '';
};

describe('readRecurrence', () => {
  const good = { rule: { every: 'week', weekdays: [4, 1, 1] }, end: { count: 5 }, leadDays: 3 };
  test('reads and normalises a rule', () => {
    assert.deepEqual(readRecurrence(good), { rule: { every: 'week', weekdays: [1, 4] }, end: { count: 5 }, leadDays: 3 });
    assert.equal(readRecurrence({ ...good, leadDays: undefined }).leadDays, 5);
  });
  test('refuses with the form words', () => {
    assert.equal(refusal(() => readRecurrence({ ...good, rule: { every: 'week', weekdays: [] } })), 'Choose the days of the week it repeats on.');
    assert.equal(refusal(() => readRecurrence({ ...good, rule: { every: 'month', day: 31 } })), 'Choose a day of the month from 1 to 28, or the last working day.');
    assert.equal(refusal(() => readRecurrence({ ...good, rule: { every: 'working_days', n: 61 } })), 'Choose how many working days apart, from 1 to 60.');
    assert.equal(refusal(() => readRecurrence({ ...good, end: {} })), 'Choose one end: until a date, or a number of times.');
    assert.equal(refusal(() => readRecurrence({ ...good, end: { until: '2027-01-01', count: 3 } })), 'Choose one end: until a date, or a number of times.');
    assert.equal(refusal(() => readRecurrence({ ...good, end: { count: 105 } })), 'A repeating task can make at most 104 copies.');
    assert.equal(refusal(() => readRecurrence({ ...good, leadDays: 31 })), "Create each copy 0 to 30 working days before it's due.");
  });
  test('accepts the last working day', () => {
    assert.deepEqual(readRecurrence({ rule: { every: 'month', day: 'last_working_day' }, end: { until: '2027-03-01' } }).rule, { every: 'month', day: 'last_working_day' });
  });
});

describe('dueDates', () => {
  test('weekly on Monday and Thursday', () => {
    assert.deepEqual(dueDates({ every: 'week', weekdays: [1, 4] }, '2026-11-09', { count: 5 }, cal()), ['2026-11-09', '2026-11-12', '2026-11-16', '2026-11-19', '2026-11-23']);
  });
  test('a Monday holiday moves to the Friday before', () => {
    assert.deepEqual(dueDates({ every: 'week', weekdays: [1] }, '2026-11-09', { count: 3 }, cal(['2026-11-16'])), ['2026-11-09', '2026-11-13', '2026-11-23']);
  });
  test('the last working day of a month ending on a Saturday is the Friday', () => {
    // 31 Jan 2026 is a Saturday; 30 Jan is the Friday.
    const out = dueDates({ every: 'month', day: 'last_working_day' }, '2025-12-31', { count: 3 }, cal());
    assert.deepEqual(out, ['2025-12-31', '2026-01-30', '2026-02-27']);
  });
  test('monthly on a day moves back from a weekend', () => {
    // 1 Nov 2026 is a Sunday: the working day before it is Friday 30 Oct.
    assert.deepEqual(dueDates({ every: 'month', day: 1 }, '2026-10-01', { count: 3 }, cal()), ['2026-10-01', '2026-10-30', '2026-12-01']);
  });
  test('every 3 working days skips a holiday', () => {
    assert.deepEqual(dueDates({ every: 'working_days', n: 3 }, '2026-11-09', { count: 3 }, cal(['2026-11-12'])), ['2026-11-09', '2026-11-13', '2026-11-18']);
  });
  test('count 5 gives 5, and until ends the series', () => {
    assert.equal(dueDates({ every: 'working_days', n: 1 }, '2026-11-09', { count: 5 }, cal()).length, 5);
    assert.deepEqual(dueDates({ every: 'week', weekdays: [1] }, '2026-11-09', { until: '2026-11-23' }, cal()), ['2026-11-09', '2026-11-16', '2026-11-23']);
    assert.deepEqual(dueDates({ every: 'week', weekdays: [1] }, '2026-11-09', { until: '2026-11-22' }, cal()), ['2026-11-09', '2026-11-16']);
  });
  test('an until that would make more than 104 copies is refused', () => {
    assert.equal(
      refusal(() => dueDates({ every: 'working_days', n: 1 }, '2026-11-09', { until: '2027-12-31' }, cal())),
      'A repeating task can make at most 104 copies. Choose an earlier end date.',
    );
    assert.equal(dueDates({ every: 'week', weekdays: [1] }, '2026-11-09', { until: '2028-10-30' }, cal()).length, 104);
  });
});

describe('copiesDue', () => {
  const series = (over: Partial<SeriesDates> = {}): SeriesDates => ({ rule: { every: 'week', weekdays: [1] }, firstDue: '2026-11-09', end: { count: 6 }, lastDue: null, leadDays: 5, ...over });
  test('with lead 5, a date up to 5 working days away is made', () => {
    // Today Mon 9 Nov: 9 Nov is due today, 16 Nov is 5 working days away, 23 Nov is 10.
    assert.deepEqual(copiesDue(series(), cal(), '2026-11-09'), { make: ['2026-11-09', '2026-11-16'], missed: [] });
  });
  test('dates already dealt with are left out; earlier dates not made are missed', () => {
    assert.deepEqual(copiesDue(series({ lastDue: '2026-11-09' }), cal(), '2026-11-17'), { make: ['2026-11-23'], missed: ['2026-11-16'] });
  });
  test('nothing within the lead time', () => {
    assert.deepEqual(copiesDue(series({ firstDue: '2026-12-07', end: { count: 2 } }), cal(), '2026-11-09'), { make: [], missed: [] });
  });
});
