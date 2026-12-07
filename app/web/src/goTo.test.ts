import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KEY_HELP, isTypingTarget, matches, pageOptions, readKey, searchOptions, searchable } from './goTo.ts';
import { sideMenuGroups } from './ui/menu.ts';
import type { SearchResponse } from './search.ts';

const press = (key: string, over: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean; typing: boolean }> = {}) => ({ key, ctrlKey: false, metaKey: false, altKey: false, typing: false, ...over });

test('G then a letter goes to a page; nothing else acts (D179)', () => {
  assert.deepEqual(readKey(press('g'), false), { do: 'wait' });
  assert.deepEqual(readKey(press('h'), true), { do: 'go', href: '#/' });
  assert.deepEqual(readKey(press('T'), true), { do: 'go', href: '#/my-tasks' });
  assert.deepEqual(readKey(press('n'), true), { do: 'go', href: '#/needs-you' });
  assert.deepEqual(readKey(press('r'), true), { do: 'go', href: '#/reviews' });
  assert.deepEqual(readKey(press('x'), true), { do: 'nothing' });
  // No single key acts on a record: letters alone do nothing.
  for (const k of ['a', 'c', 'd', 'e', 'Enter', 'Delete']) assert.deepEqual(readKey(press(k), false), { do: 'nothing' }, k);
});

test('/ and Ctrl+K open the Go to box; ? shows the keys', () => {
  assert.deepEqual(readKey(press('/'), false), { do: 'palette' });
  assert.deepEqual(readKey(press('k', { ctrlKey: true }), false), { do: 'palette' });
  assert.deepEqual(readKey(press('K', { metaKey: true }), false), { do: 'palette' });
  assert.deepEqual(readKey(press('?'), false), { do: 'help' });
});

test('while typing only Ctrl+K works; modifiers stop the letters', () => {
  for (const k of ['g', '/', '?']) assert.deepEqual(readKey(press(k, { typing: true }), false), { do: 'nothing' }, k);
  assert.deepEqual(readKey(press('h', { typing: true }), true), { do: 'nothing' });
  assert.deepEqual(readKey(press('k', { ctrlKey: true, typing: true }), false), { do: 'palette' });
  assert.deepEqual(readKey(press('g', { altKey: true }), false), { do: 'nothing' });
});

test('text boxes, selects and editable text count as typing; buttons and boxes to tick do not', () => {
  assert.ok(isTypingTarget({ tagName: 'INPUT', type: 'text' }));
  assert.ok(isTypingTarget({ tagName: 'input', type: 'search' }));
  assert.ok(isTypingTarget({ tagName: 'TEXTAREA' }));
  assert.ok(isTypingTarget({ tagName: 'SELECT' }));
  assert.ok(isTypingTarget({ tagName: 'DIV', isContentEditable: true }));
  assert.ok(!isTypingTarget({ tagName: 'INPUT', type: 'checkbox' }));
  assert.ok(!isTypingTarget({ tagName: 'BUTTON' }));
  assert.ok(!isTypingTarget(null));
});

test('pages are the person’s own menu, plus Notifications and My profile', () => {
  const member = pageOptions(sideMenuGroups({ isAdmin: false, hasGrant: false, maintainer: false, reviewer: false, reviewCount: 0 }));
  assert.deepEqual(member.map((o) => o.name), ['Home', 'My tasks', 'Needs you', 'Reviews', 'Projects', 'My AI use', 'Notifications', 'My profile']);
  const admin = pageOptions(sideMenuGroups({ isAdmin: true, hasGrant: true, maintainer: false, reviewer: false, reviewCount: 0 }));
  assert.ok(admin.some((o) => o.name === 'Settings') && admin.some((o) => o.name === 'Leadership'));
  assert.ok(!member.some((o) => o.name === 'Settings'), 'a page the person cannot open is not offered');
});

test('matching by the start of words; search needs a word of 3 letters', () => {
  assert.ok(matches('My tasks', 'ta'));
  assert.ok(matches('Needs you', 'ne y'));
  assert.ok(!matches('Reviews', 'views'));
  assert.ok(matches('Anything', ''));
  assert.ok(!searchable('ab') && searchable('ab harbour'));
});

test('search hits become projects then tasks, with where the task is', () => {
  const r = {
    searched: 2,
    projects: [
      { id: 'p1', name: 'Harbour works', status: 'active', archived: false, myAccess: { roles: ['member'], grant: null }, total: 2, results: [
        { kind: 'task', id: 't1', title: 'Order the pipes', snippet: null, matchNote: null, status: 'in_progress', href: '#/projects/p1/tasks/t1' },
        { kind: 'project', id: 'p1', title: 'Harbour works', snippet: null, matchNote: null, status: 'active', href: '#/projects/p1' },
        { kind: 'note', id: 'x', title: 'A note', snippet: null, matchNote: null, status: null, href: '#/x' },
      ] },
    ],
  } as SearchResponse;
  assert.deepEqual(searchOptions(r).map((o) => [o.kind, o.name, o.where]), [['Project', 'Harbour works', undefined], ['Task', 'Order the pipes', 'Harbour works']]);
});

test('the help lists every key', () => {
  assert.deepEqual(KEY_HELP.map((k) => k.keys.join('+')), ['Ctrl+K', '/', 'G+H', 'G+T', 'G+N', 'G+R', '?']);
});
