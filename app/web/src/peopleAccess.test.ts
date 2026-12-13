import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type AccessPerson, NO_ACCESS_FILTER, accessCounts, filterPeople, projectsText, shownText } from './peopleAccess.ts';

const people: AccessPerson[] = [
  { email: 'aisha@example.com', displayName: 'Aisha Rahman', role: 'enterprise_administrator', status: 'active', department: { name: 'Operations' } },
  { email: 'ben@example.com', displayName: 'Ben Tan', role: 'member', status: 'invited', department: null },
  { email: 'jane@partnerco.example', displayName: 'Jane Lee', role: 'member', status: 'active', outside: true },
  { email: 'old@example.com', displayName: 'Old Account', role: 'member', status: 'disabled' },
];
const names = (list: AccessPerson[]) => list.map((p) => p.displayName);

test('no filter keeps everyone, in the order given', () => {
  assert.deepEqual(names(filterPeople(people, NO_ACCESS_FILTER)), ['Aisha Rahman', 'Ben Tan', 'Jane Lee', 'Old Account']);
});

test('people are filtered by where they are from and by account state, together', () => {
  assert.deepEqual(names(filterPeople(people, { ...NO_ACCESS_FILTER, from: 'outside' })), ['Jane Lee']);
  assert.deepEqual(names(filterPeople(people, { ...NO_ACCESS_FILTER, from: 'organisation' })), ['Aisha Rahman', 'Ben Tan', 'Old Account']);
  assert.deepEqual(names(filterPeople(people, { ...NO_ACCESS_FILTER, account: 'active' })), ['Aisha Rahman', 'Jane Lee']);
  assert.deepEqual(names(filterPeople(people, { from: 'organisation', account: 'active', text: '' })), ['Aisha Rahman']);
});

test('search matches every word, in any case, across name, email and department', () => {
  assert.deepEqual(names(filterPeople(people, { ...NO_ACCESS_FILTER, text: 'partnerco' })), ['Jane Lee']);
  assert.deepEqual(names(filterPeople(people, { ...NO_ACCESS_FILTER, text: '  OPERATIONS aisha ' })), ['Aisha Rahman']);
  assert.deepEqual(names(filterPeople(people, { ...NO_ACCESS_FILTER, text: 'aisha ben' })), []);
});

test('the tiles count people from the organisation and outside it, and each account state', () => {
  assert.deepEqual(accessCounts(people), { organisation: 3, outside: 1, active: 2, invited: 1, disabled: 1 });
  assert.deepEqual(accessCounts([]), { organisation: 0, outside: 0, active: 0, invited: 0, disabled: 0 });
});

test('the count line says how many are shown, and the Projects column says None for zero', () => {
  assert.equal(shownText(4, 4), '4 people');
  assert.equal(shownText(1, 1), '1 person');
  assert.equal(shownText(1, 4), 'Showing 1 of 4 people');
  assert.equal(projectsText(0), 'None');
  assert.equal(projectsText(3), '3');
  assert.equal(projectsText(undefined), 'Not known');
});
