import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  AT_MOST,
  MAX_START_LINKS,
  START_AFTER_DUE,
  UNSEEN_TASK,
  chosenText,
  nameStartIds,
  pickerChoices,
  shownChoices,
  startAfterDue,
  startLinkWords,
  toggleChoice,
  ownDatesStart,
} from './startsAfterPicker.ts';

const tasks = [
  { id: 'a', title: 'Survey the site', status: 'in_progress' },
  { id: 'b', title: 'Curriculum map', status: 'not_started' },
  { id: 'c', title: 'Old plan', status: 'cancelled' },
  { id: 'd', title: 'Gone', status: 'not_started', deleted: true },
  { id: 'e', title: 'Report done', status: 'completed' },
];

test('excludes self and finished-deleted tasks', () => {
  const all = pickerChoices(tasks, 'a', '');
  assert.deepEqual(all.map((c) => c.id), ['b', 'c', 'e'], 'the task itself and a Deleted task are left out');
  assert.equal(all.find((c) => c.id === 'c')?.label, 'Old plan (cancelled)', 'a cancelled task is listed but marked');
  assert.equal(all.find((c) => c.id === 'e')?.label, 'Report done (completed)');
  assert.equal(all.find((c) => c.id === 'b')?.label, 'Curriculum map');
  // The filter matches any part of the title, in any case.
  assert.deepEqual(pickerChoices(tasks, 'a', 'MAP').map((c) => c.id), ['b']);
  assert.deepEqual(pickerChoices(tasks, null, '  ').map((c) => c.id), ['a', 'b', 'c', 'e'], 'a new task has no self to leave out');
});

test('the 21st choice is refused', () => {
  const twenty = Array.from({ length: MAX_START_LINKS }, (_, i) => `t${i}`);
  assert.equal(MAX_START_LINKS, 20);
  const refused = toggleChoice(twenty, 'x', true);
  assert.deepEqual(refused, { chosen: twenty, refused: AT_MOST });
  assert.equal(AT_MOST, 'At most 20 tasks');
  // Taking one out is always allowed, and then another may go in.
  const fewer = toggleChoice(twenty, 't3', false);
  assert.equal(fewer.chosen.length, 19);
  assert.equal(fewer.refused, null);
  assert.deepEqual(toggleChoice(fewer.chosen, 'x', true), { chosen: [...fewer.chosen, 'x'], refused: null });
  // Ticking a box already ticked changes nothing.
  assert.deepEqual(toggleChoice(['a'], 'a', true), { chosen: ['a'], refused: null });
  assert.equal(chosenText(0), 'None chosen');
  assert.equal(chosenText(1), '1 chosen');
  assert.equal(chosenText(20), '20 chosen. At most 20 tasks');
});

test('raw ids are named from the task list, never shown', () => {
  assert.deepEqual(nameStartIds(['b', 'zz'], tasks), ['Curriculum map', UNSEEN_TASK]);
  assert.equal(UNSEEN_TASK, 'a task you cannot see');
  assert.deepEqual(nameStartIds('not a list', tasks), []);
});

test('the Authorise form starts with only the proposed links it can show', () => {
  // 'zz' is not in the list (held or not this project's) and 'd' is Deleted: neither is chosen, so neither is sent.
  assert.deepEqual(shownChoices(['b', 'zz', 'd', 'c'], tasks, null), ['b', 'c']);
  assert.deepEqual(shownChoices(['a', 'b'], tasks, 'a'), ['b'], 'never the task itself');
  assert.deepEqual(shownChoices([], tasks, null), []);
});

test('a link is worded with its state', () => {
  assert.equal(startLinkWords({ id: 'a', title: 'Survey', state: 'open' }), 'Survey');
  assert.equal(startLinkWords({ id: 'a', title: 'Survey', state: 'completed' }), 'Survey (completed)');
  assert.equal(startLinkWords({ id: 'a', title: 'Survey', state: 'cancelled' }), 'Survey (cancelled)');
  assert.equal(startLinkWords({ id: 'a', title: 'a deleted record', state: 'deleted' }), 'a deleted record (deleted)');
});

test('the start must be on or before the due date, in the server words', () => {
  assert.equal(START_AFTER_DUE, 'The planned start must be on or before the due date.');
  assert.equal(startAfterDue('2026-12-02', '2026-12-01'), START_AFTER_DUE);
  assert.equal(startAfterDue('2026-12-01', '2026-12-01'), null);
  assert.equal(startAfterDue('', '2026-12-01'), null);
  assert.equal(startAfterDue('2026-12-01', ''), null);
});

test('own dates: an unchanged start after the new due date is cleared, not refused', () => {
  // The start is left as it is and the new due date is before it: the server clears the start (plan call 4).
  assert.deepEqual(ownDatesStart({ startNow: '2026-12-05', start: '2026-12-05', dueOn: '2026-12-03' }), {
    refusal: null,
    note: 'This clears the planned start (5 Dec 2026), because it would be after the new due date.',
  });
  // The person changed the start to a day after the due date: the server refuses it.
  assert.deepEqual(ownDatesStart({ startNow: '2026-12-01', start: '2026-12-06', dueOn: '2026-12-03' }), { refusal: START_AFTER_DUE, note: null });
  // Nothing to say.
  assert.deepEqual(ownDatesStart({ startNow: '2026-12-01', start: '2026-12-01', dueOn: '2026-12-03' }), { refusal: null, note: null });
  assert.deepEqual(ownDatesStart({ startNow: '', start: '', dueOn: '2026-12-03' }), { refusal: null, note: null });
});
