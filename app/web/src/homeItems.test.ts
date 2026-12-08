import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { HOME_ITEMS, HOME_LIMITS, available, defaultLayout, type HomeGroups } from './homeItems.ts';

const server = readFileSync(new URL('../../src/dashboards/home-items.ts', import.meta.url), 'utf8');
const serverKeys = [...server.matchAll(/\{ key: '([a-zA-Z.0-9]+)', kind: '(tile|chart|list)', group: '(my|projects|org)'(, management: true)?(, adminOnly: true)? \}/g)];

test('every server key is in the web catalogue, in the same order, with the same kind, group and flags', () => {
  assert.equal(serverKeys.length, 30);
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
  const member: HomeGroups = { my: true, projects: false, lead: false, decides: false, audits: false, org: null };
  const admin: HomeGroups = { my: true, projects: true, lead: true, decides: true, audits: false, org: 'admin' };
  const leader: HomeGroups = { my: true, projects: true, lead: false, decides: false, audits: false, org: 'leadership' };
  assert.ok(!available(member).some((k) => k.startsWith('proj.') || k.startsWith('org.')));
  assert.ok(!available(leader).includes('org.trend') && available(admin).includes('org.trend'));
  assert.deepEqual(defaultLayout(member).tiles, ['my.overdue', 'my.dueSoon', 'my.blocked', 'my.done30', 'my.reviews']);
  assert.deepEqual(defaultLayout(admin).charts, ['org.byState', 'org.byDept', 'org.trend', 'proj.progress']);
  assert.deepEqual(defaultLayout(leader).charts, ['org.byState', 'org.byDept', 'org.onTimeByDept', 'proj.progress']);
  assert.deepEqual(defaultLayout(member, ['list.myTasks']).lists, ['list.needsYou', 'list.myProjects']);
});

/** The same table is asserted in src/dashboards/home-items.test.ts (server) and web/src/homeItems.test.ts (web), so the two copies cannot drift. */
const ORG7 = ['org.active', 'org.overdue', 'org.blocked', 'org.risks', 'my.overdue', 'my.dueSoon', 'my.reviews'];
const ALL3 = ['list.needsYou', 'list.myTasks', 'list.myProjects'];
const PARITY = [
  { name: 'team member', g: { my: true, projects: false, lead: false, decides: false, audits: false, org: null }, count: 12, tiles: ['my.overdue', 'my.dueSoon', 'my.blocked', 'my.done30', 'my.reviews'], charts: ['my.byState', 'my.dueWeeks'], lists: ALL3 },
  { name: 'project manager', g: { my: true, projects: true, lead: true, decides: false, audits: false, org: null }, count: 22, tiles: ['my.overdue', 'my.dueSoon', 'my.reviews', 'proj.overdue', 'proj.blocked', 'proj.onTime', 'proj.risks', 'proj.questions'], charts: ['proj.progress', 'proj.dueWeeks', 'proj.byState'], lists: ALL3 },
  { name: 'owner or sponsor', g: { my: true, projects: true, lead: true, decides: true, audits: false, org: null }, count: 22, tiles: ['my.reviews', 'my.questions', 'proj.risks', 'proj.overdue', 'proj.blocked', 'proj.onTime', 'proj.count'], charts: ['proj.onTimeChart', 'proj.progress'], lists: ['list.needsYou', 'list.myProjects'] },
  { name: 'audit or oversight', g: { my: true, projects: true, lead: false, decides: false, audits: true, org: null }, count: 19, tiles: ['proj.count', 'proj.overdue', 'proj.blocked', 'proj.onTime'], charts: ['proj.progress', 'proj.byState'], lists: ['list.needsYou', 'list.myProjects'] },
  { name: 'leadership', g: { my: true, projects: true, lead: false, decides: false, audits: false, org: 'leadership' }, count: 26, tiles: [...ORG7, 'proj.count'], charts: ['org.byState', 'org.byDept', 'org.onTimeByDept', 'proj.progress'], lists: ALL3 },
  { name: 'admin with projects', g: { my: true, projects: true, lead: true, decides: true, audits: false, org: 'admin' }, count: 30, tiles: [...ORG7, 'proj.count'], charts: ['org.byState', 'org.byDept', 'org.trend', 'proj.progress'], lists: ALL3 },
  { name: 'admin without projects', g: { my: true, projects: false, lead: false, decides: false, audits: false, org: 'admin' }, count: 20, tiles: ORG7, charts: ['org.byState', 'org.byDept', 'org.trend'], lists: ALL3 },
] as const;

test('parity table: exactly 30 keys, and available() and defaultLayout() for the seven group combinations', () => {
  assert.equal(HOME_ITEMS.length, 30);
  for (const p of PARITY) {
    assert.equal(available(p.g as HomeGroups).length, p.count, `${p.name}: available`);
    const l = defaultLayout(p.g as HomeGroups);
    assert.deepEqual(l.tiles, p.tiles, `${p.name}: tiles`);
    assert.deepEqual(l.charts, p.charts, `${p.name}: charts`);
    assert.deepEqual(l.lists, p.lists, `${p.name}: lists`);
    // Every starting item is one the person may have, within the starting limits (D146: 8 tiles, 4 charts).
    for (const k of [...l.tiles, ...l.charts, ...l.lists]) assert.ok(available(p.g as HomeGroups).includes(k), `${p.name}: ${k}`);
    assert.ok(l.tiles.length <= 8 && l.charts.length <= 4, p.name);
  }
});

test('the highest-responsibility role chooses the page: organisation, Owner or Sponsor, PM, Audit, Member (D178)', () => {
  const base = { my: true, projects: true, lead: false, decides: false, audits: false, org: null } as const;
  const tilesOf = (g: Partial<HomeGroups>) => defaultLayout({ ...base, ...g } as HomeGroups).tiles[0];
  assert.equal(tilesOf({ org: 'leadership', lead: true, decides: true, audits: true }), 'org.active');
  assert.equal(tilesOf({ lead: true, decides: true, audits: true }), 'my.reviews');
  assert.equal(defaultLayout({ ...base, lead: true, audits: true } as HomeGroups).tiles[3], 'proj.overdue');
  assert.equal(tilesOf({ audits: true }), 'proj.count');
  assert.equal(tilesOf({}), 'my.overdue');
  // Without a current project, decides and audits change nothing: the Member page.
  assert.equal(tilesOf({ projects: false, decides: true, audits: true }), 'my.overdue');
});

test('a server older than D178 (no decides or audits) gives the pages it gave before, PM page aside', () => {
  const old = { my: true, projects: true, lead: true, decides: false, audits: false, org: null } as unknown as HomeGroups;
  assert.equal(defaultLayout(old).tiles[0], 'my.overdue');
});
