import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { groupRows, sortRows } from './table.ts';

type R = { n: string; v: number };
const rows: R[] = [{ n: 'b', v: 2 }, { n: 'a', v: 2 }, { n: 'c', v: 1 }];

test('sorts ascending and descending by the column value', () => {
  assert.deepEqual(sortRows(rows, { sortValue: (r) => r.v }, 'asc').map((r) => r.n), ['c', 'b', 'a']);
  assert.deepEqual(sortRows(rows, { sortValue: (r) => r.v }, 'desc').map((r) => r.n), ['b', 'a', 'c']);
  assert.deepEqual(sortRows(rows, { sortValue: (r) => r.n }, 'asc').map((r) => r.n), ['a', 'b', 'c']);
});
test('ties keep their order in both directions, and the input is not changed', () => {
  const col = { sortValue: (r: R) => r.v };
  assert.deepEqual(sortRows(rows, col, 'asc').filter((r) => r.v === 2).map((r) => r.n), ['b', 'a']);
  assert.deepEqual(sortRows(rows, col, 'desc').filter((r) => r.v === 2).map((r) => r.n), ['b', 'a']);
  assert.deepEqual(rows.map((r) => r.n), ['b', 'a', 'c']);
});
test('numbers in text sort as numbers; a column without sortValue keeps the order; an empty list stays empty', () => {
  assert.deepEqual(sortRows(['x10', 'x9'], { sortValue: (s) => s }, 'asc'), ['x9', 'x10']);
  assert.deepEqual(sortRows(rows, {}, 'desc').map((r) => r.n), ['b', 'a', 'c']);
  assert.deepEqual(sortRows([], { sortValue: () => 0 }, 'asc'), []);
});

test('rows with no value come last in both directions, and ties keep their order', () => {
  type N = { n: string; v: number | null };
  const list: N[] = [{ n: 'a', v: null }, { n: 'b', v: 2 }, { n: 'c', v: null }, { n: 'd', v: -1 }, { n: 'e', v: 2 }];
  const col = { sortValue: (r: N) => r.v };
  assert.deepEqual(sortRows(list, col, 'asc').map((r) => r.n), ['d', 'b', 'e', 'a', 'c']);
  assert.deepEqual(sortRows(list, col, 'desc').map((r) => r.n), ['b', 'e', 'd', 'a', 'c']);
  // A figure of -1 is a figure, not a missing value; a missing text value does not compare as text.
  const t = [{ n: 'x', v: null }, { n: 'y', v: 'B' }, { n: 'z', v: 'A' }];
  assert.deepEqual(sortRows(t, { sortValue: (r) => r.v }, 'asc').map((r) => r.n), ['z', 'y', 'x']);
  assert.deepEqual(sortRows(t, { sortValue: (r) => r.v }, 'desc').map((r) => r.n), ['y', 'z', 'x']);
});

test('groupRows keeps the order of first appearance, and the rows inside each group', () => {
  const items = [{ g: 'b', n: 1 }, { g: 'a', n: 2 }, { g: 'b', n: 3 }, { g: 'c', n: 4 }, { g: 'a', n: 5 }];
  const out = groupRows(items, (r) => r.g);
  assert.deepEqual(out.map((x) => x.key), ['b', 'a', 'c']);
  assert.deepEqual(out.map((x) => x.rows.map((r) => r.n)), [[1, 3], [2, 5], [4]]);
  assert.deepEqual(groupRows([], (r: R) => r.n), []);
});

// ---- The stylesheet: one table look ----------------------------------------------------------------------------------

const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const blocks = [...css.matchAll(/(?:^|[}\n])\s*([^{}@][^{}]*)\{([^{}]*)\}/g)].map((m) => ({ selectors: m[1].split(',').map((x) => x.trim()), body: m[2] }));
/** The last declared value of `prop` among the rules whose selector list holds exactly `selector`. */
function value(selector: string, prop: string): string | undefined {
  let found: string | undefined;
  for (const b of blocks) {
    if (!b.selectors.includes(selector)) continue;
    for (const d of b.body.split(';')) {
      const i = d.indexOf(':');
      if (i > 0 && d.slice(0, i).trim() === prop) found = d.slice(i + 1).trim();
    }
  }
  return found;
}

test('the one table look: cells in the small text size, no .table or .usage-table left', () => {
  assert.equal(value('.data-table th', 'font-size'), 'var(--text-small)');
  assert.equal(value('.data-table td', 'font-size'), 'var(--text-small)');
  const old = blocks.flatMap((b) => b.selectors).filter((s) => /\.table(?![\w-])|\.usage-table|table\.data(?![\w-])/.test(s));
  assert.deepEqual(old, []);
});

test('the older table classes take the same type, header colour and rule', () => {
  for (const t of ['.group-table', '.chart-table', '.parent-grid', '.md-table-grid']) {
    assert.equal(value(`${t} th`, 'font-size'), 'var(--text-small)', `${t} th`);
    assert.equal(value(`${t} td`, 'font-size'), 'var(--text-small)', `${t} td`);
    assert.equal(value(`${t} thead th`, 'color'), value('.data-table thead th', 'color'), `${t} header colour`);
    assert.equal(value(`${t} thead th`, 'border-bottom-color'), value('.data-table thead th', 'border-bottom-color'), `${t} header rule`);
    assert.equal(value(`${t} td`, 'border-bottom'), value('.data-table td', 'border-bottom'), `${t} cell rule`);
  }
});

test('a fixed-width column and a group row have their styles', () => {
  assert.ok(css.includes('.data-table.fixed { table-layout: fixed; }'));
  assert.ok(value('.data-table .group-row th', 'font-weight'));
});
