import assert from 'node:assert/strict';
import { test } from 'node:test';
import { activeQuery, filterPeople, foldName, insertMention, MENTION_HINT, notificationsPath, pickerKey, sameNameDetails, splitMentions } from './mentions.ts';

const ada = { id: 'u-ada', displayName: 'Ada Member' };
const ben = { id: 'u-ben', displayName: 'Ben Member' };
const jane = { id: 'u-jane', displayName: 'Jane Tan', outside: true, outsideDomain: 'partnerco.example' };
const people = [ada, ben, jane];

test('typing @ opens the list only at the start of a word', () => {
  assert.deepEqual(activeQuery('Hi @be', 6), { start: 3, query: 'be' });
  assert.deepEqual(activeQuery('@', 1), { start: 0, query: '' });
  assert.deepEqual(activeQuery('(@ja', 4), { start: 1, query: 'ja' });
  assert.equal(activeQuery('ada@example.org', 15), null, 'an email address');
  assert.equal(activeQuery('Hi @be there', 12), null, 'the caret has left the word');
  assert.equal(activeQuery('Hi @be', 2), null);
  assert.equal(activeQuery(`@${'x'.repeat(41)}`, 42), null, 'too long to be a name');
});

test('the list matches the start of any word of a name, at most 8', () => {
  assert.deepEqual(filterPeople(people, 'be').map((p) => p.id), ['u-ben']);
  assert.deepEqual(filterPeople(people, 'TA').map((p) => p.id), ['u-jane']);
  assert.deepEqual(filterPeople(people, 'mem').map((p) => p.id), ['u-ada', 'u-ben']);
  assert.deepEqual(filterPeople(people, '').map((p) => p.id), ['u-ada', 'u-ben', 'u-jane']);
  const many = Array.from({ length: 12 }, (_, i) => ({ id: `u${i}`, displayName: `Person ${i}` }));
  assert.equal(filterPeople(many, 'p').length, 8);
});

test('the list is used from the keyboard: arrows move and wrap, Enter chooses, Escape closes', () => {
  const open = { open: true, active: 0, count: 3 };
  assert.deepEqual(pickerKey(open, 'ArrowDown'), { open: true, active: 1, choose: false, handled: true });
  assert.deepEqual(pickerKey({ ...open, active: 2 }, 'ArrowDown'), { open: true, active: 0, choose: false, handled: true });
  assert.deepEqual(pickerKey(open, 'ArrowUp'), { open: true, active: 2, choose: false, handled: true });
  assert.deepEqual(pickerKey({ ...open, active: 1 }, 'Enter'), { open: false, active: 1, choose: true, handled: true });
  assert.deepEqual(pickerKey({ ...open, active: 1 }, 'Tab'), { open: false, active: 1, choose: true, handled: true });
  assert.deepEqual(pickerKey(open, 'Escape'), { open: false, active: 0, choose: false, handled: true });
  assert.deepEqual(pickerKey(open, 'a'), { open: true, active: 0, choose: false, handled: false });
  // Closed, or with nobody to choose, keys go to the text box as usual.
  assert.deepEqual(pickerKey({ open: false, active: 0, count: 3 }, 'Enter'), { open: false, active: 0, choose: false, handled: false });
  assert.deepEqual(pickerKey({ open: true, active: 0, count: 0 }, 'Enter'), { open: true, active: 0, choose: false, handled: false });
});

test('choosing writes the token and puts the caret after it', () => {
  assert.deepEqual(insertMention('Hi @be please', 3, 6, ben), { text: 'Hi @[Ben Member](person:u-ben) please', caret: 31 });
  assert.deepEqual(insertMention('@ja', 0, 3, jane), { text: '@[Jane Tan](person:u-jane) ', caret: 27 });
});

test('a message splits into text and mentions', () => {
  assert.deepEqual(splitMentions('Hi @[Ben Member](person:0190f0a0-0000-7000-8000-00000000000b), see @ada.'), [
    { kind: 'text', text: 'Hi ' },
    { kind: 'mention', id: '0190f0a0-0000-7000-8000-00000000000b', name: 'Ben Member' },
    { kind: 'text', text: ', see @ada.' },
  ]);
  assert.deepEqual(splitMentions('no mentions'), [{ kind: 'text', text: 'no mentions' }]);
  assert.deepEqual(splitMentions(''), []);
});

test('the hint and the Notifications filter', () => {
  assert.equal(MENTION_HINT, 'Type @ to mention someone who can read this thread.');
  assert.equal(notificationsPath('all'), '/notifications');
  assert.equal(notificationsPath('mentions'), '/notifications?kind=mentioned');
  assert.equal(notificationsPath('mentions', '2026|x y'), '/notifications?kind=mentioned&before=2026%7Cx%20y');
  assert.equal(notificationsPath('all', 'c'), '/notifications?before=c');
});

test('the list ignores accents, apostrophes and hyphens', () => {
  const jose = { id: 'u-jose', displayName: 'José Ramírez' };
  const obrien = { id: 'u-ob', displayName: "Siobhan O'Brien" };
  const curly = { id: 'u-oc', displayName: 'Liam O’Connor' };
  const mj = { id: 'u-mj', displayName: 'Mary-Jane Smith' };
  const all = [jose, obrien, curly, mj];
  assert.equal(foldName("José O'Brien"), 'jose obrien');
  assert.deepEqual(filterPeople(all, 'jose').map((p) => p.id), ['u-jose']);
  assert.deepEqual(filterPeople(all, 'ramirez').map((p) => p.id), ['u-jose']);
  assert.deepEqual(filterPeople(all, 'JOSÉ').map((p) => p.id), ['u-jose']);
  assert.deepEqual(filterPeople(all, 'obrien').map((p) => p.id), ['u-ob']);
  assert.deepEqual(filterPeople(all, "o'b").map((p) => p.id), ['u-ob']);
  assert.deepEqual(filterPeople(all, 'oconnor').map((p) => p.id), ['u-oc']);
  assert.deepEqual(filterPeople(all, 'jane').map((p) => p.id), ['u-mj']);
  assert.deepEqual(filterPeople(all, 'maryjane').map((p) => p.id), ['u-mj']);
  assert.deepEqual(filterPeople(all, 'zz'), []);
});

test('two people with the same name are told apart; others get nothing', () => {
  const a1 = { id: 'u-1', displayName: 'Alex Lee' };
  const a2 = { id: 'u-2', displayName: 'alex lee' };
  const a3 = { id: 'u-3', displayName: 'Alex Lee', outside: true, outsideDomain: 'partnerco.example' };
  const solo = { id: 'u-4', displayName: 'Sam Ng' };
  const d = sameNameDetails([a1, a2, a3, solo], new Map([['u-1', 'alex.lee@example.org']]));
  assert.equal(d.get('u-1'), 'alex.lee@example.org');
  assert.equal(d.get('u-2'), 'another person with this name');
  assert.equal(d.get('u-3'), 'another person with this name');
  assert.equal(d.has('u-4'), false);
  assert.equal(sameNameDetails([a1, solo], new Map()).size, 0);
});
