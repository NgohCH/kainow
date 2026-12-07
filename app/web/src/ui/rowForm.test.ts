import assert from 'node:assert/strict';
import { test } from 'node:test';
import { closeRowForm, openRowForm, openerId, rowActionTitle, type RowForm } from './rowForm.ts';

test('only one row form is open: opening another replaces the first', () => {
  const a: RowForm = openRowForm(null, 'authorise', 'A');
  const b = openRowForm(a, 'reject', 'B');
  assert.deepEqual(b, { kind: 'reject', id: 'B' });
});

test('closing the form that was opened last returns to its own opener, whatever was open before', () => {
  const b = openRowForm(openRowForm(null, 'authorise', 'A'), 'reject', 'B');
  const closed = closeRowForm(b, { kind: 'reject', id: 'B' }, 'cancel');
  assert.equal(closed.form, null);
  assert.deepEqual(closed.focus, { to: 'opener', elementId: 'reject-B', fallbackId: 'item-B' });
});

test('a finished form returns focus to its row; the report form returns to the row\'s More button', () => {
  assert.deepEqual(closeRowForm({ kind: 'authorise', id: 'A' }, { kind: 'authorise', id: 'A' }, 'done').focus, { to: 'row', elementId: 'item-A', fallbackId: 'item-A' });
  assert.deepEqual(closeRowForm({ kind: 'report', id: 'A' }, { kind: 'report', id: 'A' }, 'cancel').focus, { to: 'opener', elementId: 'more-A', fallbackId: 'item-A' });
  assert.equal(openerId('authorise', 'A'), 'authorise-A');
});

test('closing a form that is no longer the open one changes nothing', () => {
  const b: RowForm = { kind: 'reject', id: 'B' };
  const closed = closeRowForm(b, { kind: 'authorise', id: 'A' }, 'cancel');
  assert.deepEqual(closed, { form: b, focus: null });
});

test('a form is titled with the action and the row it acts on', () => {
  assert.equal(rowActionTitle('Approve', 'A task in Alpha rollout 2026'), 'Approve: A task in Alpha rollout 2026');
  assert.equal(rowActionTitle('Revoke', 'Request by Aisyah Rahman'), 'Revoke: Request by Aisyah Rahman');
});

test('the grant actions open and return focus like the others', () => {
  assert.equal(openerId('approve', 'g1'), 'approve-g1');
  const closed = closeRowForm({ kind: 'revoke', id: 'g1' }, { kind: 'revoke', id: 'g1' }, 'cancel');
  assert.deepEqual(closed.focus, { to: 'opener', elementId: 'revoke-g1', fallbackId: 'item-g1' });
});
