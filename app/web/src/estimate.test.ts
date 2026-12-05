import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatEstimate, parseEstimate } from './estimate.ts';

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
