import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { HOME_ITEMS, HOME_LIMITS, available, defaultLayout, type HomeGroups } from './homeItems.ts';

const server = readFileSync(new URL('../../src/dashboards/home-items.ts', import.meta.url), 'utf8');
const serverKeys = [...server.matchAll(/\{ key: '([a-zA-Z.0-9]+)', kind: '(tile|chart|list)', group: '(my|projects|org)'(, management: true)?(, adminOnly: true)? \}/g)];

test('every server key is in the web catalogue, in the same order, with the same kind, group and flags', () => {
  assert.ok(serverKeys.length >= 30);
  assert.deepEqual(
    HOME_ITEMS.map((i) => [i.key, i.kind, i.group, !!i.management, !!i.adminOnly]),
    serverKeys.map((m) => [m[1], m[2], m[3], !!m[4], !!m[5]]),
  );
});

test('every item has a label and a description, and the limits match the server', () => {
  for (const i of HOME_ITEMS) assert.ok(i.label.length > 0 && i.description.length > 0, i.key);
  assert.deepEqual(HOME_LIMITS, { tiles: 12, charts: 6, lists: 3 });
  assert.match(server, /HOME_LIMITS = \{ tiles: 12, charts: 6, lists: 3 \}/);
});

test('available and the starting page follow the same rules as the server', () => {
  const member: HomeGroups = { my: true, projects: false, lead: false, org: null };
  const admin: HomeGroups = { my: true, projects: true, lead: true, org: 'admin' };
  const leader: HomeGroups = { my: true, projects: true, lead: false, org: 'leadership' };
  assert.ok(!available(member).some((k) => k.startsWith('proj.') || k.startsWith('org.')));
  assert.ok(!available(leader).includes('org.trend') && available(admin).includes('org.trend'));
  assert.deepEqual(defaultLayout(member).tiles, ['my.overdue', 'my.dueSoon', 'my.blocked', 'my.done30', 'my.reviews']);
  assert.deepEqual(defaultLayout(admin).charts, ['org.byState', 'org.byDept', 'org.trend', 'proj.progress']);
  assert.deepEqual(defaultLayout(leader).charts, ['org.byState', 'org.byDept', 'org.onTimeByDept', 'proj.progress']);
  assert.deepEqual(defaultLayout(member, ['list.myTasks']).lists, ['list.needsYou', 'list.myProjects']);
});
