import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from '../common/uuid7';
import { HOME_ITEMS } from '../dashboards/home-items';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedProject, seedUser } from '../testing/projects';
import { seedSiblings } from '../testing/sub-projects';

// The test clock starts at 2026-11-09T02:00Z: today is Monday 2026-11-09 (UTC+8).
const PEOPLE = ['lead', 'mem', 'loner'] as const;
type Person = (typeof PEOPLE)[number];

type Cell = { value: number | null; text?: string; link: string | null };
type Value =
  | { kind: 'tile'; value: number; unit?: 'percent'; note: string; link: string; tone: string }
  | { kind: 'chart'; shape: string; title: string; period: string; series: { key: string; label: string; tone: string }[]; rows: { label: string; cells: Cell[] }[]; more: number; unit: string; empty?: string }
  | { kind: 'list'; total: number; rows: Array<Record<string, unknown>>; history?: number };
type Reply = { computedAt: string; groups: { my: true; projects: boolean; lead: boolean; decides: boolean; audits: boolean; org: string | null }; items: Record<string, Value> };

const tile = (r: Reply, key: string) => {
  const v = r.items[key];
  assert.ok(v, `${key} is present`);
  assert.equal(v.kind, 'tile', key);
  return v as Extract<Value, { kind: 'tile' }>;
};
const chart = (r: Reply, key: string) => {
  const v = r.items[key];
  assert.ok(v, `${key} is present`);
  assert.equal(v.kind, 'chart', key);
  return v as Extract<Value, { kind: 'chart' }>;
};
const list = (r: Reply, key: string) => {
  const v = r.items[key];
  assert.ok(v, `${key} is present`);
  assert.equal(v.kind, 'list', key);
  return v as Extract<Value, { kind: 'list' }>;
};
const cellValues = (c: Extract<Value, { kind: 'chart' }>) => c.rows.map((row) => row.cells.map((x) => x.value));

describe('home dashboard endpoint', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let harbour: string;
  let quay: string;
  const ids: Record<string, string> = {};
  const people = {} as Record<Person, Client>;

  async function task(o: { project: string; assignee: string; dueOn: string; status?: string; completedAt?: string; title?: string; parent?: string }): Promise<string> {
    const id = uuidv7();
    const status = o.status ?? 'not_started';
    await t.pool.query(
      `INSERT INTO tasks (id, project_id, parent_id, depth, title, assignee_id, due_on, status, completed_at, authorised_by, authorised_at)
       VALUES ($1, $2, $9, $10, $3, $4, $5, $6, $7, $8, now())`,
      [id, o.project, o.title ?? 'Task', o.assignee, o.dueOn, status, status === 'completed' ? (o.completedAt ?? '2026-11-05T02:00:00Z') : null, ids.lead, o.parent ?? null, o.parent ? 1 : 0],
    );
    return id;
  }
  async function proposal(project: string, kind: 'risk' | 'question'): Promise<string> {
    const id = uuidv7();
    await t.pool.query(
      `INSERT INTO human_proposals (id, project_id, kind, text, proposed_by, proposed_at, review_status, reviewed_by, reviewed_at)
       VALUES ($1, $2, $3, 'Proposed', $4, now(), 'approved', $4, now())`,
      [id, project, kind, ids.lead],
    );
    return id;
  }
  async function risk(project: string, severity: string): Promise<void> {
    await t.pool.query(
      `INSERT INTO risks (id, project_id, description, severity, responsible_id, review_on, status, origin_proposal_id, authorised_by, authorised_at)
       VALUES ($1, $2, 'Risk text', $3, $4, NULL, 'open', $5, $4, now())`,
      [uuidv7(), project, severity, ids.lead, await proposal(project, 'risk')],
    );
  }
  async function question(project: string, status: string): Promise<void> {
    await t.pool.query(
      `INSERT INTO questions (id, project_id, text, requester_id, status, origin_proposal_id, authorised_by, authorised_at)
       VALUES ($1, $2, 'Question text', $3, $4, $5, $3, '2026-11-02T02:00:00Z')`,
      [uuidv7(), project, ids.lead, status, await proposal(project, 'question')],
    );
  }

  /** An Audit or Oversight grant for `user` on `project`, approved by default, running 1 Nov to 31 Dec 2026. */
  async function grant(project: string, user: string, over: { kind?: 'audit' | 'oversight'; expiresOn?: string; suspended?: boolean; revoked?: boolean } = {}): Promise<string> {
    const id = uuidv7();
    await t.pool.query(
      `INSERT INTO access_grants (id, project_id, user_id, kind, purpose, scope, starts_on, expires_on, requested_by, requested_at, decision, decided_by, decided_at,
                                  suspended_at, suspended_by, revoked_at, revoked_by)
       VALUES ($1, $2, $3, $4, 'Annual audit', 'Everything', '2026-11-01', $5, $6, now(), 'approved', $6, now(),
               CASE WHEN $7 THEN now() END, CASE WHEN $7 THEN $6::uuid END, CASE WHEN $8 THEN now() END, CASE WHEN $8 THEN $6::uuid END)`,
      [id, project, user, over.kind ?? 'audit', over.expiresOn ?? '2026-12-31', ids.lead, over.suspended ?? false, over.revoked ?? false],
    );
    return id;
  }

  beforeEach(async () => {
    t = await startTestApp();
    const adminId = await seedUser(t.pool, 'root@example.com', 'enterprise_administrator');
    await t.pool.query(`INSERT INTO eligible_domains (id, domain, added_by, added_at) VALUES ($1, 'example.com', $2, now())`, [uuidv7(), adminId]);
    for (const p of PEOPLE) ids[p] = await seedUser(t.pool, `${p}@example.com`);
    harbour = await seedProject(t.pool, { status: 'active', name: 'Harbour works', members: [{ userId: ids.lead, role: 'pm' }, { userId: ids.mem, role: 'member' }] });
    quay = await seedProject(t.pool, { status: 'active', name: 'Quay lights', members: [{ userId: ids.mem, role: 'member' }] });
    // Harbour works: mem's overdue (4 days late), blocked (later), due today and completed tasks; the PM's overdue task.
    await task({ project: harbour, assignee: ids.mem, dueOn: '2026-11-05', status: 'in_progress' });
    await task({ project: harbour, assignee: ids.mem, dueOn: '2026-11-20', status: 'blocked' });
    await task({ project: harbour, assignee: ids.mem, dueOn: '2026-11-09' });
    await task({ project: harbour, assignee: ids.mem, dueOn: '2026-11-06', status: 'completed', completedAt: '2026-11-05T02:00:00Z' });
    await task({ project: harbour, assignee: ids.lead, dueOn: '2026-11-02' });
    await risk(harbour, 'high');
    await question(harbour, 'open');
    // Quay lights: mem's overdue task.
    await task({ project: quay, assignee: ids.mem, dueOn: '2026-11-06' });
    for (const p of PEOPLE) people[p] = await t.signIn(`${p}@example.com`);
  });
  afterEach(async () => {
    await t?.close();
  });

  const home = async (c: Client): Promise<Reply> => {
    const r = await c.request('GET', '/dashboard/home');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body as Reply;
  };

  test('team member groups', async () => {
    const r = await home(people.mem);
    assert.deepEqual(r.groups, { my: true, projects: true, lead: false, decides: false, audits: false, org: null });
    assert.equal(r.items['proj.risks'], undefined);
    assert.equal(r.items['proj.questions'], undefined);
    assert.equal(r.items['proj.onTimeChart'], undefined);
    assert.equal(r.items['org.active'], undefined);
    const keys = Object.keys(r.items).sort();
    const expected = HOME_ITEMS.filter((i) => i.group === 'my' || (i.group === 'projects' && !i.management)).map((i) => i.key).sort();
    assert.deepEqual(keys, expected);

    assert.deepEqual(tile(r, 'my.overdue'), { kind: 'tile', value: 2, note: 'Oldest 2 working days late', link: '#/my-tasks?show=overdue', tone: 'overdue' });
    assert.deepEqual(tile(r, 'my.dueSoon'), { kind: 'tile', value: 1, note: '1 due today', link: '#/my-tasks?show=due-soon', tone: 'dueSoon' });
    assert.equal(tile(r, 'my.blocked').value, 1);
    assert.equal(tile(r, 'my.blocked').link, '#/my-tasks?status=blocked');
    assert.equal(tile(r, 'my.done30').value, 1);
    assert.equal(tile(r, 'my.done30').link, '#/my-tasks?show=completed');
    assert.equal(tile(r, 'my.reviews').link, '#/reviews');
    assert.equal(tile(r, 'my.questions').link, '#/needs-you?kind=question');
    assert.equal(tile(r, 'my.riskReviews').link, '#/needs-you?kind=risk_review');

    const byState = chart(r, 'my.byState');
    assert.equal(byState.shape, 'stack');
    assert.deepEqual(cellValues(byState), [[2, 1, 1, 1]], 'Not started 2, In progress 1, Blocked 1, Completed 1');
    assert.deepEqual(byState.rows[0].cells.map((c) => c.link), ['#/my-tasks?status=not_started', '#/my-tasks?status=in_progress', '#/my-tasks?status=blocked', '#/my-tasks?show=completed']);
    const weeks = chart(r, 'my.dueWeeks');
    assert.deepEqual(weeks.rows.map((x) => x.cells[0].value), [2, 1, 1, 0, 0, 0, 0], 'Overdue 2, this week 1 (today), next week 1 (blocked, 20 Nov)');
    assert.equal(weeks.rows[0].cells[0].link, '#/my-tasks?show=overdue');
    assert.equal(weeks.rows[1].cells[0].link, '#/my-tasks?due=2026-11-09..2026-11-15');

    assert.deepEqual(tile(r, 'proj.count'), { kind: 'tile', value: 2, note: '2 Active', link: '#/projects', tone: 'none' });
    assert.equal(list(r, 'list.myProjects').total, 2);
    assert.equal(list(r, 'list.myProjects').rows[0].expanded, undefined, 'header only');
    assert.equal(list(r, 'list.myTasks').total, 4);
    assert.ok(list(r, 'list.myTasks').rows.length <= 5);
    assert.equal(list(r, 'list.needsYou').rows.length <= 5, true);
    // Needs you without the member's own tasks (U18): the full list holds their overdue and due-soon tasks; this one does not.
    const needs = list(r, 'list.needsYou') as unknown as { total: number; rows: { kind: string }[]; besidesTasks: { total: number; rows: { kind: string }[] } };
    assert.ok(needs.rows.some((x) => x.kind === 'overdue'), 'the full list has the overdue tasks');
    assert.ok(needs.besidesTasks.rows.every((x) => !['overdue', 'blocked', 'due_soon'].includes(x.kind)));
    assert.equal(needs.besidesTasks.total, needs.total - needs.rows.filter((x) => ['overdue', 'blocked', 'due_soon'].includes(x.kind)).length);
  });

  test('an Owner or Sponsor decides; a PM leads without deciding (D178)', async () => {
    // loner is Owner of Quay lights, which has a High risk; mem becomes Sponsor of Harbour works besides a Member of Quay.
    await t.pool.query(`INSERT INTO memberships (id, project_id, user_id, role, starts_on) VALUES ($1, $2, $3, 'owner', '2026-11-01')`, [uuidv7(), quay, ids.loner]);
    await t.pool.query(`INSERT INTO memberships (id, project_id, user_id, role, starts_on) VALUES ($1, $2, $3, 'sponsor', '2026-11-01')`, [uuidv7(), harbour, ids.mem]);
    await risk(quay, 'high');
    const owner = await home(people.loner);
    assert.deepEqual(owner.groups, { my: true, projects: true, lead: true, decides: true, audits: false, org: null }, 'owner');
    const row = list(owner, 'list.myProjects').rows[0] as { id: string; grant?: string | null; significantRisks?: number };
    assert.deepEqual([row.id, row.grant ?? null, row.significantRisks], [quay, null, 1], 'the row carries the significant risks for its attention statement (D177)');
    assert.equal((await home(people.mem)).groups.decides, true, 'sponsor');
    assert.equal((await home(people.lead)).groups.decides, false, 'the PM leads but does not decide');
  });

  test('lead sees management items over led projects only', async () => {
    // The lead is a plain Member of Quay lights, which has a Critical risk and an open question of its own.
    await t.pool.query(`INSERT INTO memberships (id, project_id, user_id, role, starts_on) VALUES ($1, $2, $3, 'member', '2026-11-01')`, [uuidv7(), quay, ids.lead]);
    await risk(quay, 'critical');
    await question(quay, 'answered');
    await risk(harbour, 'low');
    const r = await home(people.lead);
    assert.deepEqual(r.groups, { my: true, projects: true, lead: true, decides: false, audits: false, org: null });
    assert.deepEqual(tile(r, 'proj.risks'), { kind: 'tile', value: 1, note: 'in the 1 project you manage, own or sponsor', link: '#/projects?has=risks', tone: 'attention' });
    assert.deepEqual(tile(r, 'proj.questions'), { kind: 'tile', value: 1, note: 'in the 1 project you manage, own or sponsor', link: '#/projects?has=questions', tone: 'review' });
    const onTime = chart(r, 'proj.onTimeChart');
    assert.deepEqual(onTime.rows.map((x) => x.label), ['Harbour works']);
    assert.deepEqual(onTime.rows[0].cells[0], { value: 33, link: `#/projects/${harbour}` }, '1 of 3 due so far done');
    // Whole-project figures cover both projects.
    assert.equal(tile(r, 'proj.overdue').value, 3);
    assert.equal(tile(r, 'proj.count').value, 2);
  });

  test('compact My tasks rows say which list each task is in', async () => {
    for (const p of ['mem', 'lead'] as const) {
      type T = { id: string };
      const me = (await people[p].request('GET', '/dashboard/me')).body as { myTasks: Record<'overdue' | 'dueSoon' | 'later' | 'awaitingReview', T[]> };
      const expected = (['overdue', 'dueSoon', 'later', 'awaitingReview'] as const).flatMap((g) => me.myTasks[g].map((t) => [t.id, g]));
      const rows = list(await home(people[p]), 'list.myTasks').rows as { id: string; group: string }[];
      assert.deepEqual(rows.map((t) => [t.id, t.group]), expected.slice(0, 5), p);
    }
    const groups = (list(await home(people.mem), 'list.myTasks').rows as { group: string }[]).map((t) => t.group);
    assert.ok(groups.includes('overdue') && groups.includes('dueSoon'), `the member has overdue and due-soon tasks: ${groups}`);
  });

  test('my.overdue equals dashboard/me overdue length', async () => {
    for (const p of ['mem', 'lead'] as const) {
      const me = (await people[p].request('GET', '/dashboard/me')).body as { myTasks: { overdue: unknown[]; dueSoon: unknown[] } };
      const r = await home(people[p]);
      assert.equal(tile(r, 'my.overdue').value, me.myTasks.overdue.length, p);
      assert.equal(tile(r, 'my.dueSoon').value, me.myTasks.dueSoon.length, p);
    }
  });

  test('proj.overdue sums both projects for mem', async () => {
    const r = await home(people.mem);
    assert.deepEqual(tile(r, 'proj.overdue'), { kind: 'tile', value: 3, note: 'across all 2 of your projects', link: '#/projects?has=overdue', tone: 'overdue' });
    assert.equal(tile(r, 'proj.blocked').value, 1);
    assert.equal(tile(r, 'proj.blocked').link, '#/projects?has=blocked');
    assert.deepEqual(tile(r, 'proj.onTime'), { kind: 'tile', value: 25, unit: 'percent', note: '1 of 4 tasks due so far are done', link: '#/projects?sort=onTime', tone: 'none' });
    const weeks = chart(r, 'proj.dueWeeks');
    assert.deepEqual(weeks.rows.map((x) => x.cells[0].value), [3, 1, 1, 0, 0, 0, 0]);
    assert.equal(weeks.rows[0].cells[0].link, '#/projects?has=due&from=overdue&to=overdue');
    assert.equal(weeks.rows[2].cells[0].link, '#/projects?has=due&from=2026-11-16&to=2026-11-22');
    const byState = chart(r, 'proj.byState');
    assert.deepEqual(cellValues(byState), [[3, 1, 1, 1]]);
    assert.deepEqual(byState.rows[0].cells.map((c) => c.link), ['#/projects?has=not_started', '#/projects?has=in_progress', '#/projects?has=blocked', '#/projects?has=completed']);
    const progress = chart(r, 'proj.progress');
    assert.deepEqual(progress.rows.map((x) => x.label), ['Harbour works', 'Quay lights'], 'most overdue first');
    assert.deepEqual(progress.rows[0].cells[0], { value: 20, link: `#/projects/${harbour}` }, '1 of 5 leaves done');
    assert.equal(progress.more, 0);
  });

  test('outsider sees nothing', async () => {
    const r = await home(people.loner);
    assert.deepEqual(r.groups, { my: true, projects: false, lead: false, decides: false, audits: false, org: null });
    assert.deepEqual(Object.keys(r.items).filter((k) => !k.startsWith('my.') && !k.startsWith('list.')), []);
    for (const k of ['my.overdue', 'my.dueSoon', 'my.reviews', 'my.questions', 'my.riskReviews', 'my.blocked', 'my.done30']) assert.equal(tile(r, k).value, 0, k);
    const json = JSON.stringify(r);
    for (const secret of [harbour, quay, 'Harbour works', 'Quay lights']) assert.ok(!json.includes(secret), `no ${secret}`);
  });

  test('held and Deleted tasks are not counted', async () => {
    const gone = await task({ project: harbour, assignee: ids.mem, dueOn: '2026-11-03', status: 'blocked' });
    await t.pool.query(`UPDATE tasks SET deleted_at = now(), deleted_by = $2, delete_reason = 'Entered in error' WHERE id = $1`, [gone, ids.lead]);
    const held = await task({ project: harbour, assignee: ids.mem, dueOn: '2026-11-04', status: 'blocked' });
    const caseId = uuidv7();
    await t.pool.query(
      `INSERT INTO quarantine_cases (id, project_id, item_kind, item_id, reason, marked_length, state, waiting_for_key, reported_at)
       VALUES ($1, $2, 'task', $3, 'Reported', 8, 'held', true, now())`,
      [caseId, harbour, held],
    );
    await t.pool.query(`UPDATE tasks SET held_case_id = $2 WHERE id = $1`, [held, caseId]);
    const r = await home(people.mem);
    assert.equal(tile(r, 'my.overdue').value, 2);
    assert.equal(tile(r, 'my.blocked').value, 1);
    assert.equal(tile(r, 'proj.overdue').value, 3);
    assert.equal(tile(r, 'proj.blocked').value, 1);
    assert.deepEqual(cellValues(chart(r, 'proj.byState')), [[3, 1, 1, 1]]);
    assert.equal(chart(r, 'proj.dueWeeks').rows[0].cells[0].value, 3);
  });

  /** The tiles and the charts agree: Overdue column = proj.overdue, Blocked segment = proj.blocked (ruling R6). */
  const assertTilesMatchCharts = (r: Reply) => {
    assert.equal(chart(r, 'proj.dueWeeks').rows[0].cells[0].value, tile(r, 'proj.overdue').value, 'Overdue column = proj.overdue');
    assert.equal(chart(r, 'proj.byState').rows[0].cells[2].value, tile(r, 'proj.blocked').value, 'Blocked segment = proj.blocked');
  };

  test('a held task whose cleaning is done counts in the tiles and the charts alike', async () => {
    const cleaned = await task({ project: harbour, assignee: ids.mem, dueOn: '2026-11-04', status: 'blocked' });
    const caseId = uuidv7();
    await t.pool.query(
      `INSERT INTO quarantine_cases (id, project_id, item_kind, item_id, reason, marked_length, state, waiting_for_key, reported_at, cleaned_at)
       VALUES ($1, $2, 'task', $3, 'Reported', 8, 'cleaned', false, now(), now())`,
      [caseId, harbour, cleaned],
    );
    await t.pool.query(`UPDATE tasks SET held_case_id = $2 WHERE id = $1`, [cleaned, caseId]);
    const r = await home(people.mem);
    assert.equal(tile(r, 'proj.blocked').value, 2);
    assert.equal(chart(r, 'proj.byState').rows[0].cells[2].value, 2, 'Blocked segment');
    assert.equal(tile(r, 'proj.overdue').value, 4);
    assert.equal(chart(r, 'proj.dueWeeks').rows[0].cells[0].value, 4, 'Overdue column');
    assertTilesMatchCharts(r);
  });

  test('tasks at every level count, so a parent task and its subtask agree between tile and chart', async () => {
    const parent = await task({ project: harbour, assignee: ids.mem, dueOn: '2026-11-03' });
    await task({ project: harbour, assignee: ids.mem, dueOn: '2026-11-04', status: 'blocked', parent });
    const r = await home(people.mem);
    assert.equal(tile(r, 'proj.overdue').value, 5, 'both the parent task and its subtask');
    assert.equal(tile(r, 'proj.blocked').value, 2);
    assertTilesMatchCharts(r);
    assert.deepEqual(cellValues(chart(r, 'proj.byState')), [[4, 1, 2, 1]]);
  });

  test('On Hold member counts the project in proj.count only', async () => {
    await t.pool.query(`UPDATE memberships SET held_at = now(), held_by = $2, hold_reason = 'Checking' WHERE project_id = $1 AND user_id = $3`, [quay, ids.lead, ids.mem]);
    const r = await home(people.mem);
    assert.deepEqual(tile(r, 'proj.count'), { kind: 'tile', value: 2, note: '2 Active', link: '#/projects', tone: 'none' });
    assert.equal(tile(r, 'proj.overdue').value, 2, 'Harbour works only');
    assert.equal(tile(r, 'proj.overdue').note, 'in your 1 project', 'the held project gives no figures');
    assert.equal(chart(r, 'proj.dueWeeks').rows[0].cells[0].value, 2);
    assert.deepEqual(chart(r, 'proj.progress').rows.map((x) => x.label), ['Harbour works']);
    assert.equal(tile(r, 'my.overdue').value, 1, 'own task in the held project is not read');
  });

  test('My projects counts the Deferred and Closed projects under History (D138)', async () => {
    assert.equal(list(await home(people.mem), 'list.myProjects').history, undefined, 'none yet');
    await t.pool.query(`UPDATE projects SET status = 'deferred' WHERE id = $1`, [quay]);
    const r = await home(people.mem);
    assert.equal(list(r, 'list.myProjects').total, 1, 'Harbour works is current');
    assert.equal(list(r, 'list.myProjects').history, 1, 'Quay lights is in History');
  });

  test('no projects', async () => {
    const r = await home(people.loner);
    for (const k of ['my.overdue', 'my.dueSoon', 'my.reviews', 'my.questions', 'my.riskReviews', 'my.blocked', 'my.done30']) assert.equal(tile(r, k).value, 0, k);
    assert.equal(tile(r, 'my.overdue').note, 'Nothing late');
    for (const k of ['my.byState', 'my.dueWeeks']) assert.ok(chart(r, k).empty, `${k} says it is empty`);
    for (const k of ['list.needsYou', 'list.myTasks', 'list.myProjects']) assert.deepEqual([list(r, k).total, list(r, k).rows], [0, []], k);
  });

  test('parent and sub-project count once', async () => {
    const f = await seedSiblings(t);
    await task({ project: f.a.id, assignee: f.a.memberId, dueOn: '2026-11-02' });
    await task({ project: f.a.id, assignee: f.a.memberId, dueOn: '2026-11-03', status: 'completed', completedAt: '2026-11-03T02:00:00Z' });
    await task({ project: f.b.id, assignee: f.b.memberId, dueOn: '2026-11-04', status: 'blocked' });
    const pm = await home(f.pm);
    assert.equal(pm.groups.lead, true);
    assert.equal(tile(pm, 'proj.count').value, 1, 'the family is one project');
    assert.equal(tile(pm, 'proj.overdue').value, 2, 'each sub-project task once');
    assert.equal(tile(pm, 'proj.blocked').value, 1);
    assert.equal(tile(pm, 'proj.onTime').note, '1 of 3 tasks due so far are done');
    assert.deepEqual(cellValues(chart(pm, 'proj.byState')), [[1, 0, 1, 1]]);
    const progress = chart(pm, 'proj.progress');
    assert.equal(progress.rows.length, 1);
    assert.equal(progress.rows[0].label, `${f.parent.name} (all items)`);
    assert.deepEqual(progress.rows[0].cells[0], { value: 33, link: `#/projects/${f.parent.id}` });

    // A sub-project's Member sees their sub-project alone.
    const a = await home(f.a.member);
    assert.equal(tile(a, 'proj.count').value, 1);
    assert.equal(tile(a, 'proj.overdue').value, 1);
    assert.deepEqual(chart(a, 'proj.progress').rows.map((x) => x.label), [f.a.name]);
    const json = JSON.stringify(a);
    assert.ok(!json.includes(f.b.id) && !json.includes(f.b.name), 'nothing of the sibling');
  });
  test('an approved Audit or Oversight grant puts the project in My projects with its figures (ruling R7)', async () => {
    for (const kind of ['audit', 'oversight'] as const) {
      const id = await grant(harbour, ids.loner, { kind });
      const r = await home(people.loner);
      assert.deepEqual(r.groups, { my: true, projects: true, lead: false, decides: false, audits: true, org: null }, kind);
      const row = list(r, 'list.myProjects').rows[0] as { id: string; grant?: string | null; significantRisks?: number };
      assert.deepEqual([row.id, row.grant, row.significantRisks], [harbour, kind, 1], `${kind}: the row names the grant it is read through (D178)`);
      assert.equal(tile(r, 'proj.count').value, 1, kind);
      assert.equal(tile(r, 'proj.overdue').value, 2, `${kind}: mem's 5 Nov task and the PM's 2 Nov task`);
      assert.equal(tile(r, 'proj.blocked').value, 1, kind);
      assert.deepEqual(chart(r, 'proj.progress').rows.map((x) => x.label), ['Harbour works'], kind);
      assert.equal(tile(r, 'my.overdue').value, 0, `${kind}: none of the tasks are the auditor's`);
      const json = JSON.stringify(r);
      assert.ok(!json.includes(quay) && !json.includes('Quay lights'), `${kind}: nothing of the project the grant does not cover`);
      await t.pool.query(`DELETE FROM access_grants WHERE id = $1`, [id]);
    }
  });

  test('a suspended, revoked, expired, declined or pending grant shows nothing of the project', async () => {
    const cases: Array<[string, () => Promise<void>]> = [
      ['suspended', async () => void (await grant(harbour, ids.loner, { suspended: true }))],
      ['revoked', async () => void (await grant(harbour, ids.loner, { revoked: true }))],
      ['expired', async () => void (await grant(harbour, ids.loner, { expiresOn: '2026-11-08' }))],
      ['declined', async () => void (await t.pool.query(`UPDATE access_grants SET decision = 'declined' WHERE id = $1`, [await grant(harbour, ids.loner)]))],
      ['pending', async () => void (await t.pool.query(`UPDATE access_grants SET decision = NULL, decided_by = NULL, decided_at = NULL WHERE id = $1`, [await grant(harbour, ids.loner)]))],
    ];
    for (const [label, make] of cases) {
      await make();
      const r = await home(people.loner);
      assert.equal(r.groups.projects, false, label);
      const json = JSON.stringify(r);
      for (const secret of [harbour, 'Harbour works']) assert.ok(!json.includes(secret), `${label}: no ${secret}`);
      await t.pool.query(`DELETE FROM access_grants WHERE project_id = $1`, [harbour]);
    }
  });

  test('a grant on a parent folds its readable sub-projects into one row, each record counted once', async () => {
    const f = await seedSiblings(t);
    await task({ project: f.a.id, assignee: f.a.memberId, dueOn: '2026-11-02' });
    await task({ project: f.a.id, assignee: f.a.memberId, dueOn: '2026-11-03', status: 'completed', completedAt: '2026-11-03T02:00:00Z' });
    await task({ project: f.b.id, assignee: f.b.memberId, dueOn: '2026-11-04', status: 'blocked' });
    await grant(f.parent.id, ids.loner);
    const r = await home(people.loner);
    assert.equal(r.groups.lead, false);
    assert.equal(tile(r, 'proj.count').value, 1, 'the family is one project');
    assert.equal(tile(r, 'proj.overdue').value, 2, 'each sub-project task once');
    assert.equal(tile(r, 'proj.blocked').value, 1);
    assert.equal(tile(r, 'proj.onTime').note, '1 of 3 tasks due so far are done');
    assert.deepEqual(cellValues(chart(r, 'proj.byState')), [[1, 0, 1, 1]]);
    const progress = chart(r, 'proj.progress');
    assert.deepEqual(progress.rows.map((x) => x.label), [`${f.parent.name} (all items)`]);
    assert.deepEqual(progress.rows[0].cells[0], { value: 33, link: `#/projects/${f.parent.id}` });
    // The My projects list mirrors the Projects table, which lists each readable sub-project by itself as well.
    assert.deepEqual(list(r, 'list.myProjects').rows.map((x) => x.id).sort(), [f.parent.id, f.a.id, f.b.id].sort());
  });
});
