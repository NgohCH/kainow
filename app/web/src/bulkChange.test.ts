import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  type Form, MAX_BULK, approveSummary, checkSummary, groupWaiting, readForm, selectAllOpen, sendLabel, sentSummary, stillPicked, toggle, seriesWaitingKey, workTabWaiting,
} from './bulkChange.ts';

const form = (over: Partial<Form> = {}): Form => ({ what: 'due', assignee: '', email: '', invite: '__invite__', mode: 'shift', date: '', days: '', ...over });

test('finished tasks have no tick box and select-all takes the open ones, up to 100', () => {
  const tasks = [{ id: 'a', status: 'not_started' }, { id: 'b', status: 'completed' }, { id: 'c', status: 'cancelled' }, { id: 'd', status: 'in_progress' }];
  assert.deepEqual(selectAllOpen(tasks), ['a', 'd']);
  const many = Array.from({ length: 150 }, (_, i) => ({ id: `t${i}`, status: 'not_started' }));
  assert.equal(selectAllOpen(many).length, MAX_BULK);
});

test('ticking past the limit changes nothing, unticking always works', () => {
  const full = Array.from({ length: MAX_BULK }, (_, i) => `t${i}`);
  assert.equal(toggle(full, 'extra'), full);
  assert.equal(toggle(full, 't3').length, MAX_BULK - 1);
  assert.deepEqual(toggle(['a'], 'b'), ['a', 'b']);
});

test('a task that is no longer shown or open drops out of the choice', () => {
  assert.deepEqual(stillPicked(['a', 'b', 'c'], [{ id: 'a', status: 'not_started' }, { id: 'b', status: 'completed' }]), ['a']);
});

test('the form gives the change, or what to fix', () => {
  assert.deepEqual(readForm(form({ days: '5' })), { change: { kind: 'due', shift: 5 } });
  assert.deepEqual(readForm(form({ what: 'start', days: '-2' })), { change: { kind: 'start', shift: -2 } });
  assert.deepEqual(readForm(form({ mode: 'set', date: '2026-12-10' })), { change: { kind: 'due', set: '2026-12-10' } });
  assert.deepEqual(readForm(form({ what: 'cancel' })), { change: { kind: 'cancel' } });
  assert.deepEqual(readForm(form({ what: 'assignee', assignee: 'u1' })), { change: { kind: 'assignee', assigneeId: 'u1' } });
  assert.deepEqual(readForm(form({ what: 'assignee', assignee: '__invite__', email: ' new@example.test ' })), { change: { kind: 'assignee', inviteEmail: 'new@example.test' } });
  for (const bad of [form({ days: '' }), form({ days: '0' }), form({ days: '1.5' }), form({ days: '261' }), form({ mode: 'set' }), form({ what: 'assignee' }), form({ what: 'assignee', assignee: '__invite__', email: 'nope' })]) {
    assert.ok('error' in readForm(bad));
  }
});

test('the wording of the check and the send', () => {
  assert.equal(checkSummary([{ taskId: 'a', title: 'A', ok: true }, { taskId: 'b', title: 'B', ok: false, reason: 'Finished' }]), '1 of 2 tasks can be changed. 1 is left out.');
  assert.equal(checkSummary([{ taskId: 'a', title: 'A', ok: true }]), '1 of 1 task can be changed.');
  assert.equal(sendLabel(1), 'Send 1 change for approval');
  assert.equal(sendLabel(12), 'Send 12 changes for approval');
  assert.equal(sentSummary(3, 2), '3 changes sent for approval, as one batch. 2 tasks were left out.');
});

test('requests of one labelled batch are one group; others stand alone', () => {
  const r = (id: string, batchId: string | null, batchLabel: string | null, mayApprove = false) => ({ id, batchId, batchLabel, reason: 'Plan moved', mayApprove });
  const groups = groupWaiting([r('1', 'b', 'Cancel 2 tasks'), r('2', null, null), r('3', 'b', 'Cancel 2 tasks', true), r('4', 'c', null)]);
  assert.deepEqual(groups.map((g) => [g.heading, g.requests.map((x) => x.id), g.mayApprove]), [
    ['Cancel 2 tasks · Plan moved', ['1', '3'], true],
    [null, ['2'], false],
    [null, ['4'], false],
  ]);
});

test('an import batch is grouped as an import, so the Work tab offers Review import, never Approve all', () => {
  const imp = (id: string) => ({ id, batchId: 'i', batchLabel: 'Imported from tasks.csv · 2 tasks waiting', batchKind: 'import' as const, reason: null, mayApprove: true });
  const groups = groupWaiting([imp('1'), imp('2')]);
  assert.deepEqual(groups.map((g) => [g.heading, g.isImport, g.requests.length]), [['Imported from tasks.csv · 2 tasks waiting', true, 2]]);
  assert.equal(groupWaiting([{ id: '3', batchId: 'b', batchLabel: 'Cancel 1 task', batchKind: 'bulk', reason: null, mayApprove: true }])[0].isImport, false);
});

test('the approval line names what was not approved', () => {
  assert.equal(
    approveSummary([{ requestId: '1', taskId: 'a', outcome: 'applied' }, { requestId: '2', taskId: 'b', outcome: 'refused', reason: 'Too late', title: 'B' }]),
    '1 applied, 0 waiting for more approvals, 1 not approved. B: Too late',
  );
});

test('the Work tab waiting box leaves out changes to repeating tasks, which wait with their series (audit M7)', () => {
  const q = (id: string, kind: string, status = 'pending') => ({ id, status, target: { kind } });
  const all = [q('1', 'task'), q('2', 'task_series'), q('3', 'task', 'approved'), q('4', 'decision')];
  assert.deepEqual(workTabWaiting(all).map((r) => r.id), ['1', '4']);
  assert.equal(seriesWaitingKey(all), '2');
  assert.equal(seriesWaitingKey([q('9', 'task_series'), q('2', 'task_series'), q('5', 'task_series', 'approved')]), '2,9');
  assert.equal(seriesWaitingKey([q('2', 'task_series', 'approved')]), '');
});
