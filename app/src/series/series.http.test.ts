import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from '../common/uuid7';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedProject, seedUser } from '../testing/projects';
import { ProjectAccess } from '../projects/access.service';
import { RecordsService } from '../records/records.service';
import type { AuthUser } from '../auth/tokens';
import { loadSeries } from './series-handlers';
import { SeriesService } from './series.service';

describe('Repeating tasks: authorising a recurring proposal once (D163)', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let pm: Client;
  let owner: Client;
  let sponsor: Client;
  const ids: Record<string, string> = {};
  let projectId: string;

  beforeEach(async () => {
    t = await startTestApp();
    for (const p of ['pm', 'owner', 'sponsor', 'ann']) ids[p] = await seedUser(t.pool, `${p}@example.org`);
    projectId = await seedProject(t.pool, {
      status: 'active',
      members: [
        { userId: ids.pm, role: 'pm' },
        { userId: ids.owner, role: 'owner' },
        { userId: ids.sponsor, role: 'sponsor' },
        { userId: ids.ann, role: 'member' },
      ],
    });
    pm = await t.signIn('pm@example.org');
    owner = await t.signIn('owner@example.org');
    sponsor = await t.signIn('sponsor@example.org');
  });
  afterEach(async () => {
    await t?.close();
  });

  const weekly = { rule: { every: 'week', weekdays: [1] }, end: { count: 3 }, leadDays: 5 };
  const propose = (over: object = {}) => pm.request('POST', `/projects/${projectId}/proposals`, { kind: 'action', text: 'Weekly report', recurrence: weekly, ...over });
  const authorise = (c: Client, id: string, over: object = {}) => c.request('POST', `/proposals/${id}/authorise`, { assigneeId: ids.ann, dueOn: '2026-11-16', ...over });
  const copies = async () => (await t.pool.query(`SELECT id, to_char(due_on, 'YYYY-MM-DD') AS due, series_id, assignee_id, authorised_by FROM tasks WHERE project_id = $1 ORDER BY due_on`, [projectId])).rows;

  test('authorising makes a series and the copy due within the lead time', async () => {
    const p = await propose({ effortHours: 2, description: 'Send it' });
    assert.equal(p.status, 201, JSON.stringify(p.body));
    const listed = (await pm.request('GET', `/projects/${projectId}/proposals`)).body.proposals[0];
    assert.deepEqual(listed.recurrence, weekly);
    const a = await authorise(owner, p.body.proposal.id);
    assert.equal(a.status, 201, JSON.stringify(a.body));
    assert.equal(a.body.record.kind, 'series');
    const rows = await copies();
    assert.equal(rows.length, 1, 'only 16 Nov is within 5 working days of 9 Nov');
    assert.equal(a.body.record.firstTaskId, rows[0].id);
    assert.equal(rows[0].due, '2026-11-16');
    assert.equal(rows[0].series_id, a.body.record.id);
    assert.equal(rows[0].assignee_id, ids.ann);
    assert.equal(rows[0].authorised_by, ids.owner);

    const series = (await t.pool.query(`SELECT *, to_char(last_due, 'YYYY-MM-DD') AS last FROM task_series WHERE id = $1`, [a.body.record.id])).rows[0];
    assert.deepEqual([series.title, series.description, Number(series.effort_hours), series.max_count, series.until_on, series.lead_days, series.status], ['Weekly report', 'Send it', 2, 3, null, 5, 'active']);
    assert.equal(series.last, '2026-11-16');
    assert.equal(series.authorised_by, ids.owner);
    assert.ok(series.authorised_change_id);
    assert.equal(series.origin_proposal_id, p.body.proposal.id);

    const task = (await pm.request('GET', `/records/tasks/${rows[0].id}`)).body.task;
    assert.equal(task.series.id, a.body.record.id);
    assert.deepEqual(task.series.rule, weekly.rule);
    assert.equal(task.series.maxCount, 3);
    assert.equal(task.effortHours, 2);
    const note = (await t.pool.query(`SELECT note FROM task_events WHERE task_id = $1`, [rows[0].id])).rows[0].note;
    assert.match(note, /^Created from the repeating task 'Weekly report', approved by .+ on 9 Nov 2026$/);

    const list = (await pm.request('GET', `/projects/${projectId}/series`)).body.series;
    assert.equal(list.length, 1);
    assert.deepEqual([list[0].copies, list[0].end, list[0].assignee.id], [1, { count: 3 }, ids.ann]);
    const one = (await pm.request('GET', `/series/${a.body.record.id}`)).body;
    assert.equal(one.events[0].kind, 'created');
  });

  test('a repeat click answers with the series, and no second series or copy is made', async () => {
    const p = await propose();
    const first = await authorise(owner, p.body.proposal.id);
    const again = await authorise(owner, p.body.proposal.id);
    assert.equal(again.status, 200, JSON.stringify(again.body));
    assert.deepEqual(again.body.record, { kind: 'series', id: first.body.record.id });
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM task_series`)).rows[0].n, 1);
    assert.equal((await copies()).length, 1);
  });

  test('a first due date beyond the lead time makes the series and no task yet', async () => {
    const p = await propose();
    const a = await authorise(owner, p.body.proposal.id, { dueOn: '2026-12-14' });
    assert.equal(a.status, 201, JSON.stringify(a.body));
    assert.deepEqual(a.body.record, { kind: 'series', id: a.body.record.id });
    assert.equal((await copies()).length, 0);
    assert.equal((await t.pool.query(`SELECT last_due FROM task_series`)).rows[0].last_due, null);
  });

  test('a series whose only copy is made is finished', async () => {
    const p = await propose({ recurrence: { rule: { every: 'week', weekdays: [1] }, end: { count: 1 } } });
    const a = await authorise(owner, p.body.proposal.id);
    assert.equal(a.status, 201, JSON.stringify(a.body));
    assert.equal((await t.pool.query(`SELECT status FROM task_series`)).rows[0].status, 'finished');
  });

  test('a first due date in the past, or after the end, is refused', async () => {
    const p = await propose();
    const past = await authorise(owner, p.body.proposal.id, { dueOn: '2026-11-02' });
    assert.deepEqual([past.status, past.body.message], [400, 'Choose a first due date that is not in the past.']);
    const q = await propose({ recurrence: { rule: { every: 'week', weekdays: [1] }, end: { until: '2026-11-10' } } });
    const late = await authorise(owner, q.body.proposal.id);
    assert.deepEqual([late.status, late.body.message], [400, 'Choose an end date on or after the first due date.']);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM task_series`)).rows[0].n, 0);
  });

  test('authorising on a non-working day: a first due date moved back into the past is refused, not dropped', async () => {
    const p = await propose();
    t.clock.advanceSeconds(5 * 86_400); // Saturday 14 Nov.
    owner = await t.signIn('owner@example.org');
    for (const dueOn of ['2026-11-14', '2026-11-15']) {
      const r = await authorise(owner, p.body.proposal.id, { dueOn });
      assert.deepEqual([r.status, r.body.message], [400, 'Choose a first due date that is not in the past.'], `${dueOn} moves to Friday 13 Nov`);
    }
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM task_series`)).rows[0].n, 0);
    const ok = await authorise(owner, p.body.proposal.id, { dueOn: '2026-11-16' });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.equal((await copies()).length, 1);
  });

  test('an until date that would make more than 104 copies is refused when authorising', async () => {
    const p = await propose({ recurrence: { rule: { every: 'working_days', n: 1 }, end: { until: '2027-12-31' } } });
    assert.equal(p.status, 201, JSON.stringify(p.body));
    const a = await authorise(owner, p.body.proposal.id);
    assert.deepEqual([a.status, a.body.message], [400, 'A repeating task can make at most 104 copies. Choose an earlier end date.']);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM task_series`)).rows[0].n, 0);
  });

  test('a recurrence the form cannot read is refused with its own words', async () => {
    const r = await propose({ recurrence: { rule: { every: 'month', day: 31 }, end: { count: 2 } } });
    assert.deepEqual([r.status, r.body.message], [400, 'Choose a day of the month from 1 to 28, or the last working day.']);
    const d = await propose({ kind: 'decision' });
    assert.equal(d.status, 400, 'a decision is not an action; recurrence on it is refused');
  });

  test("a repeating task can't be a milestone, have subtasks or start after other tasks", async () => {
    const m = await propose({ isMilestone: true });
    assert.deepEqual([m.status, m.body.message], [400, "A repeating task can't be a milestone."]);
    const s = await propose({ subtasks: [{ title: 'Part' }] });
    assert.deepEqual([s.status, s.body.message], [400, "A repeating task can't have subtasks."]);
    const after = await propose({ startsAfter: [uuidv7()] });
    assert.deepEqual([after.status, after.body.message], [400, "A repeating task can't start after other tasks."]);
    // The authoriser's own terms are held to the same rules.
    const p = await propose();
    const am = await authorise(owner, p.body.proposal.id, { isMilestone: true });
    assert.deepEqual([am.status, am.body.message], [400, "A repeating task can't be a milestone."]);
    const as = await authorise(owner, p.body.proposal.id, { subtasks: [{ title: 'Part', assigneeId: ids.ann, dueOn: '2026-11-18' }] });
    assert.deepEqual([as.status, as.body.message], [400, "A repeating task can't have subtasks."]);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM task_series`)).rows[0].n, 0);
  });

  test("a parent project's proposal cannot repeat", async () => {
    await t.pool.query(`UPDATE projects SET is_parent = true WHERE id = $1`, [projectId]);
    const r = await propose();
    assert.deepEqual([r.status, r.body.message], [409, 'A parent project has no tasks of its own. Propose the work as a shared item: each sub-project receives a copy.']);
  });

  test('a project that became a parent after the proposal refuses to authorise it, and drops nothing', async () => {
    const p = await propose();
    await t.pool.query(`UPDATE projects SET is_parent = true WHERE id = $1`, [projectId]);
    const a = await authorise(owner, p.body.proposal.id, { assigneeId: undefined });
    assert.equal(a.status, 409, JSON.stringify(a.body));
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM shared_items`)).rows[0].n, 0);
    assert.equal((await t.pool.query(`SELECT review_status FROM human_proposals WHERE id = $1`, [p.body.proposal.id])).rows[0].review_status, 'pending');
  });

  /** Runs the copy-making the daily job will run, for one series, as the application does. */
  const makeCopies = async (seriesId: string): Promise<string[]> => {
    const records = t.app.get(RecordsService);
    const user = { id: ids.pm } as AuthUser;
    const ctx = await t.app.get(ProjectAccess).authorize(user, 'project.view', projectId);
    return records.tx(async (c) => t.app.get(SeriesService).makeCopies(c, (await loadSeries(c, seriesId))!, ctx, t.clock.now()));
  };

  test('an assignee invited by email: every copy made while the invitation is pending carries it', async () => {
    await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    await (await t.signIn('admin@example.org')).request('POST', '/domains', { domain: 'example.org' });
    const p = await propose();
    const a = await owner.request('POST', `/proposals/${p.body.proposal.id}/authorise`, { inviteEmail: 'newbie@example.org', dueOn: '2026-12-14' });
    assert.equal(a.status, 201, JSON.stringify(a.body));
    assert.equal((await copies()).length, 0);
    const series = (await t.pool.query(`SELECT invitation_id FROM task_series WHERE id = $1`, [a.body.record.id])).rows[0];
    assert.ok(series.invitation_id, 'the series keeps the invitation');
    t.clock.advanceSeconds(28 * 86400);
    assert.equal((await makeCopies(a.body.record.id)).length, 1);
    assert.equal((await t.pool.query(`SELECT invitation_id FROM tasks WHERE series_id = $1`, [a.body.record.id])).rows[0].invitation_id, series.invitation_id);
    // Once the invitation is answered the later copies carry none.
    await t.pool.query(`UPDATE invitations SET status = 'accepted', responded_at = now() WHERE id = $1`, [series.invitation_id]);
    t.clock.advanceSeconds(7 * 86400);
    assert.equal((await makeCopies(a.body.record.id)).length, 1);
    const rows = (await t.pool.query(`SELECT invitation_id FROM tasks WHERE series_id = $1 ORDER BY due_on`, [a.body.record.id])).rows;
    assert.deepEqual(rows.map((r) => r.invitation_id === series.invitation_id), [true, false]);
  });

  test('a stored until-series over 104 dates is never refused by the copy-making', async () => {
    const id = uuidv7();
    await t.pool.query(
      `INSERT INTO task_series (id, project_id, title, assignee_id, rule, first_due, until_on, lead_days, authorised_by, authorised_at)
       VALUES ($1, $2, 'Daily', $3, '{"every":"working_days","n":1}', '2026-11-09', '2027-12-31', 2, $4, now())`,
      [id, projectId, ids.ann, ids.owner],
    );
    assert.deepEqual((await makeCopies(id)).length, 3, '9, 10 and 11 Nov are within 2 working days');
    assert.equal((await t.pool.query(`SELECT status FROM task_series WHERE id = $1`, [id])).rows[0].status, 'active');
  });

  test('a copy rescheduled onto a later date does not stop that date being made', async () => {
    const a = await authorise(owner, (await propose()).body.proposal.id);
    await t.pool.query(`UPDATE tasks SET due_on = '2026-11-23' WHERE series_id = $1`, [a.body.record.id]);
    await t.pool.query(`UPDATE task_series SET lead_days = 10 WHERE id = $1`, [a.body.record.id]);
    assert.equal((await makeCopies(a.body.record.id)).length, 1);
    assert.deepEqual((await t.pool.query(`SELECT to_char(due_on, 'YYYY-MM-DD') AS d, to_char(series_on, 'YYYY-MM-DD') AS s FROM tasks WHERE series_id = $1 ORDER BY series_on`, [a.body.record.id])).rows, [
      { d: '2026-11-23', s: '2026-11-16' },
      { d: '2026-11-23', s: '2026-11-23' },
    ]);
  });

  test('under a two-approval policy the copy is made by the second approval and its history names both approvers', async () => {
    await t.pool.query(`UPDATE approval_policy SET required = 2`);
    const p = await propose();
    const first = await authorise(owner, p.body.proposal.id);
    assert.equal(first.status, 202, JSON.stringify(first.body));
    assert.equal((await copies()).length, 0);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM task_series`)).rows[0].n, 0);
    const done = await sponsor.request('POST', `/changes/${first.body.request.id}/approve`, { version: 1 });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    const rows = await copies();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].authorised_by, ids.sponsor, 'the approver who completed the count');
    const series = (await t.pool.query(`SELECT authorised_by, authorised_change_id FROM task_series`)).rows[0];
    assert.deepEqual([series.authorised_by, series.authorised_change_id], [ids.sponsor, first.body.request.id]);
    const names = (await t.pool.query(`SELECT display_name FROM users WHERE id = ANY($1) ORDER BY display_name`, [[ids.owner, ids.sponsor]])).rows.map((r) => r.display_name as string);
    const note = (await t.pool.query(`SELECT note FROM task_events WHERE task_id = $1`, [rows[0].id])).rows[0].note as string;
    assert.ok(names.every((n) => note.includes(n)), `${note} names ${names.join(' and ')}`);
    assert.match(note, / and /);
  });

  test('a reader outside the project finds no series', async () => {
    const a = await authorise(owner, (await propose()).body.proposal.id);
    await seedUser(t.pool, 'stranger@example.org');
    const stranger = await t.signIn('stranger@example.org');
    assert.equal((await stranger.request('GET', `/series/${a.body.record.id}`)).status, 404);
    assert.equal((await stranger.request('GET', `/series/${uuidv7()}`)).status, 404);
  });

  test('a repeating task cannot have a planned start, proposed or authorised', async () => {
    const r = await propose({ plannedStart: '2026-11-12' });
    assert.deepEqual([r.status, r.body.message], [400, "A repeating task can't have a planned start."]);
    const p = await propose();
    const a = await authorise(owner, p.body.proposal.id, { plannedStart: '2026-11-12' });
    assert.deepEqual([a.status, a.body.message], [400, "A repeating task can't have a planned start."]);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM task_series`)).rows[0].n, 0);
  });
});
