import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type ChangeKind, approvalsLine, isPastDay, kindLabel, sharedItemCurrent, termsRows, todayUtc8, waitingLine } from './changes.ts';

test('the approvals line counts approvals and names who gave them', () => {
  assert.equal(approvalsLine({ requiredApprovals: 2, approvals: [{ name: 'Ann' }] }), 'Approvals 1 of 2: Ann');
  assert.equal(approvalsLine({ requiredApprovals: 3, approvals: [{ name: 'Ann' }, { name: 'Bo' }] }), 'Approvals 2 of 3: Ann, Bo');
  // An outside approver carries the mark in text (D147 known issue (i), fixed).
  assert.equal(
    approvalsLine({ requiredApprovals: 3, approvals: [{ name: 'Ann', outside: false, outsideDomain: null }, { name: 'Jane Tan', outside: true, outsideDomain: 'partnerco.example' }] }),
    'Approvals 2 of 3: Ann, Jane Tan · External Partner · partnerco.example',
  );
  assert.equal(approvalsLine({ requiredApprovals: 2, approvals: [] }), 'Approvals 0 of 2');
});

test('every kind of change has a plain label', () => {
  const kinds: ChangeKind[] = ['authorise_proposal', 'amend_task', 'cancel_task', 'supersede_decision', 'withdraw_decision', 'deadline_review', 'reconcile_completion', 'risk_handover', 'approve_output'];
  const labels = kinds.map(kindLabel);
  assert.equal(new Set(labels).size, 9);
  assert.equal(kindLabel('approve_output'), 'Approve an output version');
  assert.ok(labels.every((l) => l.length > 0));
  assert.equal(kindLabel('cancel_task'), 'Cancel a task');
});

test('an amendment shows only what changes, side by side', () => {
  const rows = termsRows('amend_task', { dueOn: '2026-12-15', reason: 'Supplier is late' }, { dueOn: '2026-12-01', title: 'Order stock' });
  assert.deepEqual(rows, [{ label: 'Due date', from: '2026-12-01', to: '2026-12-15' }]);
});

test('an amendment can change the wording and the assignee', () => {
  const rows = termsRows('amend_task', { title: 'Order more stock', assigneeId: 'u2', reason: 'x' }, { title: 'Order stock', names: { u1: 'Ann', u2: 'Bo' }, assigneeId: 'u1' });
  assert.deepEqual(rows, [
    { label: 'Wording', from: 'Order stock', to: 'Order more stock' },
    { label: 'Assignee', from: 'Ann', to: 'Bo' },
  ]);
});

test('a new subtask is shown as an addition', () => {
  const rows = termsRows('amend_task', { addSubtask: { title: 'Call supplier', inviteEmail: 'x@example.org', dueOn: '2026-12-10' }, reason: 'r' }, {});
  assert.deepEqual(rows, [
    { label: 'New subtask', from: '', to: 'Call supplier' },
    { label: 'Assignee', from: '', to: 'x@example.org (invited)' },
    { label: 'Due date', from: '', to: '2026-12-10' },
  ]);
});

test('a description is shown beside the one in force; clearing it says so', () => {
  assert.deepEqual(termsRows('amend_task', { description: 'New text' }, { description: null }), [{ label: 'Description', from: 'No description', to: 'New text' }]);
  assert.deepEqual(termsRows('amend_task', { description: null }, { description: 'Old text' }), [{ label: 'Description', from: 'Old text', to: 'No description' }]);
  assert.deepEqual(termsRows('amend_task', { description: 'New text' }, {}), [{ label: 'Description', from: '', to: 'New text' }]);
  assert.deepEqual(termsRows('amend_task', { addSubtask: { title: 'Part', description: 'How' } }, {}), [{ label: 'New subtask', from: '', to: 'Part' }, { label: 'Description', from: '', to: 'How' }]);
  assert.deepEqual(termsRows('authorise_proposal', { description: 'Detail' }, {}), [{ label: 'Description', from: '', to: 'Detail' }]);
  assert.deepEqual(termsRows('authorise_proposal', { description: null }, {}), [{ label: 'Description', from: '', to: 'No description' }]);
});

test('a cancellation shows the reason and what happens to each subtask', () => {
  const rows = termsRows('cancel_task', { reason: 'No longer needed', subtasks: { s1: 'cancel', s2: 'keep' } }, { subtaskTitles: { s1: 'Draft', s2: 'Review' } });
  assert.deepEqual(rows, [
    { label: 'Reason', from: '', to: 'No longer needed' },
    { label: 'Subtask: Draft', from: 'Unfinished', to: 'Cancel' },
    { label: 'Subtask: Review', from: 'Unfinished', to: 'Keep' },
  ]);
});

test('a deadline review shows the due date', () => {
  assert.deepEqual(termsRows('deadline_review', { dueOn: '2027-01-31' }, { dueOn: '2026-11-30' }), [{ label: 'Due date', from: '2026-11-30', to: '2027-01-31' }]);
});

test('replacing a decision shows the old and new wording; withdrawing shows the reason and the work flagged', () => {
  assert.deepEqual(termsRows('supersede_decision', { statement: 'Use B', reason: 'A failed', affected: [{ kind: 'task', id: 't' }] }, { statement: 'Use A' }), [
    { label: 'Decision', from: 'Use A', to: 'Use B' },
    { label: 'Reason', from: '', to: 'A failed' },
    { label: 'Work to review', from: '', to: '1 item' },
  ]);
  assert.deepEqual(termsRows('withdraw_decision', { reason: 'Moot', affected: [] }, {}), [
    { label: 'Reason', from: '', to: 'Moot' },
    { label: 'Work to review', from: '', to: 'None' },
  ]);
});

test('a request still needing approvals says how many', () => {
  assert.equal(waitingLine({ requiredApprovals: 2, approvals: [{}] }), 'Waiting for 1 more approval');
  assert.equal(waitingLine({ requiredApprovals: 3, approvals: [{}] }), 'Waiting for 2 more approvals');
});

test('a due date is past only when before today in Malaysia', () => {
  const now = Date.parse('2026-11-09T17:00:00Z'); // 10 November, 01:00 in UTC+8
  assert.equal(todayUtc8(now), '2026-11-10');
  assert.equal(isPastDay('2026-11-09', now), true);
  assert.equal(isPastDay('2026-11-10', now), false);
  assert.equal(isPastDay('', now), false);
});

test('the closing summary says how many items still need a disposition', async () => {
  const { closureSummary } = await import('./changes.ts');
  assert.equal(closureSummary({ ready: true, missing: [] }), 'Ready to close.');
  assert.equal(closureSummary({ ready: false, missing: [{ kind: 'task', id: 'a', why: 'x' }] }), '1 item still needs a disposition.');
  const three = [1, 2, 3].map((n) => ({ kind: 'task', id: String(n), why: 'x' }));
  assert.equal(closureSummary({ ready: false, missing: three }), '3 items still need a disposition.');
});

test('the waiting-requests line says so plainly when the count is unknown', async () => {
  const { waitingRequestsText } = await import('./changes.ts');
  assert.equal(waitingRequestsText(0), 'No requests are waiting, so this changes nothing already in progress.');
  assert.equal(waitingRequestsText(1), '1 request is waiting and will be affected.');
  assert.equal(waitingRequestsText(4), '4 requests are waiting and will be affected.');
  assert.equal(waitingRequestsText(null), 'The number of waiting requests could not be loaded; Keep is the safe choice.');
});

test('termsRows for finance requests', () => {
  assert.deepEqual(termsRows('set_budget', { amount: '120000', reason: 'Scope grew' }, { currency: 'MYR' }), [
    { label: 'Budget', from: '', to: 'MYR 120,000.00' },
    { label: 'Reason', from: '', to: 'Scope grew' },
  ]);
  const rows = termsRows('finance_adjustment', { type: 'conversion', amount: '1250.5', rate: '4.2', rateOn: '2026-11-01', reason: 'Converted' }, { currency: 'MYR' });
  assert.deepEqual(rows.slice(0, 2), [
    { label: 'Kind', from: '', to: 'Conversion' },
    { label: 'Amount', from: '', to: 'MYR 1,250.50' },
  ]);
});

test('termsRows shows a finance amount without a code when the currency is unknown', () => {
  assert.deepEqual(termsRows('set_budget', { amount: '500' }, {}), [{ label: 'Budget', from: '', to: '500.00' }]);
});

test('a change to a shared item shows its wording, due date and stage now beside the proposed ones, stages by name (D144)', () => {
  const stages = [{ id: 's1', name: 'Self-study' }, { id: 's2', name: 'Site visit' }];
  const item = { title: 'Submit the self-study report', description: null, dueOn: '2026-12-10', stage: { id: 's1', name: 'Self-study' } };
  const rows = termsRows('amend_shared_item', { title: 'Submit the final self-study report', dueOn: '2026-12-17', stageId: 's2', reason: 'Panel moved' }, sharedItemCurrent(item, stages));
  assert.deepEqual(rows, [
    { label: 'Wording', from: 'Submit the self-study report', to: 'Submit the final self-study report' },
    { label: 'Due date', from: '2026-12-10', to: '2026-12-17' },
    { label: 'Stage', from: 'Self-study', to: 'Site visit' },
    { label: 'Reason', from: '', to: 'Panel moved' },
  ]);
  // Taken out of its stage, and an item with no stage given one.
  assert.deepEqual(termsRows('amend_shared_item', { stageId: null, reason: 'r' }, sharedItemCurrent(item, stages)).find((r) => r.label === 'Stage'), { label: 'Stage', from: 'Self-study', to: 'No stage' });
  assert.deepEqual(termsRows('amend_shared_item', { stageId: 's2', reason: 'r' }, sharedItemCurrent({ ...item, stage: null }, stages)).find((r) => r.label === 'Stage'), { label: 'Stage', from: 'No stage', to: 'Site visit' });
});
