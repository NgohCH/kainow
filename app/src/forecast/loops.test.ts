import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findLoop } from './loops';

const rotated = (a: string[], b: string[]): boolean =>
  a.length === b.length && (a.length === 0 || a.some((_, i) => a.every((x, j) => x === b[(i + j) % b.length])));

test('a self-link is a loop', () => {
  assert.deepEqual(findLoop([], [['A', 'A']]), ['A']);
});

test('A→B, B→C, adding C→A returns [C, A, B] or the same cycle rotated', () => {
  const loop = findLoop([['A', 'B'], ['B', 'C']], [['C', 'A']]);
  assert.ok(loop && rotated(loop, ['C', 'A', 'B']));
});

test('a diamond is not a loop', () => {
  const edges: Array<[string, string]> = [['B', 'A'], ['C', 'A'], ['D', 'B']];
  assert.equal(findLoop(edges, [['D', 'C']]), null);
});

test('no added edges, no loop; an unrelated stored loop is not reported', () => {
  assert.equal(findLoop([['A', 'B']], []), null);
  assert.equal(findLoop([['X', 'Y'], ['Y', 'X']], [['P', 'Q']]), null);
});
