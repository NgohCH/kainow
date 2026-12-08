import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QUESTION_STATUS_LABEL, RISK_STATUS_LABEL, SEVERITY_LABEL, TASK_STATUS_LABEL, defaultDueOn, historyLine, likelyAssignee, splitNames } from './records.ts';

test('record states and severities read as words', () => {
  assert.deepEqual(Object.values(TASK_STATUS_LABEL), ['Not started', 'In progress', 'Blocked', 'Completed', 'Cancelled']);
  assert.deepEqual(Object.values(QUESTION_STATUS_LABEL), ['Open', 'Answered', 'Resolved', 'Withdrawn']);
  assert.deepEqual(Object.values(RISK_STATUS_LABEL), ['Open', 'Mitigating', 'Resolved', 'Accepted']);
  assert.deepEqual(Object.values(SEVERITY_LABEL), ['Low', 'Medium', 'High', 'Critical']);
});

test('a written name suggests one person, or nobody when unsure', () => {
  const people = [
    { userId: 'a', displayName: 'Su Ling Tan', email: 'suling.tan@example.com' },
    { userId: 'b', displayName: 'Daniel Wong', email: 'daniel@example.com' },
    { userId: 'c', displayName: 'Daniel Lee', email: 'jlee@example.com' },
  ];
  assert.equal(likelyAssignee('Ms Su Ling', people), 'a');
  assert.equal(likelyAssignee('Mr Daniel', people), null, 'two people called Daniel');
  assert.equal(likelyAssignee('Daniel Lee', people), 'c', 'the exact name the people picker sends');
  assert.equal(likelyAssignee('Load Person 002', [{ userId: 'x', displayName: 'Load Person 002', email: 'load-002@example.org' }, { userId: 'y', displayName: 'Load Person 003', email: 'load-003@example.org' }]), 'x');
  assert.equal(likelyAssignee('Puan Nora', people), null);
  assert.equal(likelyAssignee(null, people), null);
});

test('several people named in one owner are split', () => {
  assert.deepEqual(splitNames('Puan Aminah and Puan Zarina Hassan; Mr Daniel for overall coordination'), [
    'Puan Aminah',
    'Puan Zarina Hassan',
    'Mr Daniel for overall coordination',
  ]);
  assert.deepEqual(splitNames('Ann, Ben & Chen (EMS team)'), ['Ann', 'Ben', 'Chen']);
  assert.deepEqual(splitNames(null), []);
  assert.deepEqual(splitNames('Ann'), ['Ann']);
});

test('the due reading fills the date when it is a day or a range', () => {
  const base = { reason: null, note: null, event: null };
  assert.equal(defaultDueOn({ ...base, state: 'exact', earliest: '2026-11-20', latest: '2026-11-20' }), '2026-11-20');
  assert.equal(defaultDueOn({ ...base, state: 'range', earliest: '2026-11-18', latest: '2026-11-20' }), '2026-11-20');
  assert.equal(defaultDueOn({ ...base, state: 'event', earliest: null, latest: null, event: 'after the audit' }), null);
  assert.equal(defaultDueOn({ ...base, state: 'needs_date', earliest: null, latest: null }), null);
});

test('a task history line says what happened, who did it and why', () => {
  const at = '2026-11-09T02:00:00.000Z';
  assert.equal(historyLine({ kind: 'authorised', from: null, to: 'not_started', note: 'Split at authorisation', overrideReason: null, actor: 'Owner', at }), 'Authorised by Owner, 9 Nov 2026: Split at authorisation');
  assert.equal(historyLine({ kind: 'blocked', from: 'in_progress', to: 'blocked', note: 'Waiting for finance', overrideReason: null, actor: 'Ann', at }), 'Blocked by Ann, 9 Nov 2026: Waiting for finance');
  assert.equal(historyLine({ kind: 'started', from: 'not_started', to: 'in_progress', note: null, overrideReason: null, actor: 'Ann', at }), 'Started by Ann, 9 Nov 2026');
  assert.equal(
    historyLine({ kind: 'completed', from: 'in_progress', to: 'completed', note: 'Done', overrideReason: 'Finance part dropped', actor: 'PM', at }),
    'Completed by PM, 9 Nov 2026: Done (override: Finance part dropped)',
  );
  assert.equal(historyLine({ kind: 'amended', from: 'in_progress', to: 'in_progress', note: 'Clearer', overrideReason: null, actor: 'PM', at }), 'Changed by PM, 9 Nov 2026: Clearer');
  assert.equal(historyLine({ kind: 'deadline_reviewed', from: 'blocked', to: 'blocked', note: null, overrideReason: null, actor: 'PM', at }), 'Deadline reviewed by PM, 9 Nov 2026');
});

test('the task page leads with the next step for the task, when offered (U14)', async () => {
  const { actionsMainFirst, mainTaskAction } = await import('./records.ts');
  assert.equal(mainTaskAction('not_started', ['start', 'block']), 'start');
  assert.equal(mainTaskAction('in_progress', ['block', 'complete']), 'complete');
  assert.equal(mainTaskAction('blocked', ['unblock']), 'unblock');
  assert.equal(mainTaskAction('in_progress', ['block']), null, 'not offered, so not the main one');
  assert.equal(mainTaskAction('completed', ['reopen']), null);
  assert.deepEqual(actionsMainFirst('in_progress', ['block', 'complete']), ['complete', 'block']);
});
