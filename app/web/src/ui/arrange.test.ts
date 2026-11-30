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
