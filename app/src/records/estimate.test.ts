import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatEstimate, parseEstimate, readEffortHours } from './estimate';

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
  assert.deepEqual(parseEstimate('   ', 8), { error: WRITE });
  assert.deepEqual(parseEstimate('abc', 8), { error: WRITE });
  assert.deepEqual(parseEstimate('6 weeks', 8), { error: WRITE });
  assert.deepEqual(parseEstimate('0', 8), { error: RANGE });
  assert.deepEqual(parseEstimate('0 d', 8), { error: RANGE });
  assert.deepEqual(parseEstimate('10000 h', 8), { error: RANGE });
  assert.deepEqual(parseEstimate('9999 h', 8), { hours: 9999 });
  assert.deepEqual(parseEstimate('1250 d', 8), { error: RANGE });
});

test('formatEstimate shows days with hours, and hours under a day', () => {
  assert.equal(formatEstimate(12, 8), '1.5 d (12 h)');
  assert.equal(formatEstimate(16, 8), '2 d (16 h)');
  assert.equal(formatEstimate(6, 8), '6 h');
  assert.equal(formatEstimate(11.25, 7.5), '1.5 d (11.25 h)');
  assert.equal(formatEstimate(8, 8), '1 d (8 h)');
});

test('readEffortHours: absent or blank is none, a number in range is kept, anything else is a 400', () => {
  assert.equal(readEffortHours(undefined), null);
  assert.equal(readEffortHours(null), null);
  assert.equal(readEffortHours(''), null);
  assert.equal(readEffortHours(12), 12);
  assert.equal(readEffortHours(1.234), 1.23);
  for (const bad of [0, -1, 10000, 'abc', '12', NaN, true]) {
    assert.throws(() => readEffortHours(bad), (e: { status?: number; message: string }) => e.status === 400 && e.message === RANGE, String(bad));
  }
});
