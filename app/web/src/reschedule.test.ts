import assert from 'node:assert/strict';
import { test } from 'node:test';
import { kindLabel, type RequestView, termsRows } from './changes.ts';
import { approveAllText, rescheduleBatches, sentText, waitingTargets } from './reschedule.ts';

test('termsRows shows from → to for both dates and the reason', () => {
  const terms = {
    from: { plannedStart: '2026-12-01', dueOn: '2026-12-10' },
    to: { plannedStart: '2026-12-07', dueOn: '2026-12-16' },
    cause: { kind: 'pushed', afterTaskId: null, lateDays: 4 },
  };
  assert.deepEqual(termsRows('reschedule_task', terms, { rescheduleReason: 'starts after Curriculum map, forecast 4 working days late' }), [
    { label: 'Planned start', from: '2026-12-01', to: '2026-12-07' },
    { label: 'Due date', from: '2026-12-10', to: '2026-12-16' },
    { label: 'Reason', from: '', to: 'starts after Curriculum map, forecast 4 working days late' },
  ]);
  // A task without a planned start keeps none; with no worded reason, none is shown.
  assert.deepEqual(termsRows('reschedule_task', { from: { plannedStart: null, dueOn: '2026-12-10' }, to: { plannedStart: null, dueOn: '2026-12-11' }, cause: { kind: 'overdue' } }), [
    { label: 'Due date', from: '2026-12-10', to: '2026-12-11' },
  ]);
  // An overdue task keeps its planned start: only the due date is listed.
  assert.deepEqual(termsRows('reschedule_task', { from: { plannedStart: '2026-11-01', dueOn: '2026-11-05' }, to: { plannedStart: '2026-11-01', dueOn: '2026-11-29' }, cause: { kind: 'overdue' } }, { rescheduleReason: 'overdue' }), [
    { label: 'Due date', from: '2026-11-05', to: '2026-11-29' },
    { label: 'Reason', from: '', to: 'overdue' },
  ]);
  assert.equal(kindLabel('reschedule_task'), 'Reschedule a task');
});

test('a change of planned start and links is shown beside what is in force, by task name', () => {
  const rows = termsRows('amend_task', { plannedStart: '2026-12-03', startsAfter: ['b', 'zz'], reason: 'r' }, {
    title: 'A', plannedStart: null, startsAfter: ['a'], taskTitles: { a: 'Survey', b: 'Curriculum map' },
  });
  assert.deepEqual(rows, [
    { label: 'Planned start', from: 'No start date', to: '2026-12-03' },
    { label: 'Starts after', from: 'Survey', to: 'Curriculum map, a task you cannot see' },
  ]);
  assert.deepEqual(termsRows('amend_task', { plannedStart: null, startsAfter: [] }, { plannedStart: '2026-12-01', startsAfter: [] }), [
    { label: 'Planned start', from: '2026-12-01', to: 'No start date' },
    { label: 'Starts after', from: 'None', to: 'None' },
  ]);
  assert.deepEqual(termsRows('authorise_proposal', { dueOn: '2026-12-10', plannedStart: '2026-12-01', startsAfter: ['b'] }, { taskTitles: { b: 'Curriculum map' } }), [
    { label: 'Planned start', from: '', to: '2026-12-01' },
    { label: 'Due date', from: '', to: '2026-12-10' },
    { label: 'Starts after', from: '', to: 'Curriculum map' },
  ]);
  assert.deepEqual(termsRows('set_own_dates', { dueOn: '2026-12-10', plannedStart: '2026-12-01', reason: 'r' }, { dueOn: '2026-12-08' }), [
    { label: 'Planned start', from: '', to: '2026-12-01' },
    { label: 'Due date', from: '2026-12-08', to: '2026-12-10' },
    { label: 'Reason', from: '', to: 'r' },
  ]);
  assert.deepEqual(termsRows('amend_shared_item', { plannedStart: '2026-12-01', dueOn: '2026-12-10', reason: 'Rescheduled from the forecast.' }, { plannedStart: null, dueOn: '2026-12-05' }), [
    { label: 'Planned start', from: 'No start date', to: '2026-12-01' },
    { label: 'Due date', from: '2026-12-05', to: '2026-12-10' },
    { label: 'Reason', from: '', to: 'Rescheduled from the forecast.' },
  ]);
});

const req = (over: Partial<RequestView>): RequestView => ({
  id: 'r1', kind: 'reschedule_task', target: { kind: 'task', id: 't1' }, version: 1, status: 'pending', requiredApprovals: 1, approvals: [],
  terms: {}, reason: null, outcomeReason: null, submittedBy: 'Pat', submittedAt: '2026-11-29T01:00:00Z', mayApprove: true, mayRevise: false,
  mayWithdraw: false, why: null, batchId: 'b1', ...over,
});

test('waiting reschedules are grouped by batch, the ones this person may approve', () => {
  const list = [
    req({ id: 'r1', batchId: 'b1' }),
    req({ id: 'r2', batchId: 'b1', target: { kind: 'task', id: 't2' } }),
    req({ id: 'r3', batchId: 'b2', mayApprove: false }),
    req({ id: 'r4', kind: 'amend_task', batchId: null }),
    req({ id: 'r5', kind: 'amend_shared_item', batchId: 'b3', target: { kind: 'shared_item', id: 's1' }, terms: { cause: { kind: 'overdue' } } }),
    req({ id: 'r6', kind: 'amend_shared_item', batchId: null, target: { kind: 'shared_item', id: 's2' } }),
  ];
  // Oldest batch first, whatever order the list comes in (newest first).
  list.push(req({ id: 'r0', batchId: 'b0', submittedAt: '2026-11-28T01:00:00Z' }));
  assert.deepEqual(rescheduleBatches(list).map((b) => [b.batchId, b.requests.map((r) => r.id), b.mayApprove]), [
    ['b0', ['r0'], true],
    ['b1', ['r1', 'r2'], true],
    ['b2', ['r3'], false],
    ['b3', ['r5'], true],
  ]);
  // Anything already waiting is marked in the preview, so it is not sent twice.
  assert.deepEqual([...waitingTargets(list)].sort(), ['s1', 's2', 't1', 't2']);
  list.pop();
});

test('the confirmations say how many', () => {
  assert.equal(sentText(2, false), 'Sent for approval: 2 tasks');
  assert.equal(sentText(1, false), 'Sent for approval: 1 task');
  assert.equal(sentText(3, true), 'Sent for approval: 3 shared items');
  assert.equal(
    approveAllText([
      { outcome: 'applied', title: 'A' },
      { outcome: 'waiting', title: 'B' },
      { outcome: 'refused', title: 'C', reason: "This task's dates changed after the reschedule was proposed." },
      { outcome: 'refused', reason: 'Gone.' },
    ], false),
    "1 applied, 1 waiting for more approvals, 2 not approved. C: This task's dates changed after the reschedule was proposed. A task: Gone.",
  );
  assert.equal(approveAllText([{ outcome: 'refused', reason: 'No.' }], true), '0 applied, 0 waiting for more approvals, 1 not approved. Shared item: No.');
});
