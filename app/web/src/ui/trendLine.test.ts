import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nearestIndex, niceMax, trendGeometry, trendSummary } from './trendLine.ts';

const pts = (vals: (number | null)[]) => vals.map((value, i) => ({ label: `W${i + 1}`, value }));

test('niceMax rounds the top of the scale up to 1, 2 or 5 of a power of ten', () => {
  assert.deepEqual([0, 1, 3, 7, 12, 45, 101].map(niceMax), [1, 1, 5, 10, 20, 50, 200]);
});

test('the summary gives the total over the period and the latest week', () => {
  assert.equal(trendSummary(pts([1, 0, 4, 2])).text, '7 in 4 weeks, 2 in the latest week');
  assert.equal(trendSummary(pts([3])).text, '3 in 1 week, 3 in the latest week');
  assert.equal(trendSummary(pts([2, null])).text, '2 in 2 weeks');
});

test('the line runs left to right with zero at the bottom and the scale top at the top', () => {
  const g = trendGeometry(pts([0, 5, 10]), 228, 150);
  assert.equal(g.max, 10);
  assert.equal(g.points[0].x, g.left);
  assert.equal(g.points[2].x, 224);
  assert.equal(g.points[0].y, g.bottom);
  assert.equal(g.points[2].y, g.top);
  assert.deepEqual(g.ticks.map((t) => t.text), ['0', '5', '10']);
  assert.match(g.line, /^M28,\d/);
  assert.match(g.area, /Z$/);
});

test('a week with no figure breaks the line rather than drawing it at zero', () => {
  const g = trendGeometry(pts([1, null, 2, 3]), 300, 150);
  assert.equal(g.points[1].y, null);
  assert.equal(g.line.split('M').length - 1, 2);
});

test('a scale whose half is not a whole number shows only 0 and the top', () => {
  assert.deepEqual(trendGeometry(pts([0, 1]), 300, 150).ticks.map((t) => t.text), ['0', '1']);
});

test('the week names under the plot: first and last, and a middle one when there is room', () => {
  assert.deepEqual(trendGeometry(pts([1, 2, 3, 4, 5]), 400, 150).labels.map((l) => l.text), ['W1', 'W3', 'W5']);
  assert.deepEqual(trendGeometry(pts([1, 2, 3, 4, 5]), 180, 150).labels.map((l) => l.text), ['W1', 'W5']);
});

test('pointing at the plot picks the nearest week', () => {
  const g = trendGeometry(pts([1, 2, 3]), 228, 150);
  assert.equal(nearestIndex(g, 0), 0);
  assert.equal(nearestIndex(g, 130), 1);
  assert.equal(nearestIndex(g, 999), 2);
});
