import assert from 'node:assert/strict';
import { test } from 'node:test';
import { groupNotifications, kindWords, unreadIds } from './notificationGroups.ts';
import type { NotificationItem } from './notifications.ts';

let seq = 0;
const n = (over: Partial<NotificationItem>): NotificationItem => ({
  id: `n${++seq}`,
  projectId: 'p1',
  projectName: 'Harbour works',
  kind: 'overdue',
  urgent: false,
  summary: 'A notice',
  link: null,
  createdAt: '2026-12-08T01:00:00Z',
  readAt: null,
  noAccess: false,
  ...over,
});

test('grouped by project then kind, in the order of the newest notice', () => {
  const items = [
    n({ projectId: 'p2', projectName: 'Quay lights', kind: 'reminder' }),
    n({ kind: 'overdue' }),
    n({ kind: 'past_due_set', readAt: '2026-12-08T02:00:00Z' }),
    n({ kind: 'overdue' }),
    n({ projectId: 'p2', projectName: 'Quay lights', kind: 'reminder' }),
  ];
  const g = groupNotifications(items);
  assert.deepEqual(g.map((x) => [x.name, x.total, x.unread]), [['Quay lights', 2, 2], ['Harbour works', 3, 2]]);
  assert.deepEqual(g[1].kinds.map((k) => [k.label, k.items.length, k.unread]), [['Overdue tasks', 2, 2], ['Due dates set in the past', 1, 0]]);
  assert.deepEqual(unreadIds(g[1]), [items[1].id, items[3].id]);
});

test('notices with no project, or one no longer open to the person, go under Other notices', () => {
  const g = groupNotifications([n({ projectId: null, projectName: null, kind: 'backup_target_exceeded' }), n({ noAccess: true })]);
  assert.deepEqual(g.map((x) => [x.key, x.name, x.total]), [['none', 'Other notices', 2]]);
});

test('an unknown kind is its code in words', () => {
  assert.equal(kindWords('backup_target_exceeded'), 'Backup target exceeded');
  assert.equal(kindWords('risk_review_missed'), 'Risk reviews missed');
  assert.equal(kindWords(''), 'Other notices');
});
