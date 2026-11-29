import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import type { Pool, PoolClient } from 'pg';
import { uuidv7 } from '../common/uuid7';
import { PG_POOL } from '../db/database.module';
import { ONLY_LEADERSHIP_VIEWS } from '../projects/parent-views.service';
import { runFanOuts } from '../shared-items/fan-out';
import { SKIP_NO_DB } from '../testing/db';
import { testEnv } from '../testing/fakes';
import { type Reply, type TestApp, startTestApp } from '../testing/http';
import { type SiblingFamily, seedSiblings, seedSubProjects } from '../testing/sub-projects';
import { setScheduleCacheSize } from './forecast.service';
import { RESCHEDULED_NOTE, RESCHEDULE_NO_REVISE } from './reschedule-cause';
import { RESCHEDULE_FROM_SCHEDULE } from './reschedule-handler';
import { seedProject } from '../testing/projects';

/**
 * The parent's schedule (11a.4, spec §7 and §9, plan call 10): one summary row per sub-project, sorted and paged as the
 * grid; a row expanded into its shared items with local items counted; and Reschedule on a parent, which proposes the
 * shared items' new dates as one batch of amend_shared_item changes.
 */

interface Row {
  id: string;
  name: string;
  status: string;
  earliestStart: string | null;
  latestDue: string | null;
  percentDone: number;
  forecastFinish: string | null;
  lateDays: number;
  finishesLast: boolean;
}

/** Only in A's local work: never in the parent's schedule. */
const MARK = 'quillmarrow';

const ok = (r: Reply, status = 200) => {
  assert.equal(r.status, status, JSON.stringify(r.body));
  return r.body;
};

describe("the parent's schedule (11a.4, spec §9)", { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let f: SiblingFamily;
  let c: { id: string; name: string };

  // Today is Monday 9 November 2026 (UTC+8); the organisation works Monday to Friday.
  const task = async (projectId: string, title: string, over: { start?: string | null; due: string; status?: string; item?: string; ownDates?: boolean }) => {
    const id = uuidv7();
    await t.pool.query(
      `INSERT INTO tasks (id, project_id, parent_id, depth, title, assignee_id, due_on, status, authorised_by, authorised_at, planned_start, shared_item_id, own_dates)
       VALUES ($1, $2, NULL, 0, $3, $6, $4, $5, $6, now(), $7, $8, $9)`,
      [id, projectId, title, over.due, over.status ?? 'not_started', f.ids.own, over.start ?? null, over.item ?? null, over.ownDates ?? false],
    );
    return id;
  };
  const sharedItem = async (title: string, due: string, start: string | null = null) => {
    const id = uuidv7();
    await t.pool.query(
      `INSERT INTO shared_items (id, parent_id, title, due_on, planned_start, authorised_by, authorised_at) VALUES ($1, $2, $3, $4, $5, $6, now())`,
      [id, f.parent.id, title, due, start, f.ids.own],
    );
    return id;
  };
  const link = (projectId: string, taskId: string, afterId: string) =>
    t.pool.query(`INSERT INTO task_start_links (task_id, after_task_id, project_id, added_by, added_at) VALUES ($1, $2, $3, $4, now())`, [taskId, afterId, projectId, f.ids.pm]);
  const schedule = async (query = '') => ok(await f.pm.request('GET', `/projects/${f.parent.id}/schedule${query}`));

  beforeEach(async () => {
    t = await startTestApp();
    f = await seedSiblings(t);
    const [cId] = await seedSubProjects(t.pool, f.parent.id, 1, 'Programme Cedar');
    c = { id: cId, name: 'Programme Cedar 001' };
    // C has a Member of its own, so it takes the parent's changes as A and B do.
    await t.pool.query(`INSERT INTO memberships (id, project_id, user_id, role, starts_on) VALUES ($1, $2, $3, 'member', '2026-11-01')`, [uuidv7(), cId, f.b.memberId]);
    await t.pool.query(`UPDATE projects SET planned_end = '2026-11-20' WHERE id = $1`, [f.parent.id]);
  });
  afterEach(async () => {
    await t?.close();
  });

  test('3 sub-projects: rows sorted as the grid, 10 per page, parent forecast = latest open sub-project\'s, Finishes last on the latest (ties both)', async () => {
    await task(f.a.id, 'Collect the module outlines', { start: '2026-11-10', due: '2026-11-13' });
    await task(f.a.id, 'Book the panel room', { due: '2026-11-16', status: 'cancelled' });
    // A Cancelled task starts no bar.
    await task(f.a.id, 'Hire the coach', { start: '2026-11-02', due: '2026-11-05', status: 'cancelled' });
    await task(f.b.id, 'Draft the evidence index', { start: '2026-11-11', due: '2026-11-27' });
    // A task with no start counts from its due date, when that is earlier than any other task's start.
    await task(f.b.id, 'Print the cover sheets', { due: '2026-11-10' });
    await task(c.id, 'Check the staff records', { due: '2026-11-27' });
    // A's shared copy is Completed: half of its shared copies are done, as the grid counts them.
    const item = await sharedItem('Submit the self-assessment report', '2026-11-12');
    const other = await sharedItem('Send the visit plan', '2026-11-12');
    await task(f.a.id, 'Submit the self-assessment report', { due: '2026-11-12', item, status: 'completed' });
    await task(f.a.id, 'Send the visit plan', { due: '2026-11-12', item: other });

    const s = await schedule();
    assert.equal(s.today, '2026-11-09');
    assert.equal(s.plannedEnd, '2026-11-20');
    assert.equal(s.forecastFinish, '2026-11-27', 'the latest open sub-project');
    assert.deepEqual({ page: s.page, pages: s.pages, total: s.total }, { page: 1, pages: 1, total: 3 });
    // The grid's default: most overdue first, then by name.
    assert.deepEqual((s.rows as Row[]).map((r) => r.name), [f.a.name, f.b.name, c.name]);
    const [a, b, cr] = s.rows as Row[];
    assert.deepEqual(a, {
      id: f.a.id, name: f.a.name, status: 'active', earliestStart: '2026-11-10', latestDue: '2026-11-13', percentDone: 50,
      forecastFinish: '2026-11-13', lateDays: 0, finishesLast: false,
    });
    assert.equal(b.finishesLast, true);
    assert.equal(b.earliestStart, '2026-11-10', 'the earliest of each task start, or its due date when it has none');
    assert.equal(cr.finishesLast, true, 'a tie marks both');
    assert.equal(cr.earliestStart, '2026-11-27', 'no task has a start: the earliest due date');
    assert.equal(cr.percentDone, 0);

    const byName = await schedule('?sort=name&dir=desc');
    assert.deepEqual((byName.rows as Row[]).map((r) => r.name), [c.name, f.b.name, f.a.name]);
    assert.equal((await f.pm.request('GET', `/projects/${f.parent.id}/schedule?sort=forecast`)).status, 400, "the grid's sort options only");

    // Ten per page.
    await seedSubProjects(t.pool, f.parent.id, 9, 'Programme Dahlia');
    const first = await schedule('?sort=name');
    assert.deepEqual({ page: first.page, pages: first.pages, total: first.total, rows: first.rows.length }, { page: 1, pages: 2, total: 12, rows: 10 });
    const second = await schedule('?sort=name&page=2');
    assert.deepEqual((second.rows as Row[]).map((r) => r.name), ['Programme Dahlia 008', 'Programme Dahlia 009']);
    assert.equal(second.forecastFinish, '2026-11-27', 'counted over every open sub-project, not the page');
    const empty = (second.rows as Row[])[0];
    assert.deepEqual([empty.earliestStart, empty.latestDue, empty.forecastFinish, empty.finishesLast], [null, null, null, false]);
  });

  test("late days are counted against the parent's planned end", async () => {
    await task(f.a.id, 'Collect the module outlines', { due: '2026-11-20' });
    await task(f.b.id, 'Draft the evidence index', { due: '2026-11-27' });
    // Overdue: forecast to finish today, before the planned end.
    await task(c.id, 'Check the staff records', { due: '2026-11-02' });
    const rows = (await schedule('?sort=name')).rows as Row[];
    assert.deepEqual(rows.map((r) => [r.name, r.forecastFinish, r.lateDays]), [
      [f.a.name, '2026-11-20', 0],
      [f.b.name, '2026-11-27', 5],
      [c.name, '2026-11-09', 0],
    ]);
    // With no planned end there is nothing to be late against.
    await t.pool.query(`UPDATE projects SET planned_end = NULL WHERE id = $1`, [f.parent.id]);
    const none = await schedule('?sort=name');
    assert.equal(none.plannedEnd, null);
    assert.deepEqual((none.rows as Row[]).map((r) => r.lateDays), [0, 0, 0]);
  });

  test('expanding a row lists shared items and counts local items without names', async () => {
    const item = await sharedItem('Submit the self-assessment report', '2026-11-13', '2026-11-10');
    const own = await sharedItem('Send the visit plan', '2026-11-20');
    const pre = await task(f.a.id, `Prepare the ${MARK} pack`, { due: '2026-11-17' });
    const copy = await task(f.a.id, 'Submit the self-assessment report', { start: '2026-11-10', due: '2026-11-13', item });
    await link(f.a.id, copy, pre);
    await task(f.a.id, 'Send the visit plan', { due: '2026-11-24', item: own, ownDates: true });
    await task(f.a.id, `Close the ${MARK} file`, { due: '2026-11-04' });
    await task(f.a.id, 'Order the binders', { due: '2026-11-30' });
    // A held local task, not yet cleaned, is counted nowhere.
    const held = await task(f.a.id, `Hidden ${MARK} notes`, { due: '2026-11-02' });
    const caseId = uuidv7();
    await t.pool.query(
      `INSERT INTO quarantine_cases (id, project_id, item_kind, item_id, reason, marked_length, state, waiting_for_key, reported_at)
       VALUES ($1, $2, 'task', $3, 'Reported', 8, 'held', true, now())`,
      [caseId, f.a.id, held],
    );
    await t.pool.query(`UPDATE tasks SET held_case_id = $2 WHERE id = $1`, [held, caseId]);

    const r = await f.pm.raw('GET', `/projects/${f.parent.id}/schedule/sub-projects/${f.a.id}`);
    assert.equal(r.status, 200, r.text);
    const body = JSON.parse(r.text);
    assert.deepEqual(body, {
      sharedItems: [
        { sharedItemId: item, title: 'Submit the self-assessment report', plannedStart: '2026-11-10', dueOn: '2026-11-13', forecastFinish: '2026-11-23', lateDays: 6, ownDates: false },
        { sharedItemId: own, title: 'Send the visit plan', plannedStart: null, dueOn: '2026-11-24', forecastFinish: '2026-11-24', lateDays: 0, ownDates: true },
      ],
      localCount: 3,
      localLate: 1,
    });
    assert.ok(!r.text.toLowerCase().includes(MARK), 'local items are counted, never named');
    // A sub-project that is not this parent's is not found.
    assert.equal((await f.pm.request('GET', `/projects/${f.parent.id}/schedule/sub-projects/${f.parent.id}`)).status, 404);
  });

  test('a Deferred sub-project is shown without a forecast and not counted in the parent forecast', async () => {
    await task(f.a.id, 'Collect the module outlines', { due: '2026-11-20' });
    await task(f.b.id, 'Draft the evidence index', { due: '2026-11-25' });
    await task(c.id, 'Check the staff records', { start: '2026-11-12', due: '2026-12-04' });
    await t.pool.query(`UPDATE projects SET status = 'deferred' WHERE id = $1`, [c.id]);
    const s = await schedule('?sort=name&states=active,deferred');
    assert.equal(s.forecastFinish, '2026-11-25');
    const cr = (s.rows as Row[]).find((r) => r.id === c.id) as Row;
    assert.deepEqual(cr, {
      id: c.id, name: c.name, status: 'deferred', earliestStart: '2026-11-12', latestDue: '2026-12-04', percentDone: 0,
      forecastFinish: null, lateDays: 0, finishesLast: false,
    });
    assert.equal((s.rows as Row[]).find((r) => r.id === f.b.id)?.finishesLast, true);
    // The default filter (open sub-projects) leaves it out.
    assert.deepEqual(((await schedule()).rows as Row[]).map((r) => r.id).includes(c.id), false);
  });

  test('a sub-project member gets 404 by the parent views gate; the Administrator gets 403 ONLY_LEADERSHIP_VIEWS', async () => {
    await task(f.a.id, `Prepare the ${MARK} pack`, { due: '2026-11-20' });
    for (const viewer of [f.a.member, f.b.member, f.outsider]) {
      for (const p of ['schedule', `schedule/sub-projects/${f.a.id}`, 'reschedule']) {
        const r = await viewer.raw('GET', `/projects/${f.parent.id}/${p}`);
        assert.equal(r.status, 404, p);
        for (const word of [f.a.name, f.b.name, MARK]) assert.ok(!r.text.toLowerCase().includes(word.toLowerCase()), `${p} named ${word}`);
      }
    }
    const admin = await f.admin.request('GET', `/projects/${f.parent.id}/schedule`);
    assert.equal(admin.status, 403);
    assert.equal(admin.body.message, ONLY_LEADERSHIP_VIEWS);
  });

  test('every open sub-project has its forecast even when the cache holds fewer calculations than there are sub-projects', async () => {
    for (const id of [f.a.id, f.b.id, c.id]) await task(id, 'Collect the module outlines', { due: '2026-11-20' });
    const was = setScheduleCacheSize(2);
    try {
      const s = await schedule('?sort=name');
      assert.deepEqual((s.rows as Row[]).map((r) => r.forecastFinish), ['2026-11-20', '2026-11-20', '2026-11-20']);
      assert.equal(s.forecastFinish, '2026-11-20');
      assert.deepEqual((s.rows as Row[]).map((r) => r.finishesLast), [true, true, true]);
    } finally {
      setScheduleCacheSize(was);
    }
  });

  test('the parent schedule runs a fixed number of queries, however many sub-projects', async () => {
    await task(f.a.id, 'Collect the module outlines', { due: '2026-11-20' });
    const pool = t.app.get(PG_POOL) as Pool;
    const count = async () => {
      let n = 0;
      const query = pool.query;
      const connect = pool.connect;
      const wrapped = new Set<PoolClient>();
      pool.query = function (...args: unknown[]) {
        n += 1;
        return (query as (...a: unknown[]) => unknown).apply(pool, args);
      } as typeof pool.query;
      // pool.query connects with a callback (counted above); only a client taken with `await pool.connect()` is wrapped.
      pool.connect = function (...args: unknown[]) {
        if (typeof args[0] === 'function') return (connect as (...a: unknown[]) => unknown).apply(pool, args);
        return (connect as () => Promise<PoolClient>).apply(pool).then((client) => {
        if (!wrapped.has(client)) {
          wrapped.add(client);
          const q = client.query;
          client.query = function (...args: unknown[]) {
            n += 1;
            return (q as (...a: unknown[]) => unknown).apply(client, args);
          } as typeof client.query;
          const release = client.release;
          client.release = function (...args: unknown[]) {
            client.query = q;
            client.release = release;
            return (release as (...a: unknown[]) => unknown).apply(client, args);
          } as typeof client.release;
        }
        return client;
        });
      } as typeof pool.connect;
      try {
        ok(await f.pm.request('GET', `/projects/${f.parent.id}/schedule`));
      } finally {
        pool.query = query;
        pool.connect = connect;
      }
      return n;
    };
    const few = await count();
    const made = await seedSubProjects(t.pool, f.parent.id, 20, 'Programme Elm');
    for (const id of made) await task(id, 'Collect the module outlines', { due: '2026-11-20' });
    assert.equal(await count(), few, `${few} queries for 3 sub-projects, more for 23`);
  });

  test('parent Reschedule proposes the shared item\'s new dates; approval fans out to copies without own dates', async () => {
    const item = await sharedItem('Submit the self-assessment report', '2026-11-13', '2026-11-10');
    const onTime = await sharedItem('Send the visit plan', '2026-11-20');
    const pre = await task(f.a.id, `Prepare the ${MARK} pack`, { due: '2026-11-17' });
    const copyA = await task(f.a.id, 'Submit the self-assessment report', { start: '2026-11-10', due: '2026-11-13', item });
    await link(f.a.id, copyA, pre);
    // B's copy keeps its own dates (later still): it is left out, and is not changed.
    const copyB = await task(f.b.id, 'Submit the self-assessment report', { due: '2026-12-02', item, ownDates: true });
    // C's copy is on time.
    const copyC = await task(c.id, 'Submit the self-assessment report', { start: '2026-11-10', due: '2026-11-13', item });
    await task(f.a.id, 'Send the visit plan', { due: '2026-11-20', item: onTime });

    const preview = ok(await f.pm.request('GET', `/projects/${f.parent.id}/reschedule`));
    assert.deepEqual(preview.lines, [
      {
        sharedItemId: item, title: 'Submit the self-assessment report',
        from: { plannedStart: '2026-11-10', dueOn: '2026-11-13' },
        // Four working days, now ending on A's copy's forecast finish.
        to: { plannedStart: '2026-11-18', dueOn: '2026-11-23' },
        cause: { kind: 'pushed', subProjectId: f.a.id, lateDays: 6 },
        reason: `a copy in ${f.a.name} is forecast 6 working days late`,
      },
    ]);
    // A sub-project's Member may not; nor on a parent that is not Active.
    assert.equal((await f.a.member.request('POST', `/projects/${f.parent.id}/reschedule`, { sharedItemIds: [item] })).status, 404);

    const sent = ok(await f.pm.request('POST', `/projects/${f.parent.id}/reschedule`, { sharedItemIds: [item, onTime] }), 201);
    assert.equal(sent.requests.length, 1);
    const stored = (
      await t.pool.query(
        `SELECT r.kind, r.target_kind AS "targetKind", r.target_id AS "targetId", r.batch_id AS "batchId", v.terms, v.reason
           FROM change_requests r JOIN change_request_versions v ON v.request_id = r.id AND v.version = r.version WHERE r.batch_id = $1`,
        [sent.batchId],
      )
    ).rows;
    assert.deepEqual(stored, [
      {
        kind: 'amend_shared_item', targetKind: 'shared_item', targetId: item, batchId: sent.batchId, reason: RESCHEDULED_NOTE,
        terms: { plannedStart: '2026-11-18', dueOn: '2026-11-23', reason: RESCHEDULED_NOTE, cause: { kind: 'pushed', subProjectId: f.a.id, lateDays: 6 } },
      },
    ]);
    assert.ok(!JSON.stringify(stored).toLowerCase().includes(MARK), 'no title is stored');

    t.clock.advanceSeconds(60);
    const approved = ok(await f.own.request('POST', `/changes/batch/${sent.batchId}/approve`, {}));
    assert.deepEqual(approved.results.map((r: { outcome: string }) => r.outcome), ['applied']);
    assert.deepEqual(await runFanOuts({ pool: t.pool, clock: t.clock.now, secret: testEnv('').AUTH_SECRET as string }), {
      applied: 3, refused: 0, waiting: 0, not_applied: 0, skipped: 0, failed: 0,
    });
    const dates = async (id: string) =>
      (await t.pool.query(`SELECT to_char(planned_start, 'YYYY-MM-DD') AS s, to_char(due_on, 'YYYY-MM-DD') AS d FROM tasks WHERE id = $1`, [id])).rows[0];
    assert.deepEqual(
      (await t.pool.query(`SELECT to_char(planned_start, 'YYYY-MM-DD') AS s, to_char(due_on, 'YYYY-MM-DD') AS d FROM shared_items WHERE id = $1`, [item])).rows[0],
      { s: '2026-11-18', d: '2026-11-23' },
    );
    assert.deepEqual(await dates(copyA), { s: '2026-11-18', d: '2026-11-23' });
    assert.deepEqual(await dates(copyC), { s: '2026-11-18', d: '2026-11-23' });
    assert.deepEqual(await dates(copyB), { s: null, d: '2026-12-02' }, 'own dates are kept');

    // Once the item is on time, nothing is offered.
    assert.deepEqual(ok(await f.pm.request('GET', `/projects/${f.parent.id}/reschedule`)).lines, []);
  });

  test("a parent's reschedule cannot be revised or typed, and a cause naming a project outside the parent is not passed on", async () => {
    const item = await sharedItem('Submit the self-assessment report', '2026-11-13', '2026-11-10');
    const pre = await task(f.a.id, `Prepare the ${MARK} pack`, { due: '2026-11-17' });
    const copyA = await task(f.a.id, 'Submit the self-assessment report', { start: '2026-11-10', due: '2026-11-13', item });
    await link(f.a.id, copyA, pre);
    const sent = ok(await f.pm.request('POST', `/projects/${f.parent.id}/reschedule`, { sharedItemIds: [item] }), 201);
    const requestId = sent.requests[0].requestId as string;
    const elsewhere = await seedProject(t.pool, { status: 'active', name: 'Elsewhere works', members: [{ userId: f.ids.pm, role: 'pm' }] });
    const typed = { kind: 'pushed', subProjectId: elsewhere, lateDays: 9 };
    const revised = await f.pm.request('POST', `/changes/${requestId}/revise`, { terms: { dueOn: '2026-12-31', reason: 'Typed', cause: typed }, reason: 'Typed dates' });
    assert.equal(revised.status, 409, JSON.stringify(revised.body));
    assert.equal(revised.body.message, RESCHEDULE_NO_REVISE);
    const listed = async () => {
      const list = ok(await f.pm.request('GET', `/projects/${f.parent.id}/changes?status=pending`));
      return (Array.isArray(list) ? list : list.requests).find((r: { id: string }) => r.id === requestId);
    };
    assert.equal((await listed()).mayRevise, false);
    // A cause stored with a project that is not one of this parent's sub-projects is passed on without it.
    await t.pool.query(
      `INSERT INTO change_request_versions (request_id, version, terms, reason, author_id, at)
       SELECT request_id, 2, jsonb_set(terms, '{cause}', $2::jsonb), reason, author_id, now() FROM change_request_versions WHERE request_id = $1 AND version = 1`,
      [requestId, JSON.stringify(typed)],
    );
    await t.pool.query(`UPDATE change_requests SET version = 2 WHERE id = $1`, [requestId]);
    const view = await listed();
    assert.deepEqual(view.terms.cause, { kind: 'pushed', subProjectId: null, lateDays: 9 });
    assert.ok(!JSON.stringify(view).includes(elsewhere));
    // Withdrawn, a plain amendment cannot carry a cause, typed on the general route or added by a revision.
    ok(await f.pm.request('POST', `/changes/${requestId}/withdraw`, { reason: 'Reschedule again' }));
    const cause = { kind: 'pushed', subProjectId: f.a.id, lateDays: 6 };
    const typedSubmit = await f.pm.request('POST', `/projects/${f.parent.id}/changes`, {
      kind: 'amend_shared_item', targetKind: 'shared_item', targetId: item, terms: { dueOn: '2026-12-31', reason: 'Typed', cause },
    });
    assert.equal(typedSubmit.status, 400, JSON.stringify(typedSubmit.body));
    assert.equal(typedSubmit.body.message, RESCHEDULE_FROM_SCHEDULE);
    const plain = ok(await f.pm.request('POST', `/projects/${f.parent.id}/changes`, {
      kind: 'amend_shared_item', targetKind: 'shared_item', targetId: item, terms: { dueOn: '2026-12-31', reason: 'Later' },
    }), 201);
    const added = await f.pm.request('POST', `/changes/${plain.request.id}/revise`, { terms: { dueOn: '2026-12-30', reason: 'Later', cause }, reason: 'Later' });
    assert.equal(added.status, 409, JSON.stringify(added.body));
    assert.equal(added.body.message, RESCHEDULE_NO_REVISE);
    // Revising a plain amendment as before still works.
    assert.equal(ok(await f.pm.request('POST', `/changes/${plain.request.id}/revise`, { terms: { dueOn: '2026-12-30', reason: 'Later' }, reason: 'Later' })).request.version, 2);
  });
  test('an outsider sending a reschedule gets the same 404 for a parent and for any other project', async () => {
    for (const id of [f.parent.id, f.a.id]) {
      for (const body of [{}, { taskIds: [] }, { sharedItemIds: [] }]) {
        const r = await f.outsider.request('POST', `/projects/${id}/reschedule`, body);
        assert.equal(r.status, 404, `${id === f.parent.id ? 'parent' : 'sub-project'} ${JSON.stringify(body)}: ${JSON.stringify(r.body)}`);
        assert.deepEqual(r.body, (await f.outsider.request('POST', `/projects/${uuidv7()}/reschedule`, body)).body);
      }
    }
  });

});
