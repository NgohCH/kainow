import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { NeedsYouItem } from '../dashboard.ts';
import { groupAttention, KIND_GROUP } from './attention.ts';

const item = (kind: NeedsYouItem['kind']): NeedsYouItem => ({ kind, projectId: 'p', projectName: 'P', label: kind, since: null, link: '#/x' });
const ALL: NeedsYouItem['kind'][] = ['approval', 'minutes', 'question', 'copies', 'deadline_review', 'resources', 'overdue', 'blocked', 'due_soon', 'risk_review', 'proposal', 'role_request'];

test('all twelve kinds are mapped to a group', () => {
  assert.equal(Object.keys(KIND_GROUP).length, 12);
  const groups = groupAttention(ALL.map(item));
  assert.equal(groups.reduce((n, g) => n + g.items.length, 0), 12);
});
test('each kind lands in its group, in the order Overdue, Review and decisions, Blocked, Due soon', () => {
  const g = groupAttention([...ALL].reverse().map(item));
  assert.deepEqual(g.map((x) => x.group), ['overdue', 'review', 'blocked', 'dueSoon']);
  assert.deepEqual(g.map((x) => x.heading), ['Overdue', 'Review and decisions', 'Blocked', 'Due soon']);
  assert.deepEqual(g.map((x) => x.meaning), ['overdue', 'review', 'blocked', 'dueSoon']);
  assert.deepEqual(g[1].items.map((i) => i.kind).sort(), ['approval', 'deadline_review', 'minutes', 'proposal', 'question', 'role_request']);
  assert.deepEqual(g[3].items.map((i) => i.kind).sort(), ['copies', 'due_soon', 'resources', 'risk_review']);
});
test('empty groups are dropped', () => {
  assert.deepEqual(groupAttention([]), []);
  assert.deepEqual(groupAttention([item('blocked')]).map((x) => x.group), ['blocked']);
});

/** The same list is asserted in src/home/home-figures.test.ts (server REVIEW_KINDS), so Home's review tile and the menu's Reviews badge count the same things (U01). */
const REVIEW_KINDS = ['approval', 'deadline_review', 'minutes', 'proposal', 'question', 'role_request'];

test('the Review and decisions kinds are the ones Home counts as waiting for review', () => {
  const kinds = (Object.keys(KIND_GROUP) as NeedsYouItem['kind'][]).filter((k) => KIND_GROUP[k] === 'review').sort();
  assert.deepEqual(kinds, REVIEW_KINDS);
});
