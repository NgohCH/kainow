import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MyTask } from '../dashboard.ts';
import { onlyOwnTasksText, taskUrgency, tileShown, toneMeaning, toneWord } from './homeValues.ts';

test('toneMeaning maps each tone to the existing meanings, and none to nothing', () => {
  assert.equal(toneMeaning('overdue'), 'overdue');
  assert.equal(toneMeaning('dueSoon'), 'dueSoon');
  assert.equal(toneMeaning('blocked'), 'blocked');
  assert.equal(toneMeaning('done'), 'ok');
  assert.equal(toneMeaning('review'), 'review');
  assert.equal(toneMeaning('attention'), 'attention');
  assert.equal(toneMeaning('none'), undefined);
});

test('a tone carries its word, so colour is never the only sign', () => {
  assert.equal(toneWord('done'), 'Done');
  assert.equal(toneWord('overdue'), 'Overdue');
  assert.equal(toneWord('attention'), 'Needs attention');
  assert.equal(toneWord('none'), undefined);
});

test('a percent tile shows 84%', () => {
  const t = tileShown({ kind: 'tile', value: 84, unit: 'percent', note: '97 of 115 tasks due so far are done', link: '#/projects?sort=onTime', tone: 'done' });
  assert.equal(t.value, '84%');
  assert.equal(t.note, '97 of 115 tasks due so far are done');
  assert.equal(t.href, '#/projects?sort=onTime');
  assert.equal(t.meaning, 'ok');
  assert.equal(t.word, 'Done');
});

test('a zero tile shows 0 and no tone', () => {
  const t = tileShown({ kind: 'tile', value: 0, note: 'Nothing late', link: '#/my-tasks?show=overdue', tone: 'none' });
  assert.equal(t.value, '0');
  assert.equal(t.meaning, undefined);
  assert.equal(t.word, undefined);
});

test('an unavailable value shows Not available with its reason, and opens nothing', () => {
  const t = tileShown({ kind: 'unavailable', reason: 'The figures could not be worked out just now.' });
  assert.equal(t.value, 'Not available');
  assert.equal(t.note, 'The figures could not be worked out just now.');
  assert.equal(t.href, undefined);
});

const task = (over: Partial<MyTask>): MyTask => ({
  id: 't1', title: 'Order cables', projectId: 'p1', projectName: 'Campus Wi-Fi', dueOn: '2026-12-03', status: 'in_progress',
  completedOn: null, blockedReason: null, parent: null, subtasks: { done: 0, total: 0 }, ...over,
});

test('taskUrgency says overdue, deadline review, blocked or the due day, never guessing due soon', () => {
  const today = '2026-11-30';
  assert.deepEqual(taskUrgency(task({ overdueDays: 4, dueOn: '2026-11-26' }), today), { meaning: 'overdue', word: 'Overdue by 4 working days' });
  assert.deepEqual(taskUrgency(task({ dueOn: '2026-11-26' }), today), { meaning: 'review', word: 'Deadline review' });
  assert.deepEqual(taskUrgency(task({ status: 'blocked' }), today), { meaning: 'blocked', word: 'Blocked' });
  assert.deepEqual(taskUrgency(task({}), today), { text: 'Due 3 Dec 2026' });
});

test('taskUrgency words the list the server says a task is in, as My tasks does', () => {
  const today = '2026-11-30';
  assert.deepEqual(taskUrgency({ ...task({ overdueDays: 2, dueOn: '2026-11-28' }), group: 'overdue' }, today), { meaning: 'overdue', word: 'Overdue by 2 working days' });
  assert.deepEqual(taskUrgency({ ...task({}), group: 'dueSoon' }, today), { meaning: 'dueSoon', word: 'Due soon' });
  assert.deepEqual(taskUrgency({ ...task({ status: 'blocked', dueOn: '2027-01-15' }), group: 'later' }, today), { text: 'Due 15 Jan 2027' });
  assert.deepEqual(taskUrgency({ ...task({ dueOn: '2026-11-26' }), group: 'awaitingReview' }, today), { meaning: 'review', word: 'Deadline review' });
});

test('Needs you beside My tasks says when only your own tasks need you, not "Nothing else" (audit L2)', () => {
  assert.equal(onlyOwnTasksText(1), 'Only your own task needs you now: it is in My tasks.');
  assert.equal(onlyOwnTasksText(2), 'Only your own 2 tasks need you now: they are in My tasks.');
});
