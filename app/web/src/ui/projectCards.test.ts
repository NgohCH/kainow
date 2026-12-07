import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attentionLine, stateTiles } from './projectCards.ts';

test('each state tile is labelled with the state word, not "Projects"', () => {
  const tiles = stateTiles(['draft', 'planned', 'active', 'deferred', 'closed'], (s) => (s === 'active' ? 4 : 0));
  assert.deepEqual(tiles.map((t) => t.label), ['Draft', 'Planned', 'Active', 'Deferred', 'Closed']);
  assert.deepEqual(tiles.map((t) => t.value), ['0', '0', '4', '0', '0']);
});

test('a card has one attention line, its reasons joined; none when nothing needs attention', () => {
  assert.equal(attentionLine(['1 overdue', 'Missing a required role']), '1 overdue · Missing a required role');
  assert.equal(attentionLine([]), null);
});
