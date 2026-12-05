import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from '../common/uuid7';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type Reply, type TestApp, startTestApp } from '../testing/http';
import { seedProject, seedUser } from '../testing/projects';
import { seedSiblings } from '../testing/sub-projects';
import { RESCHEDULED_NOTE, RESCHEDULE_NO_REVISE } from './reschedule-cause';
import { CHANGED_SINCE, NOTHING_TO_RESCHEDULE, NOT_A_RESCHEDULER, NOT_ACTIVE, RESCHEDULE_FROM_SCHEDULE } from './reschedule-handler';

interface Line {
  taskId: string;
  title: string;
  from: { plannedStart: string | null; dueOn: string };
  to: { plannedStart: string | null; dueOn: string };
  cause: { kind: string; afterTaskId?: string | null; lateDays?: number };
  reason: string;
}

const ok = (r: Reply, status = 200) => {
  assert.equal(r.status, status, JSON.stringify(r.body));
  return r.body;
};
const refused = (r: Reply, status: number, message: string) => {
  assert.equal(r.status, status, JSON.stringify(r.body));
  assert.equal(r.body.message, message);
};

describe('Reschedule (11a.4, spec §7)', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;

  afterEach(async () => {
    await t?.close();
  });

  describe('in one project', () => {
    let projectId: string;
    const ids: Record<string, string> = {};
    const people: Record<string, Client> = {};

    beforeEach(async () => {
      t = await startTestApp();
      await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
      for (const p of ['pm', 'deputy', 'owner', 'sponsor', 'mem']) ids[p] = await seedUser(t.pool, `${p}@example.org`);
      projectId = await seedProject(t.pool, {
        status: 'active',
        members: [
          { userId: ids.pm, role: 'pm' },
          { userId: ids.deputy, role: 'deputy_pm' },
          { userId: ids.owner, role: 'owner' },
          { userId: ids.sponsor, role: 'sponsor' },
          { userId: ids.mem, role: 'member' },
        ],
      });
      for (const p of ['pm', 'deputy', 'owner', 'sponsor', 'mem']) people[p] = await t.signIn(`${p}@example.org`);
    });

    // Today is Monday 9 November 2026 (UTC+8).
    const task = async (title: string, over: { start?: string | null; due: string; status?: string; completedAt?: string }) => {
      const id = uuidv7();
      await t.pool.query(
        `INSERT INTO tasks (id, project_id, parent_id, depth, title, assignee_id, due_on, status, authorised_by, authorised_at, planned_start, completed_at)
         VALUES ($1, $2, NULL, 0, $3, $4, $5, $6, $7, now(), $8, $9)`,
        [id, projectId, title, ids.mem, over.due, over.status ?? 'not_started', ids.owner, over.start ?? null, over.completedAt ?? null],
      );
      return id;
    };
    const link = (taskId: string, afterId: string) =>
      t.pool.query(`INSERT INTO task_start_links (task_id, after_task_id, project_id, added_by, added_at) VALUES ($1, $2, $3, $4, clock_timestamp())`, [taskId, afterId, projectId, ids.pm]);
    const preview = async (who = 'pm'): Promise<Line[]> => ok(await people[who].request('GET', `/projects/${projectId}/reschedule`)).lines;
    const send = (taskIds: string[], who = 'pm') => people[who].request('POST', `/projects/${projectId}/reschedule`, { taskIds });
    const approveBatch = (batchId: string, who = 'owner') => people[who].request('POST', `/changes/batch/${batchId}/approve`, {});
    const dates = async (id: string) =>
      (await t.pool.query(`SELECT to_char(planned_start, 'YYYY-MM-DD') AS "plannedStart", to_char(due_on, 'YYYY-MM-DD') AS "dueOn", own_dates AS "ownDates" FROM tasks WHERE id = $1`, [id])).rows[0];
    const requests = async () =>
      (
        await t.pool.query(
          `SELECT r.id, r.kind, r.target_id AS "taskId", r.batch_id AS "batchId", r.status, v.terms, v.reason
             FROM change_requests r JOIN change_request_versions v ON v.request_id = r.id AND v.version = r.version
            WHERE r.project_id = $1 ORDER BY r.submitted_at, r.id`,
          [projectId],
        )
      ).rows;

    /** Alpha on time; Beta and Delta start after it and are pushed; Old report is overdue; Echo is on time; Done and Dropped are finished. */
    const seedPlan = async () => {
      const a = await task('Alpha', { start: '2026-11-10', due: '2026-11-13' });
      const b = await task('Beta', { start: '2026-11-12', due: '2026-11-13' });
      const d = await task('Delta', { due: '2026-11-13' });
      const o = await task('Old report', { due: '2026-11-05' });
      const e = await task('Echo', { due: '2026-11-20' });
      const done = await task('Done', { due: '2026-11-02', status: 'completed', completedAt: '2026-11-04T09:00:00+08:00' });
      const x = await task('Dropped', { due: '2026-11-02', status: 'cancelled' });
      await link(b, a);
      await link(d, a);
      return { a, b, d, o, e, done, x };
    };

    test('the preview lists every pushed and overdue task with old and new dates and the reason', async () => {
      const { a, b, d, o } = await seedPlan();
      const lines = await preview();
      const byId = new Map(lines.map((l) => [l.taskId, l]));
      assert.deepEqual([...byId.keys()].sort(), [b, d, o].sort());
      assert.deepEqual(byId.get(b), {
        taskId: b, title: 'Beta', from: { plannedStart: '2026-11-12', dueOn: '2026-11-13' }, to: { plannedStart: '2026-11-16', dueOn: '2026-11-17' },
        cause: { kind: 'pushed', afterTaskId: a, lateDays: 2 }, reason: 'starts after Alpha, forecast 2 working days late',
      });
      assert.deepEqual(byId.get(d), {
        taskId: d, title: 'Delta', from: { plannedStart: null, dueOn: '2026-11-13' }, to: { plannedStart: null, dueOn: '2026-11-16' },
        cause: { kind: 'pushed', afterTaskId: a, lateDays: 1 }, reason: 'starts after Alpha, forecast 1 working day late',
      });
      assert.deepEqual(byId.get(o), {
        taskId: o, title: 'Old report', from: { plannedStart: null, dueOn: '2026-11-05' }, to: { plannedStart: null, dueOn: '2026-11-09' }, cause: { kind: 'overdue' }, reason: 'overdue',
      });
      // The schedule's count agrees with the preview.
      const schedule = ok(await people.pm.request('GET', `/projects/${projectId}/schedule`));
      assert.equal(schedule.rescheduleCount, lines.length);
      assert.equal(schedule.mayReschedule, true);
      // The Deputy, the Owner and the Sponsor see the same preview.
      for (const who of ['deputy', 'owner', 'sponsor']) assert.deepEqual(await preview(who), lines);
    });

    test('the PM sends 3 of 4 lines; one batch of 3 requests is created', async () => {
      const { b, d, o } = await seedPlan();
      const late = await task('Late form', { due: '2026-11-06' });
      const lines = await preview();
      assert.equal(lines.length, 4);
      const strangerId = uuidv7();
      const sent = ok(await send([b, d, o, strangerId]), 201);
      assert.equal(typeof sent.batchId, 'string');
      assert.deepEqual(sent.requests.map((r: { taskId: string }) => r.taskId).sort(), [b, d, o].sort());
      const rows = await requests();
      assert.equal(rows.length, 3);
      for (const r of rows) {
        assert.deepEqual([r.kind, r.batchId, r.status], ['reschedule_task', sent.batchId, 'pending']);
        const line = lines.find((l) => l.taskId === r.taskId) as Line;
        // Stored as data: no other task's title in the terms or the reason.
        assert.deepEqual(r.terms, { from: line.from, to: line.to, cause: line.cause });
        assert.equal(r.reason, RESCHEDULED_NOTE);
      }
      // Nothing is written to the tasks yet.
      assert.deepEqual(await dates(b), { plannedStart: '2026-11-12', dueOn: '2026-11-13', ownDates: false });
      // The Owner and the Sponsor have the batch waiting for them, as one row.
      const needs = ok(await people.owner.request('GET', '/dashboard/me')).needsYou.filter((n: { kind: string; label: string }) => n.kind === 'approval');
      assert.deepEqual(needs.map((n: { label: string }) => n.label), ['Reschedule a task: 3 tasks'], 'one row for the batch');
      // The preview now lists only the line not sent; sending a task again is refused by name, and nothing is sent.
      assert.deepEqual((await preview()).map((l) => l.taskId).sort(), [b, d, o, late].sort(), 'forecasts are unchanged until approval');
      const again = await send([late, b]);
      assert.equal(again.status, 409, JSON.stringify(again.body));
      assert.match(again.body.message, /Beta/);
      assert.match(again.body.message, /already has a change waiting for authorisation/);
      assert.equal(again.body.taskId, b);
      assert.equal((await requests()).length, 3, 'all or none');
      // Nothing left: only unknown ids.
      refused(await send([uuidv7()]), 409, NOTHING_TO_RESCHEDULE);
      refused(await send([]), 409, NOTHING_TO_RESCHEDULE);
      assert.equal((await send('x' as unknown as string[])).status, 400);
    });

    test("the Owner approves the batch in one call; each task's history shows the shared batch", async () => {
      const { a, b, d, o } = await seedPlan();
      const sent = ok(await send([b, d, o]), 201);
      t.clock.advanceSeconds(60);
      const all = ok(await approveBatch(sent.batchId));
      assert.deepEqual(all.results.map((r: { outcome: string }) => r.outcome), ['applied', 'applied', 'applied']);
      assert.equal(all.results.find((r: { taskId: string }) => r.taskId === b).rescheduleReason, 'starts after Alpha, forecast 2 working days late');
      assert.equal(all.results.find((r: { taskId: string }) => r.taskId === o).rescheduleReason, 'overdue');
      assert.deepEqual(await dates(b), { plannedStart: '2026-11-16', dueOn: '2026-11-17', ownDates: false });
      assert.deepEqual(await dates(d), { plannedStart: null, dueOn: '2026-11-16', ownDates: false });
      assert.deepEqual(await dates(o), { plannedStart: null, dueOn: '2026-11-09', ownDates: false });
      const events = (
        await t.pool.query(`SELECT task_id AS "taskId", note, detail FROM task_events WHERE kind = 'amended' AND task_id = ANY($1::uuid[])`, [[b, d, o]])
      ).rows;
      assert.equal(events.length, 3);
      for (const e of events) assert.equal(e.detail.rescheduleBatch, sent.batchId);
      const beta = events.find((e) => e.taskId === b);
      assert.deepEqual(beta.detail, {
        plannedStart: { from: '2026-11-12', to: '2026-11-16' }, dueOn: { from: '2026-11-13', to: '2026-11-17' }, rescheduleBatch: sent.batchId,
        afterTaskId: a, lateDays: 2,
      });
      assert.equal(beta.note, RESCHEDULED_NOTE);
      // The task's history, as people read it, carries the batch and the worded reason.
      const history = ok(await people.mem.request('GET', `/records/tasks/${b}`)).history;
      const entry = history.find((h: { kind: string; detail: { rescheduleBatch?: string } | null }) => h.kind === 'amended' && h.detail?.rescheduleBatch === sent.batchId);
      assert.ok(entry);
      assert.equal(entry.detail.rescheduleReason, 'starts after Alpha, forecast 2 working days late');
      assert.equal(entry.detail.afterTaskId, a);
      // Once applied, nothing is left to reschedule.
      assert.deepEqual(await preview(), []);
      assert.equal(ok(await people.pm.request('GET', `/projects/${projectId}/schedule`)).rescheduleCount, 0);
    });

    test('with required_approvals 2 the batch waits for the second approver', async () => {
      const { b, o } = await seedPlan();
      await t.pool.query(`UPDATE approval_policy SET required = 2`);
      const sent = ok(await send([b, o]), 201);
      t.clock.advanceSeconds(60);
      const first = ok(await approveBatch(sent.batchId, 'owner'));
      assert.deepEqual(first.results.map((r: { outcome: string }) => r.outcome), ['waiting', 'waiting']);
      assert.equal((await dates(b)).dueOn, '2026-11-13');
      t.clock.advanceSeconds(60);
      const second = ok(await approveBatch(sent.batchId, 'sponsor'));
      assert.deepEqual(second.results.map((r: { outcome: string }) => r.outcome), ['applied', 'applied']);
      assert.equal((await dates(b)).dueOn, '2026-11-17');
      assert.equal((await dates(o)).dueOn, '2026-11-09');
    });

    test('a task amended between sending and approval is refused CHANGED_SINCE by name and the other lines apply', async () => {
      const { b, d, o } = await seedPlan();
      const sent = ok(await send([b, d, o]), 201);
      // Its due date changes outside this request (as a data fix or a parent's change would).
      await t.pool.query(`UPDATE tasks SET due_on = '2026-11-12' WHERE id = $1`, [o]);
      t.clock.advanceSeconds(60);
      const all = ok(await approveBatch(sent.batchId));
      const outcome = (id: string) => all.results.find((r: { taskId: string }) => r.taskId === id);
      assert.equal(outcome(b).outcome, 'applied');
      assert.equal(outcome(d).outcome, 'applied');
      assert.deepEqual([outcome(o).outcome, outcome(o).reason, outcome(o).title], ['refused', CHANGED_SINCE, 'Old report']);
      assert.equal((await dates(o)).dueOn, '2026-11-12', 'the changed task keeps its dates');
      assert.equal((await dates(b)).dueOn, '2026-11-17');
      // Its approval was not counted, and it still waits.
      const req = (await requests()).find((r) => r.taskId === o);
      assert.equal(req.status, 'pending');
      assert.equal(Number((await t.pool.query(`SELECT count(*) AS n FROM approvals WHERE request_id = $1`, [req.id])).rows[0].n), 0);
      assert.equal(Number((await t.pool.query(`SELECT count(*) AS n FROM approvals a JOIN change_requests r ON r.id = a.request_id WHERE r.batch_id = $1`, [sent.batchId])).rows[0].n), 2);
    });

    test('the approver rejects one line first; the rest apply', async () => {
      const { b, d, o } = await seedPlan();
      const sent = ok(await send([b, d, o]), 201);
      const line = sent.requests.find((r: { taskId: string }) => r.taskId === d);
      ok(await people.owner.request('POST', `/changes/${line.requestId}/reject`, { reason: 'Delta keeps its date' }));
      t.clock.advanceSeconds(60);
      const all = ok(await approveBatch(sent.batchId));
      assert.deepEqual(all.results.map((r: { taskId: string }) => r.taskId).sort(), [b, o].sort());
      assert.ok(all.results.every((r: { outcome: string }) => r.outcome === 'applied'));
      assert.equal((await dates(d)).dueOn, '2026-11-13');
      assert.equal((await dates(b)).dueOn, '2026-11-17');
      assert.equal((await dates(o)).dueOn, '2026-11-09');
    });

    test('a Member and an assignee who is not PM/Deputy cannot reschedule (403)', async () => {
      const { b } = await seedPlan();
      // mem is the assignee of every task, with the Member role.
      refused(await people.mem.request('GET', `/projects/${projectId}/reschedule`), 403, NOT_A_RESCHEDULER);
      refused(await send([b], 'mem'), 403, NOT_A_RESCHEDULER);
      // Not through the general change route either, even for a PM.
      const line = (await preview()).find((l) => l.taskId === b) as Line;
      const direct = await people.mem.request('POST', `/projects/${projectId}/changes`, { kind: 'reschedule_task', targetKind: 'task', targetId: b, terms: { from: line.from, to: line.to, reason: 'x' } });
      assert.equal(direct.status, 400, JSON.stringify(direct.body));
      refused(
        await people.pm.request('POST', `/projects/${projectId}/changes`, { kind: 'reschedule_task', targetKind: 'task', targetId: b, terms: { from: line.from, to: line.to, reason: 'x' } }),
        400, RESCHEDULE_FROM_SCHEDULE,
      );
      assert.equal((await requests()).length, 0);
      assert.equal(ok(await people.mem.request('GET', `/projects/${projectId}/schedule`)).mayReschedule, false);
    });

    test('Deferred and Closed projects refuse it and deadline review is unchanged', async () => {
      const { b, o } = await seedPlan();
      ok(await people.pm.request('POST', `/projects/${projectId}/transition`, { to: 'deferred', reason: 'Funding paused' }));
      refused(await people.pm.request('GET', `/projects/${projectId}/reschedule`), 409, NOT_ACTIVE);
      refused(await send([b, o]), 409, NOT_ACTIVE);
      assert.equal(ok(await people.pm.request('GET', `/projects/${projectId}/schedule`)).mayReschedule, false);
      // Deadline review works as before: the marked tasks are listed and a batch is sent.
      const review = ok(await people.pm.request('GET', `/projects/${projectId}/deadline-review`));
      assert.ok(review.tasks.some((x: { id: string }) => x.id === b));
      ok(await people.pm.request('POST', `/projects/${projectId}/deadline-review`, { tasks: [{ taskId: b, dueOn: '2026-11-30' }] }), 201);
      assert.equal((await requests()).filter((r) => r.kind === 'reschedule_task').length, 0);

      await t.pool.query(`UPDATE projects SET status = 'closed', closure_outcome = 'abandoned' WHERE id = $1`, [projectId]);
      refused(await people.pm.request('GET', `/projects/${projectId}/reschedule`), 409, NOT_ACTIVE);
      refused(await send([o]), 409, NOT_ACTIVE);
    });

    test('the preview never names a held, uncleaned predecessor', async () => {
      const h = await task('Secret pipe', { start: '2026-11-10', due: '2026-11-24' });
      const a = await task('Alpha', { start: '2026-11-12', due: '2026-11-13' });
      const o = await task('Old report', { due: '2026-11-05' });
      await link(a, h);
      const caseId = uuidv7();
      await t.pool.query(
        `INSERT INTO quarantine_cases (id, project_id, item_kind, item_id, reason, marked_length, state, waiting_for_key, reported_at)
         VALUES ($1, $2, 'task', $3, 'Reported', 8, 'held', true, now())`,
        [caseId, projectId, h],
      );
      await t.pool.query(`UPDATE tasks SET held_case_id = $2 WHERE id = $1`, [h, caseId]);
      const lines = await preview();
      const text = JSON.stringify(lines);
      assert.doesNotMatch(text, new RegExp(h));
      assert.doesNotMatch(text, /Secret/);
      assert.deepEqual(lines.map((l) => l.taskId), [o], 'worked out over the visible tasks: Alpha is not pushed');
      assert.equal(ok(await people.pm.request('GET', `/projects/${projectId}/schedule`)).rescheduleCount, 1);
      // Sending the held task's id sends nothing.
      refused(await send([h]), 409, NOTHING_TO_RESCHEDULE);
      const sent = ok(await send([o, a, h]), 201);
      assert.deepEqual(sent.requests.map((r: { taskId: string }) => r.taskId), [o]);
      assert.doesNotMatch(JSON.stringify((await requests()).map((r) => r.terms)), /Secret/);
    });

    test('a predecessor held after sending is no longer named by the request, the batch results or the history', async () => {
      const { a, b } = await seedPlan();
      const sent = ok(await send([b]), 201);
      const pendingView = async () => {
        const list = ok(await people.owner.request('GET', `/projects/${projectId}/changes?status=pending`));
        return (Array.isArray(list) ? list : list.requests).find((r: { target: { id: string } }) => r.target.id === b);
      };
      assert.equal((await pendingView()).rescheduleReason, 'starts after Alpha, forecast 2 working days late');
      assert.equal((await pendingView()).terms.cause.afterTaskId, a);
      // Alpha is held and not yet cleaned.
      const caseId = uuidv7();
      await t.pool.query(
        `INSERT INTO quarantine_cases (id, project_id, item_kind, item_id, reason, marked_length, state, waiting_for_key, reported_at)
         VALUES ($1, $2, 'task', $3, 'Reported', 8, 'held', true, now())`,
        [caseId, projectId, a],
      );
      await t.pool.query(`UPDATE tasks SET held_case_id = $2 WHERE id = $1`, [a, caseId]);
      const unseen = 'starts after a task you cannot see, forecast 2 working days late';
      const view = await pendingView();
      assert.equal(view.rescheduleReason, unseen);
      assert.doesNotMatch(JSON.stringify(view), /Alpha/);
      assert.doesNotMatch(JSON.stringify(view), new RegExp(a));
      // Nothing stored with the request holds Alpha's title.
      assert.doesNotMatch(JSON.stringify(await requests()), /Alpha/);
      t.clock.advanceSeconds(60);
      const all = ok(await approveBatch(sent.batchId));
      assert.deepEqual([all.results[0].outcome, all.results[0].rescheduleReason], ['applied', unseen]);
      assert.doesNotMatch(JSON.stringify(all), /Alpha/);
      assert.doesNotMatch(JSON.stringify(all), new RegExp(a));
      const page = ok(await people.mem.request('GET', `/records/tasks/${b}`));
      const entry = page.history.find((h: { kind: string; detail: { rescheduleBatch?: string } | null }) => h.detail?.rescheduleBatch === sent.batchId);
      assert.deepEqual([entry.note, entry.detail.rescheduleReason, entry.detail.afterTaskId], [RESCHEDULED_NOTE, unseen, null]);
      assert.doesNotMatch(JSON.stringify(page), /Alpha/);
      assert.doesNotMatch(JSON.stringify(page), new RegExp(a));
      assert.doesNotMatch(JSON.stringify((await t.pool.query(`SELECT note, detail FROM task_events WHERE task_id = $1`, [b])).rows), /Alpha/);
      // Once the case is cleaned, the predecessor is named again under its label.
      await t.pool.query(`UPDATE quarantine_cases SET state = 'cleaned', cleaned_at = now(), waiting_for_key = false WHERE id = $1`, [caseId]);
      const again = ok(await people.mem.request('GET', `/records/tasks/${b}`)).history.find((h: { detail: { rescheduleBatch?: string } | null }) => h.detail?.rescheduleBatch === sent.batchId);
      assert.equal(again.detail.afterTaskId, a);
      assert.doesNotMatch(again.detail.rescheduleReason, /Alpha|cannot see/);
    });

    test("a reschedule cannot be revised, and a cause naming another project's task is never named", async () => {
      const { b } = await seedPlan();
      const sent = ok(await send([b]), 201);
      const requestId = sent.requests[0].requestId as string;
      // A task of another project, which the Owner and the PM may both read.
      const otherId = await seedProject(t.pool, { status: 'active', name: 'Other works', members: [{ userId: ids.pm, role: 'pm' }, { userId: ids.owner, role: 'owner' }] });
      const foreign = uuidv7();
      await t.pool.query(
        `INSERT INTO tasks (id, project_id, parent_id, depth, title, assignee_id, due_on, status, authorised_by, authorised_at)
         VALUES ($1, $2, NULL, 0, 'Foreign tender figures', $3, '2026-11-20', 'not_started', $3, now())`,
        [foreign, otherId, ids.owner],
      );
      const typed = { kind: 'pushed', afterTaskId: foreign, lateDays: 9 };
      const before = (await requests())[0].terms;
      const revised = await people.pm.request('POST', `/changes/${requestId}/revise`, {
        terms: { from: before.from, to: { plannedStart: null, dueOn: '2026-12-31' }, cause: typed }, reason: 'Typed dates',
      });
      refused(revised, 409, RESCHEDULE_NO_REVISE);
      assert.equal((await t.pool.query(`SELECT version FROM change_requests WHERE id = $1`, [requestId])).rows[0].version, 1);
      const listed = async (who: string) => {
        const list = ok(await people[who].request('GET', `/projects/${projectId}/changes?status=pending`));
        return (Array.isArray(list) ? list : list.requests).find((r: { id: string }) => r.id === requestId);
      };
      assert.equal((await listed('pm')).mayRevise, false, 'Revise is not offered');
      // A cause stored with another project's task (as a revision could store one before this fix) is never named.
      await t.pool.query(
        `INSERT INTO change_request_versions (request_id, version, terms, reason, author_id, at)
         SELECT request_id, 2, jsonb_set(terms, '{cause}', $2::jsonb), reason, author_id, now() FROM change_request_versions WHERE request_id = $1 AND version = 1`,
        [requestId, JSON.stringify(typed)],
      );
      await t.pool.query(`UPDATE change_requests SET version = 2 WHERE id = $1`, [requestId]);
      const unseen = 'starts after a task you cannot see, forecast 9 working days late';
      for (const who of ['pm', 'owner']) {
        const view = await listed(who);
        assert.deepEqual([view.rescheduleReason, view.terms.cause.afterTaskId], [unseen, null], who);
        assert.doesNotMatch(JSON.stringify(view), /Foreign/);
        assert.doesNotMatch(JSON.stringify(view), new RegExp(foreign));
      }
      // Approval checks the cause again: refused, and the batch results do not name it either.
      t.clock.advanceSeconds(60);
      const all = ok(await approveBatch(sent.batchId));
      assert.deepEqual([all.results[0].outcome, all.results[0].rescheduleReason], ['refused', unseen]);
      assert.doesNotMatch(JSON.stringify(all), /Foreign/);
      assert.doesNotMatch(JSON.stringify(all), new RegExp(foreign));
      assert.equal((await t.pool.query(`SELECT status FROM change_requests WHERE id = $1`, [requestId])).rows[0].status, 'pending');
      // A history entry holding that id is not named on the task page.
      await t.pool.query(
        `INSERT INTO task_events (id, task_id, kind, from_status, to_status, note, actor_id, at, detail) VALUES ($1, $2, 'amended', 'not_started', 'not_started', $3, $4, now(), $5)`,
        [uuidv7(), b, RESCHEDULED_NOTE, ids.owner, JSON.stringify({ dueOn: { from: '2026-11-13', to: '2026-11-17' }, rescheduleBatch: sent.batchId, afterTaskId: foreign, lateDays: 9 })],
      );
      for (const who of ['mem', 'owner']) {
        const page = ok(await people[who].request('GET', `/records/tasks/${b}`));
        const entry = page.history.find((h: { detail: { rescheduleBatch?: string } | null }) => h.detail?.rescheduleBatch === sent.batchId);
        assert.deepEqual([entry.detail.rescheduleReason, entry.detail.afterTaskId], [unseen, null], who);
        assert.doesNotMatch(JSON.stringify(page), /Foreign/);
        assert.doesNotMatch(JSON.stringify(page), new RegExp(foreign));
      }
      // The general route refuses a typed reschedule as before.
      refused(
        await people.pm.request('POST', `/projects/${projectId}/changes`, { kind: 'reschedule_task', targetKind: 'task', targetId: b, terms: { cause: typed } }),
        400, RESCHEDULE_FROM_SCHEDULE,
      );
    });

    test('a visible predecessor with a credential-looking title does not stop the send', async () => {
      const title = `the key is sk-${'a1B2c3D4e5'.repeat(3)}`;
      const k = await task(title, { start: '2026-11-10', due: '2026-11-13' });
      const b = await task('Beta', { start: '2026-11-12', due: '2026-11-13' });
      await link(b, k);
      const [line] = await preview();
      assert.equal(line.reason, `starts after ${title}, forecast 2 working days late`);
      const sent = ok(await send([b]), 201);
      assert.equal(sent.requests.length, 1);
      assert.doesNotMatch(JSON.stringify(await requests()), /sk-a1B2/);
    });
  });

  test('on a Saturday an overdue task is offered the next working day as its new due date, never the weekend', async () => {
    // Saturday 21 November 2026, 10:00 UTC+8.
    t = await startTestApp(Date.UTC(2026, 10, 21, 2, 0, 0));
    await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    const pmId = await seedUser(t.pool, 'pm@example.org');
    const ownerId = await seedUser(t.pool, 'owner@example.org');
    const projectId = await seedProject(t.pool, { status: 'active', members: [{ userId: pmId, role: 'pm' }, { userId: ownerId, role: 'owner' }] });
    const id = uuidv7();
    await t.pool.query(
      `INSERT INTO tasks (id, project_id, parent_id, depth, title, assignee_id, due_on, status, authorised_by, authorised_at)
       VALUES ($1, $2, NULL, 0, 'Old report', $3, '2026-11-19', 'not_started', $3, now())`,
      [id, projectId, ownerId],
    );
    const pm = await t.signIn('pm@example.org');
    const lines = ok(await pm.request('GET', `/projects/${projectId}/reschedule`)).lines as Line[];
    assert.deepEqual(lines.map((l) => [l.taskId, l.to.dueOn, l.reason]), [[id, '2026-11-23', 'overdue']]);
    const row = ok(await pm.request('GET', `/projects/${projectId}/schedule`)).rows.find((r: { id: string }) => r.id === id);
    assert.deepEqual([row.forecastFinish, row.lateDays], ['2026-11-23', 2]);
  });

  test("rescheduling a shared copy sets own dates under the sub-project's approvals", async () => {
    t = await startTestApp();
    const f = await seedSiblings(t);
    // The parent needs two approvals; the sub-project keeps its own setting of one.
    await t.pool.query(`UPDATE approval_policy SET required = 1, projects_may_override = true`);
    await t.pool.query(`UPDATE projects SET required_approvals = 2 WHERE id = $1`, [f.parent.id]);
    const item = uuidv7();
    await t.pool.query(
      `INSERT INTO shared_items (id, parent_id, title, due_on, planned_start, authorised_by, authorised_at) VALUES ($1, $2, 'Submit the self-assessment report', '2026-11-05', '2026-11-02', $3, now())`,
      [item, f.parent.id, f.ids.own],
    );
    const copy = uuidv7();
    await t.pool.query(
      `INSERT INTO tasks (id, project_id, parent_id, depth, title, assignee_id, due_on, planned_start, status, authorised_by, authorised_at, shared_item_id)
       VALUES ($1, $2, NULL, 0, 'Submit the self-assessment report', $3, '2026-11-05', '2026-11-02', 'in_progress', $4, now(), $5)`,
      [copy, f.a.id, f.a.memberId, f.ids.own, item],
    );
    const lines = ok(await f.pm.request('GET', `/projects/${f.a.id}/reschedule`)).lines as Line[];
    assert.deepEqual(lines, [
      {
        taskId: copy, title: 'Submit the self-assessment report', from: { plannedStart: '2026-11-02', dueOn: '2026-11-05' },
        to: { plannedStart: '2026-11-02', dueOn: '2026-11-09' }, cause: { kind: 'overdue' }, reason: 'overdue',
      },
    ]);
    const sent = ok(await f.pm.request('POST', `/projects/${f.a.id}/reschedule`, { taskIds: [copy] }), 201);
    const required = (await t.pool.query(`SELECT required_approvals AS n FROM change_requests WHERE batch_id = $1`, [sent.batchId])).rows;
    assert.deepEqual(required.map((r) => r.n), [1], "counted under the sub-project's approvals");
    t.clock.advanceSeconds(60);
    const all = ok(await f.own.request('POST', `/changes/batch/${sent.batchId}/approve`, {}));
    assert.equal(all.results[0].outcome, 'applied');
    const row = (await t.pool.query(`SELECT to_char(planned_start, 'YYYY-MM-DD') AS s, to_char(due_on, 'YYYY-MM-DD') AS d, own_dates FROM tasks WHERE id = $1`, [copy])).rows[0];
    assert.deepEqual(row, { s: '2026-11-02', d: '2026-11-09', own_dates: true });
    const event = (await t.pool.query(`SELECT detail FROM task_events WHERE task_id = $1 AND kind = 'amended'`, [copy])).rows[0];
    assert.deepEqual(event.detail, {
      dueOn: { from: '2026-11-05', to: '2026-11-09' }, rescheduleBatch: sent.batchId,
      ownDates: { from: false, to: true }, parentDueOn: '2026-11-05', parentPlannedStart: '2026-11-02',
    });
    // The parent's shared item is unchanged.
    assert.equal((await t.pool.query(`SELECT to_char(due_on, 'YYYY-MM-DD') AS d FROM shared_items WHERE id = $1`, [item])).rows[0].d, '2026-11-05');
  });
});
