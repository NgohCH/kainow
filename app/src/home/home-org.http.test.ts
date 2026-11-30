import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from '../common/uuid7';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedDepartment, seedProject, seedUser } from '../testing/projects';
import { markParent } from '../testing/sub-projects';

// The test clock starts at 2026-11-09T02:00Z: today is Monday 2026-11-09 (UTC+8).
type Cell = { value: number | null; text?: string; link: string | null };
type Tile = { kind: 'tile'; value: number; note: string; link: string; tone: string };
type Chart = { kind: 'chart'; shape: string; title: string; period: string; series: { key: string; label: string; tone: string }[]; rows: { label: string; cells: Cell[] }[]; more: number; unit: string; empty?: string };
type Reply = { groups: { org: string | null }; items: Record<string, Tile | Chart | { kind: string }> };

const ALL = 'draft,planned,active,deferred,closed';
const ORG_KEYS = ['org.active', 'org.overdue', 'org.blocked', 'org.risks', 'org.byState', 'org.byDept', 'org.onTimeByDept'];

describe('home dashboard: organisation items', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let admin: Client;
  let leader: Client;
  let leaderId: string;
  let pmId: string;
  let deptA: string;
  let deptB: string;
  const names = ['Alpha works', 'Beta works', 'Delta works', 'Old works', 'Recent works', 'Umbrella works', 'Sub one', 'Sub two'];

  async function task(project: string, dueOn: string, status = 'not_started', title = 'Secret task title'): Promise<void> {
    await t.pool.query(
      `INSERT INTO tasks (id, project_id, parent_id, depth, title, assignee_id, due_on, status, completed_at, authorised_by, authorised_at)
       VALUES ($1, $2, NULL, 0, $3, $4, $5, $6, $7, $4, '2026-10-01T02:00:00Z')`,
      [uuidv7(), project, title, pmId, dueOn, status, status === 'completed' ? '2026-11-01T02:00:00Z' : null],
    );
  }
  async function proposal(project: string, kind: string): Promise<string> {
    const id = uuidv7();
    await t.pool.query(
      `INSERT INTO human_proposals (id, project_id, kind, text, proposed_by, proposed_at, review_status, reviewed_by, reviewed_at)
       VALUES ($1, $2, $3, 'Secret proposal text', $4, now(), 'approved', $4, now())`,
      [id, project, kind, pmId],
    );
    return id;
  }

  beforeEach(async () => {
    t = await startTestApp();
    await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    leaderId = await seedUser(t.pool, 'leader@example.org');
    pmId = await seedUser(t.pool, 'pm@example.org');
    deptA = await seedDepartment(t.pool, 'Alpha Unit');
    deptB = await seedDepartment(t.pool, 'Beta Unit');
    const pm = [{ userId: pmId, role: 'pm' as const }];
    const pa = await seedProject(t.pool, { status: 'active', name: 'Alpha works', departmentId: deptA, members: pm });
    const pb = await seedProject(t.pool, { status: 'planned', name: 'Beta works', departmentId: deptB, members: pm });
    await seedProject(t.pool, { status: 'deferred', name: 'Delta works', departmentId: deptA, members: pm });
    // A Closed project archived by hand (left out), and one closed recently (counted).
    const old = await seedProject(t.pool, { status: 'closed', name: 'Old works', departmentId: deptA, members: pm });
    await t.pool.query(
      `INSERT INTO project_transitions (id, project_id, from_status, to_status, actor_id, reason, at) VALUES ($1, $2, 'active', 'closed', $3, 'Done', '2026-11-02T02:00:00Z')`,
      [uuidv7(), old, pmId],
    );
    await t.pool.query(`INSERT INTO project_archive_events (id, project_id, kind, actor_id, reason, at) VALUES ($1, $2, 'archived', $3, 'Tidy', '2026-11-03T02:00:00Z')`, [uuidv7(), old, pmId]);
    await seedProject(t.pool, { status: 'closed', name: 'Recent works', departmentId: deptA, members: pm });
    // A parent (never counted itself) with two sub-projects (counted).
    const parent = await seedProject(t.pool, { status: 'active', name: 'Umbrella works', departmentId: deptB, members: pm });
    await markParent(t.pool, parent);
    const s1 = await seedProject(t.pool, { status: 'active', name: 'Sub one', departmentId: deptB, members: pm });
    const s2 = await seedProject(t.pool, { status: 'draft', name: 'Sub two', departmentId: deptB, members: pm });
    await t.pool.query(`UPDATE projects SET parent_id = $1 WHERE id = ANY($2::uuid[])`, [parent, [s1, s2]]);

    // Alpha works: one overdue, one blocked (due later), one done on time, a High risk and an open question.
    await task(pa, '2026-11-02');
    await task(pa, '2026-11-30', 'blocked');
    await task(pa, '2026-11-01', 'completed');
    await t.pool.query(
      `INSERT INTO risks (id, project_id, description, severity, review_on, origin_proposal_id, authorised_by, authorised_at)
       VALUES ($1, $2, 'Secret risk text', 'high', '2026-12-01', $3, $4, now())`,
      [uuidv7(), pa, await proposal(pa, 'risk'), pmId],
    );
    await t.pool.query(
      `INSERT INTO questions (id, project_id, text, requester_id, status, origin_proposal_id, authorised_by, authorised_at)
       VALUES ($1, $2, 'Secret question text', $3, 'open', $4, $3, now())`,
      [uuidv7(), pa, pmId, await proposal(pa, 'question')],
    );
    await task(pb, '2026-11-03');
    await task(old, '2026-11-04');
    await task(parent, '2026-11-04');
    await task(s1, '2026-11-05');
    await task(s2, '2026-11-06');

    admin = await t.signIn('admin@example.org');
    leader = await t.signIn('leader@example.org');
  });
  afterEach(async () => {
    await t?.close();
  });

  const grant = async (scope: Record<string, unknown>) => {
    const r = await admin.request('POST', '/admin/leadership-grants', { userId: leaderId, scope, startsOn: '2026-11-09', reason: 'Oversight' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body.grant.id as string;
  };
  const home = async (c: Client): Promise<Reply> => {
    const r = await c.request('GET', '/dashboard/home');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body as Reply;
  };
  const tile = (r: Reply, key: string) => {
    const v = r.items[key];
    assert.ok(v, `${key} is present`);
    assert.equal(v.kind, 'tile', key);
    return v as Tile;
  };
  const chart = (r: Reply, key: string) => {
    const v = r.items[key];
    assert.ok(v, `${key} is present`);
    assert.equal(v.kind, 'chart', key);
    return v as Chart;
  };
  const bars = (c: Chart) => c.rows.map((row) => [row.label, ...row.cells.map((x) => x.value)]);

  test('admin gets org items over the whole organisation', async () => {
    const r = await home(admin);
    assert.equal(r.groups.org, 'admin');
    for (const k of [...ORG_KEYS, 'org.trend']) assert.ok(r.items[k], k);

    assert.deepEqual(tile(r, 'org.active'), { kind: 'tile', value: 2, note: '1 Planned, 1 Deferred', link: `#/analytics?panel=progress&status=${ALL}`, tone: 'none' });
    assert.equal(tile(r, 'org.overdue').value, 4, 'Alpha, Beta and the two sub-projects; not the parent or the archived one');
    assert.equal(tile(r, 'org.overdue').link, `#/analytics?panel=problems&status=${ALL}`);
    assert.equal(tile(r, 'org.overdue').tone, 'overdue');
    assert.equal(tile(r, 'org.blocked').value, 1);
    assert.equal(tile(r, 'org.blocked').link, `#/analytics?panel=problems&status=${ALL}`);
    assert.equal(tile(r, 'org.risks').value, 1);
    assert.equal(tile(r, 'org.risks').link, `#/analytics?panel=problems&status=${ALL}`);

    const byState = chart(r, 'org.byState');
    assert.equal(byState.shape, 'bars');
    assert.equal(byState.unit, 'count');
    assert.deepEqual(bars(byState), [['Draft', 1], ['Planned', 1], ['Active', 2], ['Deferred', 1], ['Closed', 1]]);
    assert.deepEqual(
      byState.rows.map((x) => x.cells[0].link),
      ['draft', 'planned', 'active', 'deferred', 'closed'].map((s) => `#/analytics?panel=progress&status=${s}`),
    );

    const byDept = chart(r, 'org.byDept');
    assert.equal(byDept.shape, 'grouped');
    assert.deepEqual(byDept.series.map((s) => s.key), ['overdue', 'blocked']);
    assert.deepEqual(bars(byDept), [['Beta Unit', 3, 0], ['Alpha Unit', 1, 1]], 'most overdue and blocked first');
    assert.equal(byDept.more, 0);
    assert.equal(byDept.rows[0].cells[0].link, `#/analytics?panel=progress&status=${ALL}&department=${deptB}&ownership=owned`);

    const onTime = chart(r, 'org.onTimeByDept');
    assert.equal(onTime.unit, 'percent');
    // Alpha Unit: Alpha works has 2 due so far (one done); Beta Unit: 3 due, none done.
    assert.deepEqual(bars(onTime), [['Alpha Unit', 50], ['Beta Unit', 0]]);
    assert.equal(onTime.rows[1].cells[0].link, `#/analytics?panel=progress&status=${ALL}&department=${deptB}&ownership=owned`);

    const trend = chart(r, 'org.trend');
    assert.equal(trend.title, 'Tasks that became overdue each week');
    assert.equal(trend.period, 'Last 12 weeks');
    assert.equal(trend.shape, 'columns');
    assert.equal(trend.rows.length, 12);
    assert.equal(trend.rows[11].label, '9–15 Nov');
    // Trends are history: the archived project's task counts there; the parent's never.
    assert.equal(trend.rows[10].cells[0].value, 5);
    assert.ok(trend.rows.every((x) => x.cells[0].link === `#/analytics?panel=trends&status=${ALL}`));
  });

  test('leadership holder with a department scope sees only that department', async () => {
    await grant({ kind: 'departments', departmentIds: [deptA] });
    const r = await home(leader);
    assert.equal(r.groups.org, 'leadership');
    for (const k of ORG_KEYS) assert.ok(r.items[k], k);
    assert.deepEqual(tile(r, 'org.active'), { kind: 'tile', value: 1, note: '0 Planned, 1 Deferred', link: `#/leadership?status=${ALL}`, tone: 'none' });
    assert.equal(tile(r, 'org.overdue').value, 1);
    assert.equal(tile(r, 'org.overdue').link, `#/leadership?sort=overdue&status=${ALL}`);
    assert.equal(tile(r, 'org.blocked').link, `#/leadership?sort=overdue&status=${ALL}`);
    assert.equal(tile(r, 'org.risks').link, `#/leadership?sort=overdue&status=${ALL}`);
    const byState = chart(r, 'org.byState');
    assert.deepEqual(bars(byState), [['Draft', 0], ['Planned', 0], ['Active', 1], ['Deferred', 1], ['Closed', 1]]);
    assert.equal(byState.rows[2].cells[0].link, '#/leadership?status=active');
    const byDept = chart(r, 'org.byDept');
    assert.deepEqual(bars(byDept), [['Alpha Unit', 1, 1]]);
    assert.equal(byDept.rows[0].cells[0].link, `#/leadership?status=${ALL}&department=${deptA}`);
    assert.equal(r.items['org.trend'], undefined);
  });

  test('leadership and admin count the same projects', async () => {
    await grant({ kind: 'organisation' });
    const a = await home(admin);
    const l = await home(leader);
    for (const k of ['org.active', 'org.overdue', 'org.blocked', 'org.risks']) assert.equal(tile(l, k).value, tile(a, k).value, k);
    assert.equal(tile(l, 'org.active').note, tile(a, 'org.active').note);
    for (const k of ['org.byState', 'org.byDept', 'org.onTimeByDept']) assert.deepEqual(bars(chart(l, k)), bars(chart(a, k)), k);
  });

  test('hidden leadership fields do not change home figures', async () => {
    await grant({ kind: 'organisation' });
    const before = await home(leader);
    const save = await leader.request('PUT', '/me/preferences', {
      leadership: { fields: { order: ['name'], hidden: ['owningDepartment', 'status', 'onTime', 'overdue', 'blocked', 'significantRisks', 'taskCompletion'] } },
    });
    assert.equal(save.status, 200, JSON.stringify(save.body));
    const after = await home(leader);
    for (const k of ORG_KEYS) assert.deepEqual(after.items[k], before.items[k], k);
    assert.equal(tile(after, 'org.overdue').value, 4);
  });

  test('org.trend only for admins', async () => {
    await grant({ kind: 'organisation' });
    assert.ok((await home(admin)).items['org.trend']);
    assert.equal((await home(leader)).items['org.trend'], undefined);
  });

  test('expired grant gives no org items', async () => {
    const id = await grant({ kind: 'organisation' });
    await t.pool.query(`UPDATE leadership_grants SET starts_on = '2026-11-01', expires_on = '2026-11-08' WHERE id = $1`, [id]);
    const r = await home(leader);
    assert.equal(r.groups.org, null);
    assert.deepEqual(Object.keys(r.items).filter((k) => k.startsWith('org.')), []);
    // A team member with no grant: none either.
    const pm = await home(await t.signIn('pm@example.org'));
    assert.equal(pm.groups.org, null);
    assert.deepEqual(Object.keys(pm.items).filter((k) => k.startsWith('org.')), []);
  });

  test('no project content in org items', async () => {
    await grant({ kind: 'organisation' });
    for (const who of [admin, leader]) {
      const r = await home(who);
      const org = JSON.stringify(Object.fromEntries(Object.entries(r.items).filter(([k]) => k.startsWith('org.'))));
      for (const secret of ['Secret task title', 'Secret risk text', 'Secret question text', 'Secret proposal text', ...names]) assert.ok(!org.includes(secret), secret);
    }
  });
});
