import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { HOME_ITEMS, HOME_LIMITS, available, defaultLayout, normaliseLayout, type HomeGroups } from './home-items';

const member: HomeGroups = { my: true, projects: false, lead: false, decides: false, audits: false, org: null };
const memberWithProjects: HomeGroups = { my: true, projects: true, lead: false, decides: false, audits: false, org: null };
const lead: HomeGroups = { my: true, projects: true, lead: true, decides: false, audits: false, org: null };
const admin: HomeGroups = { my: true, projects: true, lead: true, decides: true, audits: false, org: 'admin' };
const leader: HomeGroups = { my: true, projects: true, lead: false, decides: false, audits: false, org: 'leadership' };

describe('catalogue', () => {
  test('has the keys of the spec in order, each once', () => {
    const keys = HOME_ITEMS.map((i) => i.key);
    assert.equal(new Set(keys).size, keys.length);
    assert.equal(keys[0], 'my.overdue');
    assert.equal(keys[keys.length - 1], 'org.trend');
    assert.deepEqual(HOME_LIMITS, { tiles: 12, charts: 6, lists: 3 });
  });
});

describe('defaultLayout', () => {
  test('team member', () => {
    const l = defaultLayout(member);
    assert.deepEqual(l.tiles, ['my.overdue', 'my.dueSoon', 'my.blocked', 'my.done30', 'my.reviews']);
    assert.deepEqual(l.charts, ['my.byState', 'my.dueWeeks']);
    assert.deepEqual(defaultLayout(memberWithProjects), l);
  });

  test('lead', () => {
    const l = defaultLayout(lead);
    assert.deepEqual(l.tiles, ['my.overdue', 'my.dueSoon', 'my.reviews', 'proj.overdue', 'proj.blocked', 'proj.onTime', 'proj.risks', 'proj.questions']);
    assert.deepEqual(l.charts, ['proj.progress', 'proj.dueWeeks', 'proj.byState']);
  });

  test('administrator with projects', () => {
    const l = defaultLayout(admin);
    assert.deepEqual(l.tiles, ['org.active', 'org.overdue', 'org.blocked', 'org.risks', 'my.overdue', 'my.dueSoon', 'my.reviews', 'proj.count']);
    assert.equal(l.tiles.length, 8);
    assert.deepEqual(l.charts, ['org.byState', 'org.byDept', 'org.trend', 'proj.progress']);
  });

  test('administrator without projects has no project items', () => {
    const l = defaultLayout({ ...admin, projects: false, lead: false });
    assert.ok(![...l.tiles, ...l.charts].some((k) => k.startsWith('proj.')));
  });

  test('a leadership holder gets on time by department in place of the trend', () => {
    const l = defaultLayout(leader);
    assert.deepEqual(l.charts, ['org.byState', 'org.byDept', 'org.onTimeByDept', 'proj.progress']);
  });

  test('every default item is available and within the starting limits', () => {
    for (const g of [member, memberWithProjects, lead, admin, leader]) {
      const l = defaultLayout(g);
      const ok = available(g);
      for (const k of [...l.tiles, ...l.charts, ...l.lists]) assert.ok(ok.includes(k), k);
      assert.ok(l.tiles.length <= 8 && l.charts.length <= 4);
    }
  });

  test('lists are Needs you, My tasks, My projects, minus the hidden ones; Needs you is never left out', () => {
    assert.deepEqual(defaultLayout(member).lists, ['list.needsYou', 'list.myTasks', 'list.myProjects']);
    assert.deepEqual(defaultLayout(member, ['list.myTasks']).lists, ['list.needsYou', 'list.myProjects']);
    assert.deepEqual(defaultLayout(member, ['list.needsYou', 'list.myProjects']).lists, ['list.needsYou', 'list.myTasks']);
  });
});

describe('available', () => {
  test('no org items without an organisation source', () => {
    for (const g of [member, memberWithProjects, lead]) assert.ok(!available(g).some((k) => k.startsWith('org.')));
  });

  test('org.trend is for administrators only', () => {
    assert.ok(!available(leader).includes('org.trend'));
    assert.ok(available(leader).includes('org.onTimeByDept'));
    assert.ok(available(admin).includes('org.trend'));
  });

  test('no proj items without projects; management ones need a lead role', () => {
    assert.ok(!available(member).some((k) => k.startsWith('proj.')));
    const m = available(memberWithProjects);
    assert.ok(m.includes('proj.count') && !m.includes('proj.risks') && !m.includes('proj.questions') && !m.includes('proj.onTimeChart'));
    assert.ok(available(lead).includes('proj.onTimeChart'));
  });

  test('in catalogue order', () => {
    assert.deepEqual(available(admin), HOME_ITEMS.map((i) => i.key));
  });
});

describe('normaliseLayout', () => {
  test('not an object gives null', () => {
    for (const v of [null, undefined, 'x', 5, [], true]) assert.equal(normaliseLayout(v), null);
  });

  test('drops unknown, duplicate and wrong-band keys', () => {
    const l = normaliseLayout({
      tiles: ['my.overdue', 'ghost', 'my.overdue', 'my.byState', 'list.myTasks', 5, 'proj.count'],
      charts: ['my.byState', 'my.overdue', 'my.byState', 'Dummy free text'],
      lists: ['list.myTasks', 'my.overdue', 'list.needsYou', 'list.myTasks'],
    });
    assert.deepEqual(l, { tiles: ['my.overdue', 'proj.count'], charts: ['my.byState'], lists: ['list.myTasks', 'list.needsYou'] });
  });

  test('keeps every known distinct key, beyond the 12/6/3 limits (unavailable keys do not count towards them)', () => {
    const tiles = HOME_ITEMS.filter((i) => i.kind === 'tile').map((i) => i.key);
    const charts = HOME_ITEMS.filter((i) => i.kind === 'chart').map((i) => i.key);
    const lists = HOME_ITEMS.filter((i) => i.kind === 'list').map((i) => i.key);
    const l = normaliseLayout({ tiles: [...tiles, ...tiles], charts: [...charts, ...charts], lists: [...lists, ...lists] })!;
    assert.deepEqual([l.tiles.length, l.charts.length, l.lists.length], [17, 10, 3]);
    assert.deepEqual(l, { tiles, charts, lists });
  });

  test('always puts Needs you in the lists', () => {
    assert.deepEqual(normaliseLayout({})!.lists, ['list.needsYou']);
    assert.deepEqual(normaliseLayout({ lists: ['list.myProjects', 'list.myTasks'] })!.lists, ['list.needsYou', 'list.myProjects', 'list.myTasks']);
  });

  test('keeps keys the person cannot use today', () => {
    const l = normaliseLayout({ tiles: ['org.active'], charts: ['org.trend'], lists: ['list.needsYou'] })!;
    assert.deepEqual([l.tiles, l.charts], [['org.active'], ['org.trend']]);
  });

  test('is stable when applied twice', () => {
    const once = normaliseLayout({ tiles: ['my.overdue', 'x'], charts: ['my.byState'], lists: ['list.myTasks'] });
    assert.deepEqual(normaliseLayout(once), once);
  });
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
