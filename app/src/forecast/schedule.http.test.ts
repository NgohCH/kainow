import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from '../common/uuid7';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedProject, seedUser } from '../testing/projects';
import { markParent } from '../testing/sub-projects';

interface Row {
  id: string;
  parentId: string | null;
  depth: number;
  title: string;
  assignee: { id: string; name: string; outside: boolean; outsideDomain: string | null } | null;
  status: string;
  plannedStart: string | null;
  dueOn: string;
  completedOn: string | null;
  noStartDate: boolean;
  forecastStart: string;
  forecastFinish: string;
  lateDays: number;
  slack: number | null;
  critical: boolean;
  startsAfter: { id: string; state: string }[];
  warnings: { kind: string; afterId: string }[];
  pushedBy: string | null;
  overdueDays: number;
  ownDates: boolean;
  sharedItemId: string | null;
}

describe('the schedule reply (11a.4)', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let projectId: string;
  const ids: Record<string, string> = {};
  const people: Record<string, Client> = {};

  beforeEach(async () => {
    t = await startTestApp();
    await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    for (const p of ['pm', 'owner', 'mem']) ids[p] = await seedUser(t.pool, `${p}@example.org`);
    projectId = await seedProject(t.pool, {
      status: 'active',
      members: [
        { userId: ids.pm, role: 'pm' },
        { userId: ids.owner, role: 'owner' },
        { userId: ids.mem, role: 'member' },
      ],
    });
    await t.pool.query(`UPDATE projects SET planned_end = '2026-11-30' WHERE id = $1`, [projectId]);
    for (const p of ['pm', 'owner', 'mem']) people[p] = await t.signIn(`${p}@example.org`);
  });
  afterEach(async () => {
    await t?.close();
  });

  const task = async (title: string, over: { start?: string | null; due: string; status?: string; parent?: string; completedAt?: string; project?: string }) => {
    const id = uuidv7();
    await t.pool.query(
      `INSERT INTO tasks (id, project_id, parent_id, depth, title, assignee_id, due_on, status, authorised_by, authorised_at, planned_start, completed_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now(), $10, $11)`,
      [id, over.project ?? projectId, over.parent ?? null, over.parent ? 1 : 0, title, ids.mem, over.due, over.status ?? 'not_started', ids.owner, over.start ?? null, over.completedAt ?? null],
    );
    return id;
  };
  const link = (taskId: string, afterId: string) =>
    t.pool.query(`INSERT INTO task_start_links (task_id, after_task_id, project_id, added_by, added_at) VALUES ($1, $2, $3, $4, clock_timestamp())`, [taskId, afterId, projectId, ids.pm]);
  const schedule = async (who = 'pm', project = projectId) => {
    const r = await people[who].request('GET', `/projects/${project}/schedule`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body;
  };
  const rowOf = (body: { rows: Row[] }, id: string): Row => {
    const row = body.rows.find((x) => x.id === id);
    assert.ok(row, `row ${id} is listed`);
    return row;
  };
  const version = async () => Number((await t.pool.query(`SELECT schedule_version AS v FROM projects WHERE id = $1`, [projectId])).rows[0].v);

  test('the reply lists every live task with its forecast, slack and critical marks', async () => {
    const a = await task('Alpha', { start: '2026-11-10', due: '2026-11-13' });
    const b = await task('Beta', { start: '2026-11-12', due: '2026-11-13' });
    const c = await task('Gamma', { due: '2026-11-20' });
    const s = await task('Gamma part', { due: '2026-11-18', parent: c });
    const d = await task('Delta', { due: '2026-11-05', status: 'completed', completedAt: '2026-11-06T09:00:00+08:00' });
    const x = await task('Dropped', { due: '2026-11-12', status: 'cancelled' });
    const gone = await task('Gone', { due: '2026-11-12' });
    await t.pool.query(`UPDATE tasks SET deleted_at = now(), deleted_by = $2, delete_reason = 'Entered in error' WHERE id = $1`, [gone, ids.pm]);
    await link(b, a);
    await link(b, x);
    await link(b, gone);

    const body = await schedule();
    assert.equal(body.today, '2026-11-09');
    assert.equal(body.plannedEnd, '2026-11-30');
    assert.equal(body.forecastFinish, '2026-11-20');
    assert.equal(body.criticalShown, true);
    assert.ok(Array.isArray(body.stagePeriods) && body.stagePeriods.length > 0, 'stage periods for grouping');
    assert.deepEqual(body.rows.map((r: Row) => r.id).sort(), [a, b, c, s, d].sort(), 'Cancelled and Deleted tasks are not rows');
    // A subtask comes straight after its parent.
    const order = body.rows.map((r: Row) => r.id);
    assert.equal(order.indexOf(s), order.indexOf(c) + 1);

    const alpha = rowOf(body, a);
    assert.deepEqual(
      { title: alpha.title, assignee: alpha.assignee, status: alpha.status, plannedStart: alpha.plannedStart, dueOn: alpha.dueOn, noStartDate: alpha.noStartDate },
      { title: 'Alpha', assignee: { id: ids.mem, name: alpha.assignee?.name as string, outside: false, outsideDomain: null }, status: 'not_started', plannedStart: '2026-11-10', dueOn: '2026-11-13', noStartDate: false },
    );
    assert.equal(typeof alpha.assignee?.name, 'string');
    assert.deepEqual([alpha.forecastStart, alpha.forecastFinish, alpha.lateDays, alpha.slack, alpha.critical], ['2026-11-10', '2026-11-13', 0, 3, false]);

    const beta = rowOf(body, b);
    assert.deepEqual([beta.forecastStart, beta.forecastFinish, beta.lateDays, beta.pushedBy, beta.slack, beta.critical], ['2026-11-16', '2026-11-17', 2, a, 3, false]);
    assert.deepEqual(beta.warnings, [{ kind: 'starts_before', afterId: a }]);
    assert.deepEqual(beta.startsAfter, [
      { id: a, state: 'open' },
      { id: x, state: 'cancelled' },
      { id: gone, state: 'deleted' },
    ]);
    assert.equal(beta.ownDates, false);
    assert.equal(beta.sharedItemId, null);

    const gamma = rowOf(body, c);
    assert.deepEqual([gamma.noStartDate, gamma.forecastStart, gamma.forecastFinish, gamma.slack, gamma.critical], [true, '2026-11-20', '2026-11-20', 0, true]);
    const part = rowOf(body, s);
    assert.deepEqual([part.parentId, part.depth, part.slack, part.critical], [c, 1, 2, false]);
    const delta = rowOf(body, d);
    assert.deepEqual([delta.status, delta.completedOn, delta.forecastFinish, delta.slack, delta.critical], ['completed', '2026-11-06', '2026-11-06', null, false]);

    assert.deepEqual(body.summary, { lateCount: 1, criticalCount: 1, warningCount: 1 });
    assert.equal(body.mayReschedule, true);
    assert.equal(body.rescheduleCount, 1, 'only Beta is forecast away from its approved dates');
    assert.doesNotMatch(JSON.stringify(body), /Gone/);
  });

  test('changing a due date, a link, a status or a holiday changes the next reply (version raised)', async () => {
    const a = await task('Alpha', { start: '2026-11-10', due: '2026-11-13' });
    const b = await task('Beta', { start: '2026-11-16', due: '2026-11-17' });
    const e = await task('Echo', { due: '2026-11-12' });
    let v = await version();
    let body = await schedule();
    assert.equal(rowOf(body, b).forecastFinish, '2026-11-17');
    const echoSlack = rowOf(body, e).slack as number;
    assert.equal(echoSlack, 3);
    // Unchanged: the same answer.
    assert.deepEqual(await schedule(), body);

    // A due date, through an approved change.
    const r = await people.owner.request('POST', `/projects/${projectId}/changes`, {
      kind: 'amend_task', targetKind: 'task', targetId: a, terms: { reason: 'Later supplier', dueOn: '2026-11-16' }, approve: true,
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.ok((await version()) > v, 'a due date raises the version');
    v = await version();
    body = await schedule();
    assert.equal(rowOf(body, a).forecastFinish, '2026-11-16');

    // A link.
    await link(b, a);
    assert.ok((await version()) > v, 'a link raises the version');
    v = await version();
    body = await schedule();
    assert.deepEqual([rowOf(body, b).forecastStart, rowOf(body, b).forecastFinish, rowOf(body, b).pushedBy], ['2026-11-17', '2026-11-18', a]);

    // A status.
    await t.pool.query(`UPDATE tasks SET status = 'completed', completed_at = $2 WHERE id = $1`, [a, t.clock.now()]);
    assert.ok((await version()) > v, 'a status raises the version');
    v = await version();
    body = await schedule();
    assert.equal(rowOf(body, a).completedOn, '2026-11-09');
    assert.deepEqual([rowOf(body, b).forecastFinish, rowOf(body, b).pushedBy], ['2026-11-17', null]);
    const before = rowOf(body, e).slack as number;

    // A project holiday.
    await t.pool.query(`INSERT INTO holidays (id, project_id, on_date, name, added_by, added_at) VALUES ($1, $2, '2026-11-13', 'Founders day', $3, now())`, [uuidv7(), projectId, ids.pm]);
    assert.ok((await version()) > v, 'a holiday raises the version');
    v = await version();
    body = await schedule();
    assert.equal(rowOf(body, e).slack, before - 1);

    // An organisation holiday and the organisation's working days raise every project's version.
    await t.pool.query(`INSERT INTO holidays (id, project_id, on_date, name, added_by, added_at) VALUES ($1, NULL, '2026-11-16', 'Organisation day', $2, now())`, [uuidv7(), ids.pm]);
    assert.ok((await version()) > v, 'an organisation holiday raises the version');
    v = await version();
    await t.pool.query(`UPDATE notification_settings SET weekdays = ARRAY[1,2,3,4,5,6]::smallint[] WHERE id = 1`);
    assert.ok((await version()) > v, "the organisation's working days raise the version");
    v = await version();
    await t.pool.query(`INSERT INTO project_notification_settings (project_id, day_counting) VALUES ($1, 'calendar')`, [projectId]);
    assert.ok((await version()) > v, "the project's own calendar raises the version");
    v = await version();
    body = await schedule();
    assert.equal(rowOf(body, e).slack, 5, 'plain days in calendar mode');

    // Deleting a task raises it, and so does restoring it.
    await t.pool.query(`UPDATE tasks SET deleted_at = now(), deleted_by = $2, delete_reason = 'Entered in error' WHERE id = $1`, [e, ids.pm]);
    assert.ok((await version()) > v, 'deleting raises the version');
    v = await version();
    assert.equal((await schedule()).rows.some((x: Row) => x.id === e), false);
    await t.pool.query(`UPDATE tasks SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL WHERE id = $1`, [e]);
    assert.ok((await version()) > v, 'restoring raises the version');
    assert.equal((await schedule()).rows.some((x: Row) => x.id === e), true);
  });

  test("a change made by the fan-out worker's SQL also raises the version", async () => {
    const a = await task('Alpha', { start: '2026-11-10', due: '2026-11-13' });
    const v = await version();
    assert.equal(rowOf(await schedule(), a).forecastFinish, '2026-11-13');
    // The statement the worker uses to write a copy's common part.
    await t.pool.query(`UPDATE tasks SET title = $2, description = $3, due_on = $4, planned_start = $5 WHERE id = $1`, [a, 'Alpha (shared)', 'From the parent', '2026-11-19', '2026-11-17']);
    assert.ok((await version()) > v);
    const row = rowOf(await schedule(), a);
    assert.deepEqual([row.title, row.forecastStart, row.forecastFinish], ['Alpha (shared)', '2026-11-17', '2026-11-19']);
  });

  test('a title change shows at once although it raises no version', async () => {
    const a = await task('Alpha', { due: '2026-11-13' });
    await schedule();
    const v = await version();
    await t.pool.query(`UPDATE tasks SET title = 'Alpha renamed' WHERE id = $1`, [a]);
    assert.equal(await version(), v, 'a title is not a scheduling input');
    assert.equal(rowOf(await schedule(), a).title, 'Alpha renamed');
  });

  test('the next day recalculates (clock moved to 00:00 UTC+8)', async () => {
    const a = await task('Alpha', { due: '2026-11-09' });
    let row = rowOf(await schedule(), a);
    assert.deepEqual([row.forecastFinish, row.lateDays], ['2026-11-09', 0]);
    // 15:50Z is 23:50 on 9 November in UTC+8 (signing in again moves the clock a minute).
    t.clock.ms = Date.UTC(2026, 10, 9, 15, 50, 0);
    people.pm = await t.signIn('pm@example.org');
    let body = await schedule();
    assert.equal(body.today, '2026-11-09');
    assert.equal(rowOf(body, a).lateDays, 0);
    // 16:00:01Z is 00:00:01 on 10 November in UTC+8.
    t.clock.ms = Date.UTC(2026, 10, 9, 16, 0, 1);
    body = await schedule();
    assert.equal(body.today, '2026-11-10');
    row = rowOf(body, a);
    assert.deepEqual([row.forecastFinish, row.lateDays], ['2026-11-10', 1]);
    assert.equal(body.rescheduleCount, 1);
  });

  test('forecasts change no due date, reminder, overdue label or Due soon count', async () => {
    const a = await task('Alpha', { start: '2026-11-10', due: '2026-11-13' });
    const b = await task('Beta', { start: '2026-11-12', due: '2026-11-13' });
    await task('Late one', { due: '2026-11-05' });
    await link(b, a);
    const strip = (x: Record<string, unknown>) => {
      const { computedAt: _c, ...rest } = x;
      return rest;
    };
    const dash = strip((await people.pm.request('GET', `/projects/${projectId}/dashboard`)).body);
    const records = (await people.pm.request('GET', `/projects/${projectId}/records`)).body;
    const dues = (await t.pool.query(`SELECT id, to_char(due_on, 'YYYY-MM-DD') AS due FROM tasks WHERE project_id = $1 ORDER BY id`, [projectId])).rows;
    const reminders = (await t.pool.query(`SELECT count(*)::int AS n FROM email_outbox`)).rows[0].n;

    const body = await schedule();
    assert.equal(rowOf(body, b).lateDays, 2, 'Beta is forecast late');

    assert.deepEqual(strip((await people.pm.request('GET', `/projects/${projectId}/dashboard`)).body), dash);
    assert.deepEqual((await people.pm.request('GET', `/projects/${projectId}/records`)).body, records);
    assert.deepEqual((await t.pool.query(`SELECT id, to_char(due_on, 'YYYY-MM-DD') AS due FROM tasks WHERE project_id = $1 ORDER BY id`, [projectId])).rows, dues);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM email_outbox`)).rows[0].n, reminders);
    assert.equal((dash.measures as { overdue: number }).overdue, 1, 'the overdue count keeps the approved dates');
  });

  test('a Member sees the same rows as the PM', async () => {
    const a = await task('Alpha', { start: '2026-11-10', due: '2026-11-13' });
    const b = await task('Beta', { start: '2026-11-12', due: '2026-11-13' });
    await link(b, a);
    const pm = await schedule('pm');
    const mem = await schedule('mem');
    assert.deepEqual(mem.rows, pm.rows);
    assert.deepEqual({ ...mem, mayReschedule: true }, pm);
    assert.equal(mem.mayReschedule, false);
    assert.equal((await schedule('owner')).mayReschedule, true);
    // Only on an Active project.
    await t.pool.query(`UPDATE projects SET status = 'deferred' WHERE id = $1`, [projectId]);
    assert.equal((await schedule('pm')).mayReschedule, false);
  });

  test('the Overview carries forecastFinish', async () => {
    const dash = async (project = projectId) => {
      const r = await people.pm.request('GET', `/projects/${project}/dashboard`);
      assert.equal(r.status, 200, JSON.stringify(r.body));
      return r.body.measures.forecastFinish;
    };
    assert.equal(await dash(), null, 'no open task, no forecast');
    const a = await task('Alpha', { start: '2026-11-10', due: '2026-11-13' });
    const b = await task('Beta', { start: '2026-11-12', due: '2026-11-13' });
    await link(b, a);
    assert.equal(await dash(), '2026-11-17');
    assert.equal(await dash(), (await schedule()).forecastFinish);
    // A parent's schedule is its summary: one row per sub-project (none here), and no forecast without one.
    const parent = await seedProject(t.pool, { status: 'active', name: 'Parent works', members: [{ userId: ids.pm, role: 'pm' }] });
    await markParent(t.pool, parent);
    assert.equal(await dash(parent), null);
    const r = await people.pm.request('GET', `/projects/${parent}/schedule`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual({ forecastFinish: r.body.forecastFinish, total: r.body.total, rows: r.body.rows }, { forecastFinish: null, total: 0, rows: [] });
  });

  test('an unchanged project is served from the cache', async () => {
    await task('Alpha', { due: '2026-11-13' });
    const { scheduleCalculations } = await import('./forecast.service');
    await schedule();
    const n = scheduleCalculations();
    await schedule();
    await schedule('mem');
    await people.pm.request('GET', `/projects/${projectId}/dashboard`);
    assert.equal(scheduleCalculations(), n, 'no new calculation');
    await task('Beta', { due: '2026-11-14' });
    await schedule();
    assert.equal(scheduleCalculations(), n + 1);
  });

  test('a milestone row says so, sits on its due date, and marking a task raises the version', async () => {
    const work = await task('Work', { start: '2026-11-09', due: '2026-11-11' });
    const m = await task('Go live', { due: '2026-11-18' });
    await t.pool.query(`UPDATE tasks SET is_milestone = true WHERE id = $1`, [m]);
    const body = await schedule();
    const row = rowOf(body, m) as Row & { isMilestone: boolean; effortHours: number | null };
    assert.equal(row.isMilestone, true);
    assert.equal(row.effortHours, null);
    assert.deepEqual([row.forecastStart, row.forecastFinish], ['2026-11-18', '2026-11-18']);
    assert.equal((rowOf(body, work) as Row & { isMilestone: boolean }).isMilestone, false);
    // Un-marking it changes its length, so the cached calculation must not be reused.
    await t.pool.query(`UPDATE tasks SET is_milestone = false WHERE id = $1`, [m]);
    const again = await schedule();
    assert.equal((rowOf(again, m) as Row & { isMilestone: boolean }).isMilestone, false);
  });

  test('overdueDays counts working days past an open task due date, and is 0 otherwise', async () => {
    const fri = await task('Late Friday', { due: '2026-11-06' });
    const thu = await task('Late Thursday', { due: '2026-11-05' });
    const done = await task('Done late', { due: '2026-11-05', status: 'completed', completedAt: '2026-11-06T02:00:00Z' });
    const fut = await task('Not yet', { due: '2026-11-12' });
    // Saturday 7 November in UTC+8: Friday's task is 1 working day overdue at least.
    t.clock.ms = Date.UTC(2026, 10, 7, 4, 0, 0);
    let body = await schedule();
    assert.equal(body.today, '2026-11-07');
    assert.deepEqual([fri, thu, done, fut].map((id) => rowOf(body, id).overdueDays), [1, 1, 0, 0]);
    // Monday 9 November: Friday's task is 1 working day overdue, Thursday's 2.
    t.clock.ms = Date.UTC(2026, 10, 9, 4, 0, 0);
    body = await schedule();
    assert.deepEqual([fri, thu, done, fut].map((id) => rowOf(body, id).overdueDays), [1, 2, 0, 0]);
  });
});
