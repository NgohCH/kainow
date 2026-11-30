import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HOME_ITEMS, defaultLayout, type HomeGroups, type HomeLayout } from './homeItems.ts';
import { addKey, moveKey, moveShown, removeKey, shownLayout, trayItems } from './homeLayout.ts';

const member: HomeGroups = { my: true, projects: false, lead: false, org: null };
const admin: HomeGroups = { my: true, projects: true, lead: true, org: 'admin' };

test('no saved layout shows the starting page for the roles', () => {
  assert.deepEqual(shownLayout(null, member, []), defaultLayout(member));
  assert.deepEqual(shownLayout(null, member, ['list.myTasks']).lists, ['list.needsYou', 'list.myProjects']);
});

test('unavailable keys are kept but not shown', () => {
  const saved: HomeLayout = { tiles: ['org.active', 'my.overdue', 'proj.risks'], charts: ['org.trend', 'my.byState'], lists: ['list.needsYou', 'list.myTasks'] };
  const shown = shownLayout(saved, member, []);
  assert.deepEqual(shown, { tiles: ['my.overdue'], charts: ['my.byState'], lists: ['list.needsYou', 'list.myTasks'] });
  assert.equal(saved.tiles.length, 3, 'the saved layout is not changed');
  assert.deepEqual(shownLayout(saved, admin, []), saved, 'they show again once the person qualifies');
});

test('Needs you is always among the lists shown', () => {
  assert.deepEqual(shownLayout({ tiles: [], charts: [], lists: ['list.myTasks'] }, member, []).lists, ['list.needsYou', 'list.myTasks']);
});

const twelve = HOME_ITEMS.filter((i) => i.kind === 'tile').slice(0, 12).map((i) => i.key);
const sixCharts = HOME_ITEMS.filter((i) => i.kind === 'chart').slice(0, 6).map((i) => i.key);

test('add puts a key at the end of its band', () => {
  const l: HomeLayout = { tiles: ['my.overdue'], charts: [], lists: ['list.needsYou'] };
  assert.deepEqual(addKey(l, 'my.dueSoon', member), { layout: { tiles: ['my.overdue', 'my.dueSoon'], charts: [], lists: ['list.needsYou'] } });
  assert.deepEqual(addKey(l, 'my.byState', member), { layout: { tiles: ['my.overdue'], charts: ['my.byState'], lists: ['list.needsYou'] } });
  assert.deepEqual(addKey(l, 'my.overdue', member), { layout: l }, 'already there: unchanged');
});

test('add with nothing saved starts from the starting page', () => {
  const r = addKey(null, 'my.questions', member) as { layout: HomeLayout };
  assert.deepEqual(r.layout.tiles, [...defaultLayout(member).tiles, 'my.questions']);
});

test('addKey at 12 shown tiles is refused', () => {
  assert.deepEqual(addKey({ tiles: twelve, charts: [], lists: ['list.needsYou'] }, 'org.active', admin), { refused: 'Up to 12 boxes: remove one first' });
});

test('addKey at 6 shown charts is refused', () => {
  assert.deepEqual(addKey({ tiles: [], charts: sixCharts, lists: ['list.needsYou'] }, 'org.trend', admin), { refused: 'Up to 6 charts: remove one first' });
});

test('unavailable saved keys do not count towards the limit', () => {
  // 12 saved tiles, 3 of them (org.*) not available to a team member: 9 are shown, so there is room.
  const saved: HomeLayout = {
    tiles: ['org.active', 'org.overdue', 'org.blocked', 'my.overdue', 'my.dueSoon', 'my.reviews', 'my.questions', 'my.riskReviews', 'my.blocked', 'proj.count', 'proj.overdue', 'proj.blocked'],
    charts: [],
    lists: ['list.needsYou'],
  };
  assert.equal(saved.tiles.length, 12);
  const r = addKey(saved, 'my.done30', member);
  assert.ok('layout' in r, 'allowed');
  assert.equal((r as { layout: HomeLayout }).layout.tiles.length, 13, 'the saved layout keeps the unavailable keys and gains the new one');
  assert.deepEqual(addKey(saved, 'my.done30', admin), { refused: 'Up to 12 boxes: remove one first' }, 'for someone who can use all 12 it is full');
});

test('removeKey takes a key out but leaves Needs you and unavailable keys', () => {
  const l: HomeLayout = { tiles: ['org.active', 'my.overdue', 'my.dueSoon'], charts: ['my.byState'], lists: ['list.needsYou', 'list.myTasks'] };
  assert.deepEqual(removeKey(l, 'my.overdue', member), { ...l, tiles: ['org.active', 'my.dueSoon'] });
  assert.deepEqual(removeKey(l, 'list.needsYou', member), l);
  assert.deepEqual(removeKey(l, 'list.myTasks', member).lists, ['list.needsYou']);
  const start = defaultLayout(member);
  assert.deepEqual(removeKey(null, 'my.overdue', member), { ...start, tiles: start.tiles.filter((k) => k !== 'my.overdue') }, 'nothing saved: taken from the starting page');
});

test('moveShown puts the key at the shown position and keeps unavailable keys', () => {
  const l: HomeLayout = { tiles: ['org.active', 'my.overdue', 'org.risks', 'my.dueSoon', 'my.reviews'], charts: [], lists: ['list.needsYou'] };
  // shown for a member: my.overdue, my.dueSoon, my.reviews
  const first = moveShown(l, 'tiles', 'my.reviews', 0, member);
  assert.deepEqual(shownLayout(first, member, []).tiles, ['my.reviews', 'my.overdue', 'my.dueSoon']);
  assert.deepEqual(first.tiles, ['org.active', 'my.reviews', 'my.overdue', 'org.risks', 'my.dueSoon']);
  const last = moveShown(l, 'tiles', 'my.overdue', 2, member);
  assert.deepEqual(shownLayout(last, member, []).tiles, ['my.dueSoon', 'my.reviews', 'my.overdue']);
  assert.deepEqual(last.tiles, ['org.active', 'org.risks', 'my.dueSoon', 'my.reviews', 'my.overdue']);
  const mid = moveShown(l, 'tiles', 'my.reviews', 1, member);
  assert.deepEqual(shownLayout(mid, member, []).tiles, ['my.overdue', 'my.reviews', 'my.dueSoon']);
  assert.equal(moveShown(l, 'tiles', 'my.byState', 0, member), l, 'a key not in the band changes nothing');
});

test('moveKey keeps the order of the others', () => {
  assert.deepEqual(moveKey(['a', 'b', 'c', 'd'], 'a', 2), ['b', 'c', 'a', 'd']);
  assert.deepEqual(moveKey(['a', 'b', 'c', 'd'], 'd', 0), ['d', 'a', 'b', 'c']);
  assert.deepEqual(moveKey(['a', 'b', 'c'], 'b', 9), ['a', 'c', 'b'], 'past the end goes last');
  assert.deepEqual(moveKey(['a', 'b', 'c'], 'b', -3), ['b', 'a', 'c'], 'before the start goes first');
  assert.deepEqual(moveKey(['a', 'b'], 'z', 0), ['a', 'b'], 'an unknown key changes nothing');
});

test('trayItems lists the available keys not shown, in catalogue order', () => {
  const l: HomeLayout = { tiles: ['my.overdue'], charts: ['my.byState'], lists: ['list.needsYou'] };
  assert.deepEqual(trayItems(l, member), ['my.dueSoon', 'my.reviews', 'my.questions', 'my.riskReviews', 'my.blocked', 'my.done30', 'my.dueWeeks', 'list.myTasks', 'list.myProjects']);
  assert.ok(!trayItems(l, admin).includes('my.overdue'));
  assert.ok(trayItems(l, admin).includes('org.trend'));
  assert.deepEqual(trayItems(defaultLayout(member), member).filter((k) => k.startsWith('proj.') || k.startsWith('org.')), []);
});
