import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OVERVIEW_LABELS, waitingCount } from './overviewCounts.ts';

test('an Owner or Sponsor sees waiting proposals as theirs to review', () => {
  assert.deepEqual(waitingCount(40, true), { label: 'Waiting for your authorisation', meaning: 'review', word: 'Needs review' });
  assert.deepEqual(waitingCount(0, true), { label: 'Waiting for your authorisation' });
});

test('anyone else sees them as plain text, waiting for someone else (U15)', () => {
  assert.deepEqual(waitingCount(40, false), { label: 'Proposals waiting for the Owner or Sponsor' });
});

test('every Overview count states its scope (U03)', () => {
  assert.match(OVERVIEW_LABELS.overdue, /in this project/);
  assert.match(OVERVIEW_LABELS.dueTiles, /14 days/);
  assert.match(OVERVIEW_LABELS.needsYou, /you/);
  assert.match(OVERVIEW_LABELS.dueSoon, /7 days/);
});
