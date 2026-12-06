import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { contractNo, nextOccurrence, noticeDeadline, OPEN_FOR_REMINDERS, readRepeat, renewalDecisionDue, renewedEnd, type Repeat } from './rules';

const status = (fn: () => unknown): number | undefined => {
  try {
    fn();
    return undefined;
  } catch (err) {
    return (err as { getStatus?: () => number }).getStatus?.();
  }
};

describe('contract rules (D167)', () => {
  test('contract numbers are C- and at least four digits', () => {
    assert.equal(contractNo(1), 'C-0001');
    assert.equal(contractNo(142), 'C-0142');
    assert.equal(contractNo(9999), 'C-9999');
    assert.equal(contractNo(12345), 'C-12345');
  });

  test('notice deadline is the end date minus the notice days, calendar days', () => {
    assert.equal(noticeDeadline('2027-03-31', 57), '2027-02-02');
    assert.equal(noticeDeadline('2027-03-31', null), null);
    assert.equal(noticeDeadline(null, 30), null);
  });

  test('renewal length: whole months when the term runs to the day before the same day of the month, else days (Call 4)', () => {
    assert.equal(renewedEnd('2026-04-01', '2027-03-31'), '2028-03-31');
    assert.equal(renewedEnd('2026-04-03', '2026-05-12'), '2026-06-21'); // 40 days on
    assert.equal(renewedEnd('2026-01-15', '2026-04-14'), '2026-07-14'); // 3 months
  });

  test('renewal decision is due on the notice deadline, else 30 days before the end', () => {
    assert.equal(renewalDecisionDue('2027-03-31', 57), '2027-02-02');
    assert.equal(renewalDecisionDue('2027-03-31', null), '2027-03-01');
  });

  test('open for reminders: pending, active, expired, terminated', () => {
    assert.deepEqual([...OPEN_FOR_REMINDERS], ['pending_conditions', 'active', 'expired', 'terminated']);
  });

  test('readRepeat: none, the three rules, ends, and plain refusals', () => {
    assert.equal(readRepeat(undefined), null);
    assert.equal(readRepeat(null), null);
    assert.deepEqual(readRepeat({ rule: { every: 'week' } }), { rule: { every: 'week' } });
    assert.deepEqual(readRepeat({ rule: { every: 'month', day: 'last' }, end: { count: 12 } }), { rule: { every: 'month', day: 'last' }, end: { count: 12 } });
    assert.deepEqual(readRepeat({ rule: { every: 'year' }, end: { until: '2030-01-01' } }), { rule: { every: 'year' }, end: { until: '2030-01-01' } });
    for (const bad of [
      {},
      'weekly',
      { rule: { every: 'day' } },
      { rule: { every: 'month', day: 29 } },
      { rule: { every: 'month', day: 0 } },
      { rule: { every: 'month' } },
      { rule: { every: 'week' }, end: { count: 0 } },
      { rule: { every: 'week' }, end: { count: 105 } },
      { rule: { every: 'week' }, end: { count: 2, until: '2030-01-01' } },
      { rule: { every: 'week' }, end: { until: '2030-02-30' } },
      { rule: { every: 'week' }, end: {} },
    ]) {
      assert.equal(status(() => readRepeat(bad)), 400, JSON.stringify(bad));
    }
  });

  test('weekly steps 7 days', () => {
    const r: Repeat = { rule: { every: 'week' } };
    assert.equal(nextOccurrence(r, '2026-12-28', '2026-12-28', 1), '2027-01-04');
  });

  test('monthly on the last day crosses February', () => {
    const r: Repeat = { rule: { every: 'month', day: 'last' } };
    assert.equal(nextOccurrence(r, '2027-01-31', '2027-01-31', 1), '2027-02-28');
    assert.equal(nextOccurrence(r, '2027-01-31', '2027-02-28', 2), '2027-03-31');
    assert.equal(nextOccurrence(r, '2028-01-31', '2028-01-31', 1), '2028-02-29');
  });

  test('monthly on a day keeps the day', () => {
    const r: Repeat = { rule: { every: 'month', day: 15 } };
    assert.equal(nextOccurrence(r, '2026-12-15', '2026-12-15', 1), '2027-01-15');
  });

  test('yearly from 29 February falls on 28 February, and on 29 February again in a leap year', () => {
    const r: Repeat = { rule: { every: 'year' } };
    assert.equal(nextOccurrence(r, '2028-02-29', '2028-02-29', 1), '2029-02-28');
    assert.equal(nextOccurrence(r, '2028-02-29', '2031-02-28', 4), '2032-02-29');
  });

  test('a count end returns null after the last; an until end after the date', () => {
    const counted: Repeat = { rule: { every: 'week' }, end: { count: 3 } };
    assert.equal(nextOccurrence(counted, '2027-01-04', '2027-01-11', 2), '2027-01-18');
    assert.equal(nextOccurrence(counted, '2027-01-04', '2027-01-18', 3), null);
    const until: Repeat = { rule: { every: 'week' }, end: { until: '2027-01-17' } };
    assert.equal(nextOccurrence(until, '2027-01-04', '2027-01-04', 1), '2027-01-11');
    assert.equal(nextOccurrence(until, '2027-01-04', '2027-01-11', 2), null);
  });
});
