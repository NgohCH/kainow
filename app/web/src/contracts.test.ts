import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DAYS_MESSAGE, contractNo, daysText, historyLine, levelLabel, offWarning, parseDaysList, reasonProblem, scopeLabel } from './contracts.ts';

test('contract numbers are padded to four digits', () => {
  assert.equal(contractNo(1), 'C-0001');
  assert.equal(contractNo(142), 'C-0142');
  assert.equal(contractNo(12345), 'C-12345');
});

test('reminder days: 1 to 3 different whole numbers from 1 to 365', () => {
  assert.deepEqual(parseDaysList('90, 30, 7'), [90, 30, 7]);
  assert.deepEqual(parseDaysList('30 7'), [30, 7]);
  assert.deepEqual(parseDaysList('365'), [365]);
  for (const bad of ['', ' ', '0', '366', '1,2,3,4', '5,5', '1.5', 'a', '-3', '7;30']) assert.equal(parseDaysList(bad), DAYS_MESSAGE, bad);
  assert.equal(daysText([90, 30, 7]), '90, 30, 7');
});

test('scope and level labels', () => {
  assert.equal(scopeLabel('all', null), 'All categories');
  assert.equal(scopeLabel('financial', null), 'All Financial categories');
  assert.equal(scopeLabel('category', 'Purchasing'), 'Purchasing');
  assert.equal(levelLabel('handle'), 'Handle');
  assert.equal(levelLabel('read'), 'Read');
});

test('the Off warning counts open contracts and obligations', () => {
  assert.equal(offWarning({ contracts: 12, obligations: 40 }), 'Turning the register Off stops reminders for 12 open contracts and 40 open obligations. Nothing is deleted.');
  assert.equal(offWarning({ contracts: 1, obligations: 1 }), 'Turning the register Off stops reminders for 1 open contract and 1 open obligation. Nothing is deleted.');
});

test('a reason is needed and capped', () => {
  assert.equal(reasonProblem('  '), 'Give a reason (up to 1,000 characters).');
  assert.equal(reasonProblem('Needed'), null);
  assert.notEqual(reasonProblem('x'.repeat(1001)), null);
});

test('history lines say what changed', () => {
  assert.equal(historyLine({ kind: 'category_created', previous: null, next: { name: 'Purchasing' } }), 'Category added: Purchasing');
  assert.equal(historyLine({ kind: 'category_changed', previous: { status: 'active' }, next: { name: 'Legal', status: 'retired' } }), 'Category retired: Legal');
  assert.equal(historyLine({ kind: 'group_changed', previous: { name: 'A' }, next: { name: 'B' } }), 'Group renamed: A to B');
  assert.equal(
    historyLine({ kind: 'right_added', previous: null, next: { groupId: 'g', scope: 'financial', categoryId: null, level: 'read' } }, { group: () => 'Finance' }),
    'Right added for Finance: Read on All Financial categories',
  );
  assert.equal(
    historyLine({ kind: 'settings_changed', previous: { enabled: false, expiringDays: 90 }, next: { enabled: true, expiringDays: 90 } }),
    'Settings changed: Register',
  );
});
