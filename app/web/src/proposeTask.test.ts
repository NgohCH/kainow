import assert from 'node:assert/strict';
import { test } from 'node:test';
import { draftKey, dueWords, emptyProposeTask, hasDraft, keepDraft, mayProposeTask, proposeTaskBody, readDraft, startProposeTask } from './proposeTask.ts';

const people = [{ userId: 'u1', displayName: 'Load Person 002' }, { userId: 'u2', displayName: 'Mei Tan' }];

test('a due date is sent in words the server reads as that exact date', () => {
  assert.equal(dueWords('2026-12-18'), '18 December 2026');
  assert.equal(dueWords('2027-01-05'), '5 January 2027');
  assert.equal(dueWords(''), '');
});

test('the proposal is an action carrying the exact name of the chosen person, so Authorise can match it', () => {
  const body = proposeTaskBody({ ...emptyProposeTask(), text: ' Prepare site survey ', who: 'u2', due: '2026-12-18' }, people, null);
  assert.deepEqual(body, { kind: 'action', text: 'Prepare site survey', owner: 'Mei Tan', due: '18 December 2026', description: '' });
});

test('"Not decided yet" and no date send empty words; more details are sent only when given', () => {
  assert.deepEqual(proposeTaskBody({ ...emptyProposeTask(), text: 'X' }, people, null), { kind: 'action', text: 'X', owner: '', due: '', description: '' });
  const full = proposeTaskBody({ ...emptyProposeTask(), text: 'X', plannedStart: '2026-12-10', startsAfter: ['t1'] }, people, 16);
  assert.equal(full.plannedStart, '2026-12-10');
  assert.deepEqual(full.startsAfter, ['t1']);
  assert.equal(full.effortHours, 16);
  // A milestone has no planned start.
  const ms = proposeTaskBody({ ...emptyProposeTask(), text: 'X', milestone: true, plannedStart: '2026-12-10' }, people, null);
  assert.equal(ms.isMilestone, true);
  assert.equal('plannedStart' in ms, false);
});

test('a draft is kept per project while something is typed, and removed once empty', () => {
  const m = new Map<string, string>();
  const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  assert.equal(hasDraft(emptyProposeTask()), false);
  keepDraft(store, 'p1', { ...emptyProposeTask(), text: 'Half typed' });
  assert.equal(readDraft(store, 'p1')?.text, 'Half typed');
  assert.equal(readDraft(store, 'p2'), null);
  keepDraft(store, 'p1', emptyProposeTask());
  assert.equal(m.has(draftKey('p1')), false);
  m.set(draftKey('p3'), 'not json');
  assert.equal(readDraft(store, 'p3'), null);
});

test('a follow-up opened and left untouched keeps no draft; a typed one is kept for its own task only (audit M4)', () => {
  const m = new Map<string, string>();
  const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  const start = startProposeTask('A');
  assert.equal(start.description, 'Follow-up to “A”.');
  assert.deepEqual(startProposeTask(), emptyProposeTask());
  assert.equal(hasDraft(start, start), false);
  keepDraft(store, 'p1', start, { followUpTo: 'task-a', start });
  assert.equal(m.size, 0);
  keepDraft(store, 'p1', { ...start, text: 'Check the invoice' }, { followUpTo: 'task-a', start });
  assert.equal(readDraft(store, 'p1', 'task-a')?.text, 'Check the invoice');
  assert.equal(readDraft(store, 'p1', 'task-b'), null);
  assert.equal(readDraft(store, 'p1'), null);
  assert.notEqual(draftKey('p1', 'task-a'), draftKey('p1'));
  // Discarding (or sending) writes the starting form back, which removes the draft.
  keepDraft(store, 'p1', start, { followUpTo: 'task-a', start });
  assert.equal(m.size, 0);
});

test('anyone with a role may propose a task while the project is Draft, Planned or Active', () => {
  assert.equal(mayProposeTask(['member'], 'active'), true);
  assert.equal(mayProposeTask(['pm'], 'draft'), true);
  assert.equal(mayProposeTask([], 'active'), false, 'an Audit holder has no role');
  assert.equal(mayProposeTask(['member'], 'deferred'), false);
  assert.equal(mayProposeTask(['owner'], 'closed'), false);
});

test('outside a project the first project is chosen until another is picked, even when the list arrives late', async () => {
  const { chosenProject } = await import('./proposeTask.ts');
  const list = [{ id: 'a' }, { id: 'b' }];
  assert.equal(chosenProject(list, ''), 'a');
  assert.equal(chosenProject(list, 'b'), 'b');
  assert.equal(chosenProject(list, 'gone'), 'a');
  assert.equal(chosenProject([], ''), '');
});
