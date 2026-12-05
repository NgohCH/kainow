import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from '../common/uuid7';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedProject, seedUser } from '../testing/projects';
import { SeriesService } from './series.service';

// The test clock starts on Monday 9 Nov 2026, 10:00 UTC+8.
describe('Repeating tasks: changing and stopping a series (D163)', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let owner: Client;
  let pm: Client;
  let ann: Client;
  const ids: Record<string, string> = {};
  let projectId: string;
  let seriesId: string;

  beforeEach(async () => {
    t = await startTestApp();
    const adminId = await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    await t.pool.query(`INSERT INTO eligible_domains (id, domain, added_by, added_at) VALUES ($1, 'example.org', $2, now())`, [uuidv7(), adminId]);
    for (const p of ['pm', 'owner', 'ann', 'bob']) ids[p] = await seedUser(t.pool, `${p}@example.org`);
    projectId = await seedProject(t.pool, {
      status: 'active',
      members: [
        { userId: ids.pm, role: 'pm' },
        { userId: ids.owner, role: 'owner' },
        { userId: ids.ann, role: 'member' },
        { userId: ids.bob, role: 'member' },
      ],
    });
    owner = await t.signIn('owner@example.org');
    pm = await t.signIn('pm@example.org');
    ann = await t.signIn('ann@example.org');
    const p = await pm.request('POST', `/projects/${projectId}/proposals`, {
      kind: 'action', text: 'Weekly report', effortHours: 2, recurrence: { rule: { every: 'week', weekdays: [1] }, end: { count: 6 }, leadDays: 5 },
    });
    assert.equal(p.status, 201, JSON.stringify(p.body));
    const a = await owner.request('POST', `/proposals/${p.body.proposal.id}/authorise`, { assigneeId: ids.ann, dueOn: '2026-11-16' });
    assert.equal(a.status, 201, JSON.stringify(a.body));
    seriesId = a.body.record.id;
    // Later events of the series come after its creation in its history.
    t.clock.advanceSeconds(60);
  });
  afterEach(async () => {
    await t?.close();
  });

  const change = (c: Client, kind: 'amend_series' | 'stop_series', terms: Record<string, unknown>, approve = true) =>
    c.request('POST', `/projects/${projectId}/changes`, { kind, targetKind: 'task_series', targetId: seriesId, terms, reason: terms.reason, approve });
  const run = () => t.app.get(SeriesService).runDaily(t.clock.now());
  const copies = async () =>
    (await t.pool.query(`SELECT to_char(series_on, 'YYYY-MM-DD') AS d, assignee_id, title, effort_hours::float8 AS hours FROM tasks WHERE series_id = $1 ORDER BY series_on`, [seriesId])).rows;
  const row = async () => (await t.pool.query(`SELECT *, to_char(until_on, 'YYYY-MM-DD') AS until FROM task_series WHERE id = $1`, [seriesId])).rows[0];
  const notes = async () => (await t.pool.query(`SELECT note FROM series_events WHERE series_id = $1 ORDER BY at, id`, [seriesId])).rows.map((r) => r.note as string);

  test('amend_series changes the assignee, estimate and title for the copies not yet made; existing copies are untouched', async () => {
    assert.deepEqual((await copies()).map((c) => [c.d, c.assignee_id]), [['2026-11-16', ids.ann]]);
    const r = await change(owner, 'amend_series', { assigneeId: ids.bob, effortHours: 3, title: 'Weekly status report', reason: 'Bob covers it now' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.request.status, 'authorised');
    const s = await row();
    assert.deepEqual([s.assignee_id, Number(s.effort_hours), s.title, s.status], [ids.bob, 3, 'Weekly status report', 'active']);
    assert.equal((await notes()).slice(-1)[0], 'Changed the assignee, estimate and title: Bob covers it now');
    t.clock.advanceSeconds(7 * 86_400);
    await run();
    assert.deepEqual((await copies()).map((c) => [c.d, c.assignee_id, c.title, c.hours]), [
      ['2026-11-16', ids.ann, 'Weekly report', 2],
      ['2026-11-23', ids.bob, 'Weekly status report', 3],
    ]);
  });

  test('a copy of a repeating task cannot be made a milestone, given a subtask or given tasks to start after (spec §8); other changes go through', async () => {
    const copy = (await t.pool.query(`SELECT id FROM tasks WHERE series_id = $1`, [seriesId])).rows[0].id as string;
    const other = uuidv7();
    await t.pool.query(
      `INSERT INTO tasks (id, project_id, parent_id, depth, title, assignee_id, due_on, status, authorised_by, authorised_at) VALUES ($1, $2, NULL, 0, 'Other task', $3, '2026-11-20', 'not_started', $4, now())`,
      [other, projectId, ids.ann, ids.owner],
    );
    const amend = (terms: Record<string, unknown>) =>
      owner.request('POST', `/projects/${projectId}/changes`, { kind: 'amend_task', targetKind: 'task', targetId: copy, terms: { ...terms, reason: 'Try it' }, reason: 'Try it', approve: true });
    for (const [terms, message] of [
      [{ milestone: true }, "A repeating task can't be a milestone."],
      [{ addSubtask: { title: 'Part', assigneeId: ids.bob, dueOn: '2026-11-13' } }, "A repeating task can't have subtasks."],
      [{ startsAfter: [other] }, "A repeating task can't start after other tasks."],
    ] as const) {
      const r = await amend(terms);
      assert.deepEqual([r.status, r.body.message], [409, message], JSON.stringify(terms));
    }
    const fine = await amend({ dueOn: '2026-11-17' });
    assert.equal(fine.status, 201, JSON.stringify(fine.body));
    const after = (await t.pool.query(`SELECT is_milestone, to_char(due_on, 'YYYY-MM-DD') AS due FROM tasks WHERE id = $1`, [copy])).rows[0];
    assert.deepEqual([after.is_milestone, after.due], [false, '2026-11-17']);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM tasks WHERE parent_id = $1`, [copy])).rows[0].n, 0);
  });

  test('amend_series changes the rule, end and lead time; the until end is held to 104 copies', async () => {
    const tooMany = await change(owner, 'amend_series', { recurrence: { rule: { every: 'working_days', n: 1 }, end: { until: '2027-12-31' } }, reason: 'Daily now' });
    assert.deepEqual([tooMany.status, tooMany.body.message], [400, 'A repeating task can make at most 104 copies. Choose an earlier end date.']);
    const r = await change(owner, 'amend_series', { recurrence: { rule: { every: 'week', weekdays: [1, 3] }, end: { until: '2026-12-31' }, leadDays: 2 }, reason: 'Twice a week' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const s = await row();
    assert.deepEqual([s.rule, s.until, s.max_count, s.lead_days], [{ every: 'week', weekdays: [1, 3] }, '2026-12-31', null, 2]);
    assert.equal((await notes()).slice(-1)[0], 'Changed the rule, end and lead time: Twice a week');
    // Wednesday 18 Nov is due 2 working days after Monday 16.
    t.clock.advanceSeconds(7 * 86_400);
    await run();
    assert.deepEqual((await copies()).map((c) => c.d), ['2026-11-16', '2026-11-18']);
    owner = await t.signIn('owner@example.org');
    // Leaving the lead time out keeps the series' own.
    const keep = await change(owner, 'amend_series', { recurrence: { rule: { every: 'week', weekdays: [1, 3] }, end: { count: 8 } }, reason: 'Eight times' });
    assert.equal(keep.status, 201, JSON.stringify(keep.body));
    assert.deepEqual([(await row()).lead_days, (await row()).max_count], [2, 8]);
  });

  test('a change that changes nothing, or has no reason, is refused', async () => {
    const same = await change(owner, 'amend_series', { assigneeId: ids.ann, effortHours: 2, title: 'Weekly report', reason: 'Same' });
    assert.deepEqual([same.status, same.body.message], [409, 'Change at least one of the assignee, the estimate, the rule, the end, the lead time, the title or the description.']);
    const none = await change(owner, 'amend_series', { reason: 'Nothing' });
    assert.equal(none.status, 409);
    const noReason = await change(owner, 'amend_series', { effortHours: 4 });
    assert.deepEqual([noReason.status, noReason.body.message], [400, 'A reason is required.']);
    const stopNoReason = await change(owner, 'stop_series', {});
    assert.deepEqual([stopNoReason.status, stopNoReason.body.message], [400, 'A reason is required.']);
  });

  test('a Member cannot propose a change to a series; the PM can, and it waits for approval', async () => {
    const refused = await change(ann, 'stop_series', { reason: 'Not needed' }, false);
    assert.deepEqual([refused.status, refused.body.message], [403, 'Only the Project Manager, a Deputy, an Owner or a Sponsor can change or stop a repeating task.']);
    const waiting = await change(pm, 'stop_series', { reason: 'Not needed' }, false);
    assert.equal(waiting.status, 201, JSON.stringify(waiting.body));
    assert.equal(waiting.body.request.status, 'pending');
    const listed = (await pm.request('GET', `/projects/${projectId}/series`)).body.series[0];
    assert.deepEqual([listed.changeWaiting, listed.mayChange], [true, false]);
    const done = await owner.request('POST', `/changes/${waiting.body.request.id}/approve`, { version: 1 });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal((await row()).status, 'stopped');
  });

  test('stop_series: no more copies, existing copies stay, and the series records who and why', async () => {
    const r = await change(owner, 'stop_series', { reason: 'The client stopped asking' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const s = await row();
    assert.deepEqual([s.status, s.stopped_by, s.stop_reason], ['stopped', ids.owner, 'The client stopped asking']);
    assert.ok(s.stopped_at);
    assert.equal((await notes()).slice(-1)[0], 'Stopped: The client stopped asking');
    t.clock.advanceSeconds(14 * 86_400);
    await run();
    assert.deepEqual((await copies()).map((c) => c.d), ['2026-11-16']);
    owner = await t.signIn('owner@example.org');
    const again = await change(owner, 'amend_series', { effortHours: 5, reason: 'Too late' });
    assert.deepEqual([again.status, again.body.message], [409, 'This repeating task has ended. Propose a new repeating task instead.']);
  });

  test('changing the assignee to an invited address gives the series a new invitation; to a project person clears it', async () => {
    const invited = await change(owner, 'amend_series', { inviteEmail: 'newbie@example.org', reason: 'A new starter' });
    assert.equal(invited.status, 201, JSON.stringify(invited.body));
    const first = await row();
    assert.ok(first.invitation_id, 'the new invitation');
    assert.equal((await t.pool.query(`SELECT email, status FROM invitations WHERE id = $1`, [first.invitation_id])).rows[0].email, 'newbie@example.org');
    const back = await change(owner, 'amend_series', { assigneeId: ids.bob, reason: 'Bob after all' });
    assert.equal(back.status, 201, JSON.stringify(back.body));
    const after = await row();
    assert.deepEqual([after.assignee_id, after.invitation_id], [ids.bob, null]);
  });

  test('the series list: terms, the rule in words, the next due date, the history and what the viewer may do', async () => {
    const list = (await pm.request('GET', `/projects/${projectId}/series`)).body.series;
    assert.equal(list.length, 1);
    const s = list[0];
    assert.deepEqual(
      [s.id, s.title, s.assignee.id, s.effortHours, s.rule, s.end, s.leadDays, s.status, s.describe, s.nextDue, s.changeWaiting, s.mayChange],
      [seriesId, 'Weekly report', ids.ann, 2, { every: 'week', weekdays: [1] }, { count: 6 }, 5, 'active', 'every Monday, 6 times', '2026-11-23', false, true],
    );
    assert.deepEqual(s.history.map((e: { note: string }) => e.note), ['Approved as a repeating task']);
    const asMember = (await ann.request('GET', `/projects/${projectId}/series`)).body.series[0];
    assert.equal(asMember.mayChange, false);
    // The task page names the series it belongs to, with its rule in words.
    const taskId = (await t.pool.query(`SELECT id FROM tasks WHERE series_id = $1`, [seriesId])).rows[0].id;
    const task = (await pm.request('GET', `/records/tasks/${taskId}`)).body.task;
    assert.deepEqual([task.series.id, task.series.title, task.series.description], [seriesId, 'Weekly report', 'every Monday, 6 times']);
  });

  test('in a Planned project a series cannot be changed (Active only)', async () => {
    await t.pool.query(`UPDATE projects SET status = 'planned' WHERE id = $1`, [projectId]);
    const r = await change(owner, 'stop_series', { reason: 'Later' });
    assert.equal(r.status, 409, JSON.stringify(r.body));
  });

  test('a monthly or every-N series: the same rule (stored with its keys reordered) is no change; a title alone changes the title only', async () => {
    for (const recurrence of [
      { rule: { every: 'month', day: 1 }, end: { count: 6 }, leadDays: 5 },
      { rule: { every: 'working_days', n: 3 }, end: { until: '2027-03-31' }, leadDays: 2 },
    ]) {
      const p = await pm.request('POST', `/projects/${projectId}/proposals`, { kind: 'action', text: 'Meter reading', recurrence });
      assert.equal(p.status, 201, JSON.stringify(p.body));
      const a = await owner.request('POST', `/proposals/${p.body.proposal.id}/authorise`, { assigneeId: ids.ann, dueOn: '2026-12-01' });
      assert.equal(a.status, 201, JSON.stringify(a.body));
      seriesId = a.body.record.id;
      // Its history is read in time order: the change comes after the creation, never in the same moment.
      t.clock.advanceSeconds(60);
      const stored = (await t.pool.query(`SELECT rule::text AS r FROM task_series WHERE id = $1`, [seriesId])).rows[0].r as string;
      assert.ok(!stored.startsWith('{"every"'), `jsonb reorders the keys: ${stored}`);
      const same = await change(owner, 'amend_series', { recurrence, reason: 'No change' });
      assert.deepEqual([same.status, same.body.message], [409, 'Change at least one of the assignee, the estimate, the rule, the end, the lead time, the title or the description.']);
      const title = await change(owner, 'amend_series', { recurrence, title: 'Meter readings', reason: 'Plural' });
      assert.equal(title.status, 201, JSON.stringify(title.body));
      assert.equal((await notes()).slice(-1)[0], 'Changed the title: Plural');
      assert.equal(JSON.stringify((await row()).rule), JSON.stringify(JSON.parse(stored)), 'the rule is untouched');
    }
  });
});
