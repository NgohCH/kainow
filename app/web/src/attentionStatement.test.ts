import assert from 'node:assert/strict';
import { test } from 'node:test';
import { allKnown, attentionParts, attentionStatement, attentionWeight, nothingLine } from './attentionStatement.ts';

const none = { overdue: 0, blocked: 0, missedMilestones: 0, significantRisks: 0, missingRole: false, noIndependentEscalation: false, deadlineReview: false };

test('every fact in the fixed order of spec 6.5, with counts in words', () => {
  const f = { overdue: 5, blocked: 2, missedMilestones: 1, significantRisks: 2, missingRole: true, noIndependentEscalation: true, deadlineReview: true };
  assert.equal(
    attentionStatement(f),
    'Needs attention: 5 overdue tasks, 2 blocked tasks, 1 missed milestone, 2 significant risks, a required role is empty, no independent escalation route, deadline review due.',
  );
  assert.deepEqual(attentionParts(f).map((p) => p.key), ['overdue', 'blocked', 'missedMilestones', 'significantRisks', 'missingRole', 'noIndependentEscalation', 'deadlineReview']);
  assert.equal(attentionWeight(f), 7);
});

test('one of each reads in the singular', () => {
  assert.equal(attentionStatement({ ...none, overdue: 1, blocked: 1, significantRisks: 1 }), 'Needs attention: 1 overdue task, 1 blocked task, 1 significant risk.');
});

test('nothing to report says so, with no status word (no "On track")', () => {
  assert.equal(attentionStatement(none), 'Nothing needs attention.');
  assert.equal(attentionWeight(none), 0);
  assert.ok(allKnown(none));
});

test('with some facts unknown, "nothing" is limited to the figures shown', () => {
  const partial = { overdue: 0, blocked: 0 };
  assert.equal(allKnown(partial), false);
  assert.equal(nothingLine(partial), 'Nothing needs attention in the figures shown.');
  assert.equal(attentionStatement({ overdue: 3 }), 'Needs attention: 3 overdue tasks.');
});
