import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { NeedsYouItem } from './dashboard.ts';
import { reviewBoxes, reviewCounts, severalProposals } from './reviews.ts';

const item = (projectId: string, kind: NeedsYouItem['kind'], count?: number): NeedsYouItem => ({ kind, projectId, projectName: `P ${projectId}`, label: kind, since: null, link: `#/projects/${projectId}`, ...(count ? { count } : {}) });

test('reviews are grouped by project, most waiting first, counting an AI run as its proposals', () => {
  const boxes = reviewBoxes([item('a', 'proposal'), item('b', 'minutes', 5), item('a', 'question'), item('c', 'proposal')]);
  assert.deepEqual(boxes.map((b) => [b.projectId, b.counts[0].count]), [['b', 5], ['a', 2], ['c', 1]]);
  assert.deepEqual(boxes[1].items.map((i) => i.kind), ['proposal', 'question'], 'items keep their order');
  assert.deepEqual(reviewCounts(boxes[0]), [{ key: 'review', meaning: 'review', word: '5 waiting' }]);
});

test('Authorise several is offered only where a project has more than one person\'s action waiting', () => {
  const action = (projectId: string): NeedsYouItem => ({ ...item(projectId, 'proposal'), proposalKind: 'action' });
  const risk = (projectId: string): NeedsYouItem => ({ ...item(projectId, 'proposal'), proposalKind: 'risk' });
  const boxes = reviewBoxes([action('a'), action('a'), action('c'), item('c', 'question'), risk('d'), action('d'), item('d', 'proposal')]);
  const of = (id: string) => boxes.find((b) => b.projectId === id) as (typeof boxes)[number];
  assert.equal(severalProposals(of('a')), true);
  assert.equal(severalProposals(of('c')), false);
  assert.equal(severalProposals(of('d')), false, 'a risk and an AI run are not taken by Authorise several');
});
