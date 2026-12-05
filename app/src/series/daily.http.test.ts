import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from '../common/uuid7';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedProject, seedUser } from '../testing/projects';
import { SeriesService } from './series.service';

// The test clock starts on Monday 9 Nov 2026, 10:00 UTC+8. Saturdays and Sundays are not working days.
describe('Repeating tasks: the daily job (D163)', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let owner: Client;
  const ids: Record<string, string> = {};
  let projectId: string;

  beforeEach(async () => {
    t = await startTestApp();
    for (const p of ['pm', 'deputy', 'owner', 'ann', 'bob']) ids[p] = await seedUser(t.pool, `${p}@example.org`);
    projectId = await seedProject(t.pool, {
      status: 'active',
      members: [
        { userId: ids.pm, role: 'pm' },
        { userId: ids.deputy, role: 'deputy_pm' },
        { userId: ids.owner, role: 'owner' },
        { userId: ids.ann, role: 'member' },
        { userId: ids.bob, role: 'member' },
      ],
    });
    owner = await t.signIn('owner@example.org');
  });
  afterEach(async () => {
    await t?.close();
  });

  /** Proposes and authorises a repeating action; the series id. */
  async function series(recurrence: object, dueOn: string, who: object = { assigneeId: ids.ann }): Promise<string> {
    const p = await owner.request('POST', `/projects/${projectId}/proposals`, { kind: 'action', text: 'Check the pumps', recurrence });
    assert.equal(p.status, 201, JSON.stringify(p.body));
    const a = await owner.request('POST', `/proposals/${p.body.proposal.id}/authorise`, { dueOn, ...who });
    assert.equal(a.status, 201, JSON.stringify(a.body));
    return a.body.record.id as string;
  }
  const run = () => t.app.get(SeriesService).runDaily(t.clock.now());
  const nextDay = () => t.clock.advanceSeconds(86_400);
  const made = async (seriesId: string) =>
    (await t.pool.query(`SELECT to_char(series_on, 'YYYY-MM-DD') AS d FROM tasks WHERE series_id = $1 ORDER BY series_on`, [seriesId])).rows.map((r) => r.d as string);
  const events = async (seriesId: string) => (await t.pool.query(`SELECT kind, note FROM series_events WHERE series_id = $1 ORDER BY at, id`, [seriesId])).rows as Array<{ kind: string; note: string }>;
  const status = async (seriesId: string) => (await t.pool.query(`SELECT status FROM task_series WHERE id = $1`, [seriesId])).rows[0].status as string;

  test('each rule through two weeks: copies come within their lead time, the count end finishes the series', async () => {
    const weekly = await series({ rule: { every: 'week', weekdays: [1, 3] }, end: { count: 10 }, leadDays: 2 }, '2026-11-09');
    const monthly = await series({ rule: { every: 'month', day: 1 }, end: { count: 2 }, leadDays: 5 }, '2026-12-01');
    const everyThree = await series({ rule: { every: 'working_days', n: 3 }, end: { count: 4 }, leadDays: 0 }, '2026-11-10');
    assert.deepEqual(await made(weekly), ['2026-11-09', '2026-11-11'], 'authorising makes what is within 2 working days');
    assert.deepEqual(await made(everyThree), [], 'lead 0: nothing before its day');

    const seen: Record<string, string[]> = {};
    for (let day = 10; day <= 24; day++) {
      nextDay();
      await run();
      seen[day] = await made(weekly);
      if (day === 23) assert.deepEqual(await made(monthly), [], 'on 23 Nov, 1 Dec is 6 working days away');
    }
    // Lead days: the copy due Monday 16 comes on Thursday 12 (2 working days before), not on Wednesday 11.
    assert.deepEqual(seen[11], ['2026-11-09', '2026-11-11']);
    assert.deepEqual(seen[12], ['2026-11-09', '2026-11-11', '2026-11-16']);
    assert.deepEqual(await made(weekly), ['2026-11-09', '2026-11-11', '2026-11-16', '2026-11-18', '2026-11-23', '2026-11-25']);
    assert.deepEqual(await made(monthly), ['2026-12-01'], 'made on 24 Nov, 5 working days before');
    assert.deepEqual(await made(everyThree), ['2026-11-10', '2026-11-13', '2026-11-18', '2026-11-23']);
    assert.equal(await status(everyThree), 'finished');
    assert.deepEqual((await events(everyThree)).map((e) => e.note).slice(-1), ['Finished: the last copy was made.']);
    assert.equal(await status(weekly), 'active');

    // Each copy is an authorised task with the series' assignee and the history line naming the approver.
    const copy = (await t.pool.query(`SELECT assignee_id, authorised_by, authorised_at, status FROM tasks WHERE series_id = $1 AND series_on = '2026-11-23'`, [weekly])).rows[0];
    assert.deepEqual([copy.assignee_id, copy.authorised_by, copy.status], [ids.ann, ids.owner, 'not_started']);
    // Spec §8: a copy's authorised_by and authorised_at are the series', not the time the job ran.
    const authorisedAt = (await t.pool.query(`SELECT authorised_at FROM task_series WHERE id = $1`, [weekly])).rows[0].authorised_at as Date;
    assert.equal((copy.authorised_at as Date).toISOString(), authorisedAt.toISOString());
    const lastDue = (await t.pool.query(`SELECT to_char(last_due, 'YYYY-MM-DD') AS d FROM task_series WHERE id = $1`, [weekly])).rows[0].d;
    assert.equal(lastDue, '2026-11-25');
  });

  test('running the job twice makes no duplicates', async () => {
    const id = await series({ rule: { every: 'working_days', n: 1 }, end: { count: 20 }, leadDays: 3 }, '2026-11-09');
    const before = await made(id);
    assert.equal(before.length, 4, '9 to 12 Nov');
    nextDay();
    const first = await run();
    const second = await run();
    assert.equal(first.made, 1);
    assert.deepEqual(second, { made: 0, skipped: 0 });
    assert.deepEqual(await made(id), [...before, '2026-11-13']);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM tasks WHERE series_id = $1`, [id])).rows[0].n, 5);
  });

  test('Deferred for a week, then Active: no catch-up, and the history says what was skipped', async () => {
    const id = await series({ rule: { every: 'week', weekdays: [1, 3, 5] }, end: { count: 20 }, leadDays: 0 }, '2026-11-09');
    assert.deepEqual(await made(id), ['2026-11-09']);
    await t.pool.query(`UPDATE projects SET status = 'deferred' WHERE id = $1`, [projectId]);
    await t.pool.query(`INSERT INTO project_transitions (id, project_id, from_status, to_status, actor_id, at) VALUES ($1, $2, 'active', 'deferred', $3, $4)`, [uuidv7(), projectId, ids.pm, t.clock.now()]);
    for (let i = 0; i < 8; i++) {
      nextDay();
      await run();
    }
    assert.deepEqual(await made(id), ['2026-11-09'], 'a Deferred project is not touched');
    // Tuesday 17 Nov: Active again.
    await t.pool.query(`UPDATE projects SET status = 'active' WHERE id = $1`, [projectId]);
    await t.pool.query(`INSERT INTO project_transitions (id, project_id, from_status, to_status, actor_id, at) VALUES ($1, $2, 'deferred', 'active', $3, $4)`, [uuidv7(), projectId, ids.pm, t.clock.now()]);
    const r = await run();
    assert.deepEqual(r, { made: 0, skipped: 3 });
    assert.deepEqual(await made(id), ['2026-11-09'], '11, 13 and 16 Nov are not made up for');
    assert.deepEqual((await events(id)).filter((e) => e.kind === 'missed').map((e) => e.note), ['Skipped 3 copies while the project was Deferred']);
    nextDay();
    await run();
    assert.deepEqual(await made(id), ['2026-11-09', '2026-11-18'], 'the next copy comes as usual');
    assert.equal((await events(id)).filter((e) => e.kind === 'missed').length, 1);
  });

  test('dates passed while the job did not run (protective mode) are skipped as already past due', async () => {
    const id = await series({ rule: { every: 'working_days', n: 1 }, end: { count: 20 }, leadDays: 0 }, '2026-11-09');
    t.clock.advanceSeconds(3 * 86_400);
    const r = await run();
    assert.deepEqual(r, { made: 1, skipped: 2 });
    assert.deepEqual(await made(id), ['2026-11-09', '2026-11-12']);
    assert.deepEqual((await events(id)).filter((e) => e.kind === 'missed').map((e) => e.note), ['Skipped 2 copies that were already past due']);
  });

  test('an assignee who can no longer be assigned: no copy, one event, one notification per day to the PM and Deputies', async () => {
    const id = await series({ rule: { every: 'week', weekdays: [1] }, end: { count: 5 }, leadDays: 5 }, '2026-11-23');
    assert.deepEqual(await made(id), []);
    await t.pool.query(`UPDATE memberships SET expires_on = '2026-11-10' WHERE project_id = $1 AND user_id = $2`, [projectId, ids.ann]);
    t.clock.advanceSeconds(7 * 86_400); // Monday 16 Nov: 23 Nov is 5 working days away.
    assert.deepEqual(await run(), { made: 0, skipped: 1 });
    assert.deepEqual(await run(), { made: 0, skipped: 0 }, 'run twice the same day');
    assert.deepEqual(await made(id), []);
    assert.deepEqual((await events(id)).filter((e) => e.kind === 'copy_skipped').map((e) => e.note), ['Skipped the copy due 23 Nov 2026: ann can no longer be assigned tasks here']);
    const bell = async () =>
      (await t.pool.query(`SELECT user_id, link, summary FROM notifications WHERE kind = 'series_copy_skipped' ORDER BY user_id, created_at`)).rows as Array<{ user_id: string; link: string; summary: string }>;
    const first = await bell();
    assert.deepEqual(first.map((n) => n.user_id), [ids.pm, ids.deputy].sort(), 'one each, the Owner and Members get none');
    assert.ok(first.every((n) => n.link === `#/projects/${projectId}/work/${id}`));
    assert.match(first[0].summary, /Check the pumps/);
    nextDay();
    await run();
    assert.equal((await bell()).length, 4, 'one more each the next day');
    assert.equal((await events(id)).filter((e) => e.kind === 'copy_skipped').length, 1, 'the date is recorded once');
    assert.equal(await status(id), 'active', 'the series stays active');

    // Once the assignee is changed the held-back copy, still ahead, is made.
    await t.pool.query(`UPDATE task_series SET assignee_id = $2 WHERE id = $1`, [id, ids.bob]);
    await run();
    assert.deepEqual(await made(id), ['2026-11-23']);
    assert.deepEqual((await events(id)).filter((e) => e.kind === 'copy_made_late').map((e) => e.note), [
      'Made the copy due 23 Nov 2026, held back earlier, now that its assignee can be assigned tasks here',
    ]);
  });

  test('an external partner while external partners are not allowed (C123 off) is held back; allowed again, the copy comes', async () => {
    const id = await series({ rule: { every: 'week', weekdays: [1] }, end: { count: 5 }, leadDays: 5 }, '2026-11-23');
    await t.pool.query(`UPDATE users SET outside = true WHERE id = $1`, [ids.ann]);
    await t.pool.query(`UPDATE sign_in_settings SET outside_members_allowed = false`);
    t.clock.advanceSeconds(7 * 86_400);
    assert.deepEqual(await run(), { made: 0, skipped: 1 });
    assert.match((await events(id)).filter((e) => e.kind === 'copy_skipped')[0].note, /^Skipped the copy due 23 Nov 2026: ann · External Partner · example\.org can no longer be assigned tasks here$/);
    await t.pool.query(`UPDATE sign_in_settings SET outside_members_allowed = true`);
    assert.deepEqual(await run(), { made: 1, skipped: 0 });
  });

  test('a held-back date that passes is not counted again as missed', async () => {
    const id = await series({ rule: { every: 'week', weekdays: [1] }, end: { count: 5 }, leadDays: 5 }, '2026-11-16');
    assert.deepEqual(await made(id), ['2026-11-16']);
    await t.pool.query(`UPDATE memberships SET revoked_at = now() WHERE project_id = $1 AND user_id = $2`, [projectId, ids.ann]);
    t.clock.advanceSeconds(7 * 86_400);
    await run();
    t.clock.advanceSeconds(8 * 86_400); // Tuesday 24 Nov: 23 Nov is past, 30 Nov is held back too.
    await run();
    const notes = (await events(id)).map((e) => e.note);
    assert.deepEqual(notes.filter((n) => n.startsWith('Skipped')), [
      'Skipped the copy due 23 Nov 2026: ann can no longer be assigned tasks here',
      'Skipped the copy due 30 Nov 2026: ann can no longer be assigned tasks here',
    ]);
  });

  test('an invited Member who has not accepted yet is assignable: the copy is made and carries the invitation', async () => {
    const adminId = await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    await t.pool.query(`INSERT INTO eligible_domains (id, domain, added_by, added_at) VALUES ($1, 'example.org', $2, now())`, [uuidv7(), adminId]);
    const id = await series({ rule: { every: 'week', weekdays: [1] }, end: { count: 3 }, leadDays: 5 }, '2026-11-23', { inviteEmail: 'newbie@example.org' });
    const invitation = (await t.pool.query(`SELECT invitation_id FROM task_series WHERE id = $1`, [id])).rows[0].invitation_id as string;
    assert.ok(invitation);
    t.clock.advanceSeconds(7 * 86_400);
    assert.deepEqual(await run(), { made: 1, skipped: 0 });
    const copy = (await t.pool.query(`SELECT invitation_id, assignee_id FROM tasks WHERE series_id = $1`, [id])).rows[0];
    assert.equal(copy.invitation_id, invitation);
    const member = (await t.pool.query(`SELECT count(*)::int AS n FROM memberships WHERE project_id = $1 AND user_id = $2`, [projectId, copy.assignee_id])).rows[0].n;
    assert.equal(member, 0, 'not yet a member of the project');
  });

  test('a resent invitation: the series follows the new one', async () => {
    const adminId = await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    await t.pool.query(`INSERT INTO eligible_domains (id, domain, added_by, added_at) VALUES ($1, 'example.org', $2, now())`, [uuidv7(), adminId]);
    const id = await series({ rule: { every: 'week', weekdays: [1] }, end: { count: 3 }, leadDays: 5 }, '2026-11-23', { inviteEmail: 'newbie@example.org' });
    const old = (await t.pool.query(`SELECT invitation_id FROM task_series WHERE id = $1`, [id])).rows[0].invitation_id as string;
    const pm = await t.signIn('pm@example.org');
    const resent = await pm.request('POST', `/invitations/${old}/resend`);
    assert.equal(resent.status, 201, JSON.stringify(resent.body));
    const now = (await t.pool.query(`SELECT invitation_id FROM task_series WHERE id = $1`, [id])).rows[0].invitation_id as string;
    assert.notEqual(now, old);
    assert.equal(now, resent.body.invitation.id);
    t.clock.advanceSeconds(7 * 86_400);
    assert.deepEqual(await run(), { made: 1, skipped: 0 }, 'the new invitation is pending, so the copy is made');
    assert.equal((await t.pool.query(`SELECT invitation_id FROM tasks WHERE series_id = $1`, [id])).rows[0].invitation_id, now);
  });

  test('a stopped series, a Planned project and a parent: only the Planned one is worked on', async () => {
    const stopped = await series({ rule: { every: 'working_days', n: 1 }, end: { count: 20 }, leadDays: 0 }, '2026-11-09');
    await t.pool.query(`UPDATE task_series SET status = 'stopped', stopped_by = $2, stopped_at = now(), stop_reason = 'Done' WHERE id = $1`, [stopped, ids.pm]);
    const planned = await series({ rule: { every: 'working_days', n: 1 }, end: { count: 20 }, leadDays: 0 }, '2026-11-10');
    await t.pool.query(`UPDATE projects SET status = 'planned' WHERE id = $1`, [projectId]);
    nextDay();
    await run();
    assert.deepEqual(await made(stopped), ['2026-11-09']);
    assert.deepEqual(await made(planned), ['2026-11-10']);
    await t.pool.query(`UPDATE projects SET is_parent = true WHERE id = $1`, [projectId]);
    nextDay();
    await run();
    assert.deepEqual(await made(planned), ['2026-11-10'], 'a parent takes no tasks');
  });

  test('the import window closing is written for projects made in the last 8 days, once', async () => {
    const fresh = await seedProject(t.pool, { status: 'active', members: [{ userId: ids.pm, role: 'pm' }] });
    await t.pool.query(`UPDATE projects SET created_at = $2 WHERE id = $1`, [fresh, new Date(t.clock.now().getTime() - 2 * 86_400_000)]);
    const young = await seedProject(t.pool, { status: 'active', members: [{ userId: ids.pm, role: 'pm' }] });
    await t.pool.query(`UPDATE projects SET created_at = $2 WHERE id = $1`, [young, new Date(t.clock.now().getTime() - 3_600_000)]);
    await run();
    await run();
    const closed = async (p: string) => (await t.pool.query(`SELECT count(*)::int AS n FROM project_events WHERE project_id = $1 AND kind = 'import_window_closed'`, [p])).rows[0].n;
    assert.equal(await closed(fresh), 1);
    assert.equal(await closed(young), 0, 'its window is still open');
    assert.equal(await closed(projectId), 0, 'made more than 8 days ago');
  });

  test('a series whose last date is passed over finishes without saying its last copy was made', async () => {
    const id = await series({ rule: { every: 'working_days', n: 1 }, end: { count: 3 }, leadDays: 0 }, '2026-11-09');
    t.clock.advanceSeconds(7 * 86_400);
    await run();
    assert.deepEqual(await made(id), ['2026-11-09']);
    assert.equal(await status(id), 'finished');
    const notes = (await events(id)).map((e) => e.note);
    assert.ok(notes.includes('Finished: no copies are left to make.'), notes.join(' | '));
    assert.ok(!notes.includes('Finished: the last copy was made.'));
  });
});
