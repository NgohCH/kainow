import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countsAfterGroupRead, groupNotifications, kindWords, unreadIds, withCounts } from './notificationGroups.ts';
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

test('a group counts every notice the server holds, not only the loaded ones (audit M11)', () => {
  // 3 loaded of 33 overdue (1 of them read), and a kind the server did not count.
  const items = [n({ kind: 'overdue' }), n({ kind: 'overdue', readAt: '2026-12-08T02:00:00Z' }), n({ kind: 'overdue' }), n({ kind: 'reminder' })];
  const counts = [{ key: 'p1', kinds: [{ kind: 'overdue', total: 33, unread: 32 }] }];
  const [g] = withCounts(groupNotifications(items), counts);
  assert.deepEqual(g.kinds.map((k) => [k.kind, k.total, k.unread]), [['overdue', 33, 32], ['reminder', 1, 1]]);
  assert.deepEqual([g.total, g.unread], [34, 33]);
  // Without counts (not read yet, or failed), the loaded figures stand.
  assert.deepEqual(withCounts(groupNotifications(items), null)[0].kinds[0].total, 3);
  // Once the group is marked read, nothing in it is unread.
  const after = countsAfterGroupRead(counts, 'p1');
  const read = groupNotifications(items.map((x) => ({ ...x, readAt: x.readAt ?? '2026-12-08T03:00:00Z' })));
  assert.deepEqual(withCounts(read, after)[0].unread, 0);
  assert.equal(countsAfterGroupRead(null, 'p1'), null);
});

test('an unknown kind is its code in words', () => {
  assert.equal(kindWords('backup_target_exceeded'), 'Backup target exceeded');
  assert.equal(kindWords('risk_review_missed'), 'Risk reviews missed');
  assert.equal(kindWords(''), 'Other notices');
});
