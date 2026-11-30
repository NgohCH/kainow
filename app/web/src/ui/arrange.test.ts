import assert from 'node:assert/strict';
import { test } from 'node:test';
import { announce, canArrange, dropIndex, keyStep } from './arrange.ts';

const rect = (x: number, y: number, w = 100, h = 80) => ({ left: x, top: y, width: w, height: h, right: x + w, bottom: y + h, x, y }) as DOMRect;

test('Space picks up, the right arrow moves twice, Space drops', () => {
  let s = { picked: null as 'my.overdue' | null, index: 0, length: 8 };
  const pick = keyStep(s, ' ');
  assert.deepEqual(pick, { action: 'pick' });
  s = { ...s, picked: 'my.overdue' };
  const m1 = keyStep(s, 'ArrowRight');
  assert.deepEqual(m1, { action: 'move', to: 1 });
  s = { ...s, index: 1 };
  const m2 = keyStep(s, 'ArrowRight');
  assert.deepEqual(m2, { action: 'move', to: 2 });
  s = { ...s, index: 2 };
  assert.deepEqual(keyStep(s, ' '), { action: 'drop' });
});

test('Enter picks up and drops too', () => {
  assert.deepEqual(keyStep({ picked: null, index: 3, length: 8 }, 'Enter'), { action: 'pick' });
  assert.deepEqual(keyStep({ picked: 'my.overdue', index: 3, length: 8 }, 'Enter'), { action: 'drop' });
});

test('Escape cancels a pick-up; with nothing picked it does nothing', () => {
  assert.deepEqual(keyStep({ picked: 'my.overdue', index: 2, length: 8 }, 'Escape'), { action: 'cancel' });
  assert.deepEqual(keyStep({ picked: null, index: 2, length: 8 }, 'Escape'), { action: 'none' });
});

test('arrows clamp at the ends; up and left go earlier, down and right later; Home and End jump', () => {
  assert.deepEqual(keyStep({ picked: 'my.overdue', index: 0, length: 4 }, 'ArrowLeft'), { action: 'move', to: 0 });
  assert.deepEqual(keyStep({ picked: 'my.overdue', index: 0, length: 4 }, 'ArrowUp'), { action: 'move', to: 0 });
  assert.deepEqual(keyStep({ picked: 'my.overdue', index: 3, length: 4 }, 'ArrowRight'), { action: 'move', to: 3 });
  assert.deepEqual(keyStep({ picked: 'my.overdue', index: 3, length: 4 }, 'ArrowDown'), { action: 'move', to: 3 });
  assert.deepEqual(keyStep({ picked: 'my.overdue', index: 2, length: 4 }, 'ArrowUp'), { action: 'move', to: 1 });
  assert.deepEqual(keyStep({ picked: 'my.overdue', index: 2, length: 4 }, 'Home'), { action: 'move', to: 0 });
  assert.deepEqual(keyStep({ picked: 'my.overdue', index: 1, length: 4 }, 'End'), { action: 'move', to: 3 });
});

test('arrows with nothing picked up, and other keys, do nothing', () => {
  assert.deepEqual(keyStep({ picked: null, index: 1, length: 4 }, 'ArrowRight'), { action: 'none' });
  assert.deepEqual(keyStep({ picked: 'my.overdue', index: 1, length: 4 }, 'a'), { action: 'none' });
  assert.deepEqual(keyStep({ picked: 'my.overdue', index: 1, length: 4 }, 'Tab'), { action: 'none' });
});

test('dropIndex picks the nearest slot in a 4-column grid', () => {
  // Two rows of four, 100 x 80 with 10 px gaps.
  const rects = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => rect((i % 4) * 110, Math.floor(i / 4) * 90));
  assert.equal(dropIndex(50, 40, rects), 0);
  assert.equal(dropIndex(380, 30, rects), 3);
  assert.equal(dropIndex(170, 130, rects), 5);
  assert.equal(dropIndex(600, 400, rects), 7);
  assert.equal(dropIndex(-50, -50, rects), 0);
});

test('dropIndex with no slots is 0', () => {
  assert.equal(dropIndex(10, 10, []), 0);
});

test('announce says the new position counting from 1', () => {
  assert.equal(announce('My overdue tasks', 2, 8), 'My overdue tasks moved to position 3 of 8');
  assert.equal(announce('Needs you', 0, 3), 'Needs you moved to position 1 of 3');
});

test('arranging is off while preferences are loading or after they failed to load', () => {
  assert.equal(canArrange(false, true), false);
  assert.equal(canArrange(false, false), false);
  assert.equal(canArrange(true, false), true);
});

test('shownIndexFor maps a place among the drawn items to a place among the shown keys', async () => {
  const { shownIndexFor } = await import('./arrange.ts');
  // my.blocked is shown (available) but has no value in the reply, so it is not drawn.
  const shown = ['my.overdue', 'my.blocked', 'my.dueSoon', 'my.reviews'] as const;
  const drawn = ['my.overdue', 'my.dueSoon', 'my.reviews'] as const;
  // my.reviews to drawn place 1 (before my.dueSoon): among shown keys that is before my.dueSoon, index 2.
  assert.equal(shownIndexFor([...drawn], [...shown], 'my.reviews', 1), 2);
  // my.overdue to the last drawn place: after my.reviews, the end.
  assert.equal(shownIndexFor([...drawn], [...shown], 'my.overdue', 2), 3);
  // my.reviews to drawn place 0: before my.overdue.
  assert.equal(shownIndexFor([...drawn], [...shown], 'my.reviews', 0), 0);
  // With everything drawn, the index is the same.
  assert.equal(shownIndexFor(['my.overdue', 'my.dueSoon'], ['my.overdue', 'my.dueSoon'], 'my.overdue', 1), 1);
});

test('moving My tasks before Needs you is saved, drawn and announced at that place', async () => {
  const { moveShown } = await import('../homeLayout.ts');
  const { homeBands } = await import('./home.ts');
  const groups = { my: true as const, projects: true, lead: false, org: null };
  const l = { kind: 'list' as const, total: 0, rows: [] };
  const reply = { computedAt: '2026-11-30T00:00:00Z', groups, items: { 'list.needsYou': l, 'list.myTasks': l, 'list.myProjects': l } };
  const saved = moveShown(null, 'lists', 'list.myTasks', 0, groups, []);
  assert.deepEqual(saved.lists, ['list.myTasks', 'list.needsYou', 'list.myProjects']);
  const drawn = homeBands(reply, saved).lists.map(([k]) => k);
  assert.deepEqual(drawn, ['list.myTasks', 'list.needsYou', 'list.myProjects']);
  assert.equal(announce('My tasks', drawn.indexOf('list.myTasks'), drawn.length), 'My tasks moved to position 1 of 3');
});
