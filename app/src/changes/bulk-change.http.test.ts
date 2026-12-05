import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { NO_TASKS_ON_PARENT } from '../records/parent-rule';
import { uuidv7 } from '../common/uuid7';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedProject, seedUser } from '../testing/projects';
import { markParent } from '../testing/sub-projects';

describe('changing many tasks at once (D162)', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let pm: Client;
  let owner: Client;
  let mem: Client;
  const ids: Record<string, string> = {};
  let projectId: string;

  beforeEach(async () => {
    t = await startTestApp();
    await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    for (const p of ['pm', 'deputy', 'owner', 'sponsor', 'ann', 'ben']) ids[p] = await seedUser(t.pool, `${p}@example.org`);
    projectId = await seedProject(t.pool, {
      status: 'active',
      members: [
        { userId: ids.pm, role: 'pm' },
        { userId: ids.deputy, role: 'deputy_pm' },
        { userId: ids.owner, role: 'owner' },
        { userId: ids.sponsor, role: 'sponsor' },
        { userId: ids.ann, role: 'member' },
        { userId: ids.ben, role: 'member' },
      ],
    });
    pm = await t.signIn('pm@example.org');
    owner = await t.signIn('owner@example.org');
    mem = await t.signIn('ann@example.org');
    await (await t.signIn('admin@example.org')).request('POST', '/domains', { domain: 'example.org' });
  });
  afterEach(async () => {
    await t?.close();
  });

  // Today is Monday 9 November 2026 (UTC+8).
  const task = async (over: { parent?: string | null; depth?: number; status?: string; due?: string; start?: string | null; title?: string; milestone?: boolean } = {}) => {
    const id = uuidv7();
    await t.pool.query(
      `INSERT INTO tasks (id, project_id, parent_id, depth, title, assignee_id, due_on, status, authorised_by, authorised_at, planned_start, is_milestone)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now(), $10, $11)`,
      [id, projectId, over.parent ?? null, over.depth ?? 0, over.title ?? 'Task', ids.ann, over.due ?? '2026-11-12', over.status ?? 'not_started', ids.owner, over.start ?? null, over.milestone ?? false],
    );
    return id;
  };
  const row = async (id: string) =>
    (await t.pool.query(`SELECT status, assignee_id, to_char(due_on, 'YYYY-MM-DD') AS due, to_char(planned_start, 'YYYY-MM-DD') AS start FROM tasks WHERE id = $1`, [id])).rows[0];
  const send = (c: Client, taskIds: string[], change: object, reason: string | undefined = 'The plan moved') =>
    c.request('POST', `/projects/${projectId}/bulk-changes`, { taskIds, change, ...(reason === undefined ? {} : { reason }) });
  const check = (c: Client, taskIds: string[], change: object) => c.request('POST', `/projects/${projectId}/bulk-changes/check`, { taskIds, change });
  const approveBatch = (c: Client, batchId: string) => c.request('POST', `/changes/batch/${batchId}/approve`, {});

  test('sending and one batch approval applies every change', async () => {
    const a = await task({ title: 'A' });
    const b = await task({ title: 'B', due: '2026-11-13' });
    const r = await send(pm, [a, b], { kind: 'due', shift: 5 });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.sent, 2);
    assert.deepEqual(r.body.leftOut, []);
    assert.deepEqual([(await row(a)).due, (await row(b)).due], ['2026-11-12', '2026-11-13'], 'nothing changes until it is approved');
    const done = await approveBatch(owner, r.body.batchId);
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.deepEqual(done.body.results.map((x: { outcome: string }) => x.outcome), ['applied', 'applied']);
    // Thu 12 Nov + 5 working days = Thu 19; Fri 13 + 5 = Fri 20.
    assert.deepEqual([(await row(a)).due, (await row(b)).due], ['2026-11-19', '2026-11-20']);
  });

  test('a start shift, a set start and a milestone left out of a start change', async () => {
    const a = await task({ start: '2026-11-10' });
    const m = await task({ title: 'Go-live', milestone: true });
    const r = await send(pm, [a, m], { kind: 'start', shift: 2 });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.deepEqual(r.body.leftOut, [{ taskId: m, title: 'Go-live', reason: 'Milestones have no planned start' }]);
    assert.equal((await approveBatch(owner, r.body.batchId)).status, 200);
    assert.equal((await row(a)).start, '2026-11-12');
  });

  test('tasks with a change waiting already are left out and listed', async () => {
    const a = await task({ title: 'A' });
    const b = await task({ title: 'B' });
    const own = await pm.request('POST', `/projects/${projectId}/changes`, { kind: 'amend_task', targetKind: 'task', targetId: a, terms: { dueOn: '2026-11-30', reason: 'x' } });
    assert.equal(own.status, 201, JSON.stringify(own.body));
    const c = await check(pm, [a, b], { kind: 'due', shift: 1 });
    assert.deepEqual(c.body.lines, [
      { taskId: a, title: 'A', ok: false, reason: 'Has a change waiting already' },
      { taskId: b, title: 'B', ok: true },
    ]);
    const r = await send(pm, [a, b], { kind: 'due', shift: 1 });
    assert.equal(r.body.sent, 1);
    assert.deepEqual(r.body.leftOut, [{ taskId: a, title: 'A', reason: 'Has a change waiting already' }]);
  });

  test('the check shows a refusal from the change itself, in its own words, and writes nothing', async () => {
    const a = await task({ title: 'A', due: '2026-11-12' });
    const c = await check(pm, [a], { kind: 'due', set: '2026-11-12' });
    assert.equal(c.status, 200, JSON.stringify(c.body));
    assert.equal(c.body.lines[0].ok, false);
    assert.match(c.body.lines[0].reason, /^Change at least one of/);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM change_requests`)).rows[0].n, 0);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM change_batches`)).rows[0].n, 0);
  });

  test('cancelling a task cancels its unfinished subtasks, and a chosen subtask goes with its parent', async () => {
    const top = await task({ title: 'Top' });
    const sub = await task({ parent: top, depth: 1, title: 'Sub' });
    const subsub = await task({ parent: sub, depth: 2, title: 'Subsub' });
    const doneSub = await task({ parent: top, depth: 1, title: 'Done sub', status: 'completed' });
    const r = await send(pm, [top, sub], { kind: 'cancel' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.sent, 1);
    assert.deepEqual(r.body.leftOut, [{ taskId: sub, title: 'Sub', reason: 'Cancelled along with its parent task' }]);
    assert.equal((await approveBatch(owner, r.body.batchId)).status, 200);
    assert.deepEqual([(await row(top)).status, (await row(sub)).status, (await row(subsub)).status, (await row(doneSub)).status], ['cancelled', 'cancelled', 'cancelled', 'completed']);
  });

  test('more than 100 tasks is refused, a missing reason is refused, and nothing to send is a 409', async () => {
    const many = Array.from({ length: 101 }, () => uuidv7());
    const r = await send(pm, many, { kind: 'cancel' });
    assert.equal(r.status, 400);
    assert.equal(r.body.message, 'Choose at most 100 tasks.');
    const a = await task();
    const noReason = await send(pm, [a], { kind: 'cancel' }, '  ');
    assert.equal(noReason.status, 400);
    assert.equal(noReason.body.message, 'A reason is required.');
    const done = await task({ status: 'completed' });
    const none = await send(pm, [done], { kind: 'cancel' });
    assert.equal(none.status, 409);
    assert.equal(none.body.message, 'None of the chosen tasks can be changed this way.');
  });

  test('exactly 100 tasks go in one batch', async () => {
    const list: string[] = [];
    for (let i = 0; i < 100; i += 1) list.push(await task({ title: `T${i}` }));
    const r = await send(pm, list, { kind: 'due', shift: 1 });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.sent, 100);
    const done = await approveBatch(owner, r.body.batchId);
    assert.equal(done.body.results.filter((x: { outcome: string }) => x.outcome === 'applied').length, 100);
  });

  test('who may: a Member and an Owner are refused, a Planned project is a 409', async () => {
    const a = await task();
    const refusal = 'Only the Project Manager or a Deputy can change many tasks at once, and only while the project is Active.';
    const sponsor = await t.signIn('sponsor@example.org');
    for (const c of [mem, owner, sponsor]) {
      const r = await send(c, [a], { kind: 'cancel' });
      assert.equal(r.status, 403, JSON.stringify(r.body));
      assert.equal(r.body.message, refusal);
      assert.equal((await check(c, [a], { kind: 'cancel' })).status, 403);
    }
    await t.pool.query(`UPDATE projects SET status = 'planned' WHERE id = $1`, [projectId]);
    const r = await send(pm, [a], { kind: 'cancel' });
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.equal(r.body.message, refusal);
  });

  test('an assignee change to a new address invites them as a Member once approved', async () => {
    const a = await task({ title: 'A' });
    const b = await task({ title: 'B' });
    const r = await send(pm, [a, b], { kind: 'assignee', inviteEmail: 'new@example.org' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM users WHERE email = 'new@example.org'`)).rows[0].n, 0);
    const done = await approveBatch(owner, r.body.batchId);
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.deepEqual(done.body.results.map((x: { outcome: string; reason?: string }) => x.outcome), ['applied', 'applied'], JSON.stringify(done.body));
    const user = (await t.pool.query(`SELECT id FROM users WHERE email = 'new@example.org'`)).rows[0].id;
    assert.deepEqual([(await row(a)).assignee_id, (await row(b)).assignee_id], [user, user]);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM invitations WHERE email = 'new@example.org'`)).rows[0].n, 1);
  });

  test('waiting requests carry the batch label, and Needs you shows the batch once', async () => {
    const a = await task();
    const b = await task();
    const r = await send(pm, [a, b], { kind: 'assignee', assigneeId: ids.ben }, 'Ann is away');
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const list = (await owner.request('GET', `/projects/${projectId}/changes?status=pending`)).body.requests;
    assert.equal(list.length, 2);
    const name = (await t.pool.query(`SELECT display_name FROM users WHERE id = $1`, [ids.ben])).rows[0].display_name;
    const label = `Change 2 tasks: assignee to ${name}`;
    assert.deepEqual(list.map((q: { batchLabel: string }) => q.batchLabel), [label, label]);
    const needs = (await owner.request('GET', '/dashboard/me')).body.needsYou.filter((n: { kind: string }) => n.kind === 'approval');
    assert.equal(needs.length, 1, JSON.stringify(needs));
    assert.equal(needs[0].label, `${label} · Ann is away`);
    assert.equal(needs[0].link, `#/projects/${projectId}/work`);
    await approveBatch(owner, r.body.batchId);
    const after = (await owner.request('GET', '/dashboard/me')).body.needsYou.filter((n: { kind: string }) => n.kind === 'approval');
    assert.equal(after.length, 0);
  });
  test('a Deputy may change many tasks', async () => {
    const a = await task();
    const deputy = await t.signIn('deputy@example.org');
    const r = await send(deputy, [a], { kind: 'due', shift: 1 });
    assert.equal(r.status, 201, JSON.stringify(r.body));
  });

  test('a parent project takes no many-task change', async () => {
    const a = await task();
    await markParent(t.pool, projectId);
    const r = await send(pm, [a], { kind: 'cancel' });
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.equal(r.body.message, NO_TASKS_ON_PARENT);
  });

  test("a shift counts the project's own holidays", async () => {
    const a = await task({ due: '2026-11-12' });
    await t.pool.query(`INSERT INTO holidays (id, project_id, on_date, name, added_by, added_at) VALUES ($1, $2, '2026-11-16', 'Project day', $3, now())`, [uuidv7(), projectId, ids.pm]);
    const r = await send(pm, [a], { kind: 'due', shift: 5 });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal((await approveBatch(owner, r.body.batchId)).status, 200);
    assert.equal((await row(a)).due, '2026-11-20', 'Monday 16 is skipped, so the fifth working day is Friday 20');
  });

  test('a subtask is cancelled on its own when its parent is left out', async () => {
    const top = await task({ title: 'Top' });
    const sub = await task({ parent: top, depth: 1, title: 'Sub' });
    const own = await pm.request('POST', `/projects/${projectId}/changes`, { kind: 'amend_task', targetKind: 'task', targetId: top, terms: { dueOn: '2026-11-30', reason: 'x' } });
    assert.equal(own.status, 201, JSON.stringify(own.body));
    const r = await send(pm, [top, sub], { kind: 'cancel' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.sent, 1);
    assert.deepEqual(r.body.leftOut, [{ taskId: top, title: 'Top', reason: 'Has a change waiting already' }]);
    assert.equal((await approveBatch(owner, r.body.batchId)).status, 200);
    assert.deepEqual([(await row(top)).status, (await row(sub)).status], ['not_started', 'cancelled']);
  });
});
