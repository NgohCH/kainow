import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from '../common/uuid7';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedProject, seedUser } from '../testing/projects';

const START_AFTER_DUE = 'The planned start must be on or before the due date.';
const TOO_MANY = /20/;
const UNSEEN = 'a task you cannot see';

interface LinkView {
  id: string;
  title: string;
  state: string;
}

describe('planned start and "starts after" links (11a.4)', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let pm: Client;
  let owner: Client;
  let ann: Client;
  const ids: Record<string, string> = {};
  let projectId: string;
  let otherId: string;

  beforeEach(async () => {
    t = await startTestApp();
    await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    for (const p of ['pm', 'owner', 'ann']) ids[p] = await seedUser(t.pool, `${p}@example.org`);
    const members = [
      { userId: ids.pm, role: 'pm' as const },
      { userId: ids.owner, role: 'owner' as const },
      { userId: ids.ann, role: 'member' as const },
    ];
    projectId = await seedProject(t.pool, { status: 'active', members });
    otherId = await seedProject(t.pool, { status: 'active', members, name: 'Other works' });
    pm = await t.signIn('pm@example.org');
    owner = await t.signIn('owner@example.org');
    ann = await t.signIn('ann@example.org');
    await (await t.signIn('admin@example.org')).request('POST', '/domains', { domain: 'example.org' });
  });
  afterEach(async () => {
    await t?.close();
  });

  const task = async (over: { title?: string; due?: string; start?: string | null; status?: string; project?: string } = {}) => {
    const id = uuidv7();
    await t.pool.query(
      `INSERT INTO tasks (id, project_id, parent_id, depth, title, assignee_id, due_on, status, authorised_by, authorised_at, planned_start)
       VALUES ($1, $2, NULL, 0, $3, $4, $5, $6, $7, now(), $8)`,
      [id, over.project ?? projectId, over.title ?? 'Task', ids.ann, over.due ?? '2026-11-20', over.status ?? 'not_started', ids.owner, over.start ?? null],
    );
    return id;
  };
  /** A stored link, as an approved change would leave it. */
  const link = (taskId: string, afterId: string) =>
    t.pool.query(`INSERT INTO task_start_links (task_id, after_task_id, project_id, added_by, added_at) VALUES ($1, $2, $3, $4, now())`, [taskId, afterId, projectId, ids.pm]);
  const amend = (c: Client, taskId: string, terms: object, approve = false) =>
    c.request('POST', `/projects/${projectId}/changes`, { kind: 'amend_task', targetKind: 'task', targetId: taskId, terms: { reason: 'Planning', ...terms }, approve });
  /** An Owner's amendment, approved at once. */
  const amended = async (taskId: string, terms: object) => {
    // Each change at its own time, so the history reads in order.
    t.clock.advanceSeconds(60);
    const r = await amend(owner, taskId, terms, true);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.request.status, 'authorised', JSON.stringify(r.body));
  };
  const page = async (id: string, c: Client = ann) => {
    const r = await c.request('GET', `/records/tasks/${id}`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body;
  };
  const refused = (r: { status: number; body: { message?: string } }, status: number, message: string | RegExp) => {
    assert.equal(r.status, status, JSON.stringify(r.body));
    if (typeof message === 'string') assert.equal(r.body.message, message);
    else assert.match(r.body.message as string, message);
  };
  const plannedStartOf = async (id: string) =>
    (await t.pool.query(`SELECT to_char(planned_start, 'YYYY-MM-DD') AS s FROM tasks WHERE id = $1`, [id])).rows[0].s as string | null;
  const propose = (over: object) =>
    ann.request('POST', `/projects/${projectId}/proposals`, { kind: 'action', text: 'Pour the foundations', ...over });

  test('a proposal with a planned start and two starts-after links becomes a task with both on authorise', async () => {
    const a = await task({ title: 'Alpha', due: '2026-11-12' });
    const b = await task({ title: 'Beta', due: '2026-11-13' });
    const p = await propose({ plannedStart: '2026-11-16', startsAfter: [a, b, a] });
    assert.equal(p.status, 201, JSON.stringify(p.body));
    const listed = (await owner.request('GET', `/projects/${projectId}/proposals`)).body.proposals[0];
    assert.equal(listed.plannedStart, '2026-11-16');
    assert.deepEqual([...listed.startsAfter].sort(), [a, b].sort(), 'stored once each');
    const r = await owner.request('POST', `/proposals/${p.body.proposal.id}/authorise`, { assigneeId: ids.ann, dueOn: '2026-11-27' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const made = (await page(r.body.record.id)).task;
    assert.equal(made.plannedStart, '2026-11-16');
    assert.deepEqual(
      [...made.startsAfter].sort((x: LinkView, y: LinkView) => x.title.localeCompare(y.title)),
      [{ id: a, title: 'Alpha', state: 'open' }, { id: b, title: 'Beta', state: 'open' }],
    );
    const listedTask = (await ann.request('GET', `/projects/${projectId}/records`)).body.tasks.find((x: { id: string }) => x.id === made.id);
    assert.equal(listedTask.plannedStart, '2026-11-16');
    assert.equal(listedTask.startsAfter.length, 2);
  });

  test("authorise terms override the proposal's planned start", async () => {
    const a = await task({ title: 'Alpha' });
    const p = await propose({ plannedStart: '2026-11-16', startsAfter: [a] });
    assert.equal(p.status, 201, JSON.stringify(p.body));
    const r = await owner.request('POST', `/proposals/${p.body.proposal.id}/authorise`, { assigneeId: ids.ann, dueOn: '2026-11-27', plannedStart: '2026-11-23', startsAfter: [] });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const made = (await page(r.body.record.id)).task;
    assert.deepEqual([made.plannedStart, made.startsAfter], ['2026-11-23', []]);

    const q = await propose({ text: 'Lay the slab', plannedStart: '2026-11-16' });
    const cleared = await owner.request('POST', `/proposals/${q.body.proposal.id}/authorise`, { assigneeId: ids.ann, dueOn: '2026-11-27', plannedStart: null });
    assert.equal(cleared.status, 201, JSON.stringify(cleared.body));
    assert.equal((await page(cleared.body.record.id)).task.plannedStart, null, 'null removes the proposed start');
  });

  test('amend_task sets a planned start; after approval the history shows the from and to', async () => {
    const a = await task({ title: 'Alpha', due: '2026-11-20' });
    const b = await task({ title: 'Beta', due: '2026-11-11' });
    const r = await amend(ann, a, { plannedStart: '2026-11-16' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    t.clock.advanceSeconds(60);
    const ok = await owner.request('POST', `/changes/${r.body.request.id}/approve`, { version: 1 });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(await plannedStartOf(a), '2026-11-16');
    let shown = await page(a);
    assert.equal(shown.task.plannedStart, '2026-11-16');
    assert.deepEqual(shown.history.find((h: { kind: string }) => h.kind === 'amended').detail, { plannedStart: { from: null, to: '2026-11-16' } });

    await amended(a, { startsAfter: [b] });
    shown = await page(a);
    assert.deepEqual(shown.task.startsAfter, [{ id: b, title: 'Beta', state: 'open' }]);
    const events = shown.history.filter((h: { kind: string }) => h.kind === 'amended');
    assert.deepEqual(events[1].detail, { startsAfter: { added: [{ id: b, title: 'Beta' }], removed: [] } }, 'ids are read back as titles');
    const stored = (await t.pool.query(`SELECT detail FROM task_events WHERE task_id = $1 AND kind = 'amended' ORDER BY at, id`, [a])).rows[1].detail;
    assert.deepEqual(stored, { startsAfter: { added: [b], removed: [] } }, 'only ids are stored');

    await amended(a, { startsAfter: [] });
    shown = await page(a);
    assert.deepEqual(shown.task.startsAfter, []);
    assert.deepEqual(shown.history.filter((h: { kind: string }) => h.kind === 'amended')[2].detail, { startsAfter: { added: [], removed: [{ id: b, title: 'Beta' }] } });

    const same = await amend(owner, a, { plannedStart: '2026-11-16', startsAfter: [] });
    assert.equal(same.status, 409);
    assert.match(same.body.message, /planned start/);
    assert.match(same.body.message, /starts after/);
  });

  test('a start after the due date is refused 400 START_AFTER_DUE', async () => {
    const a = await task({ due: '2026-11-20' });
    refused(await amend(ann, a, { plannedStart: '2026-11-21' }), 400, START_AFTER_DUE);
    refused(await amend(ann, a, { plannedStart: '2026-11-30', dueOn: '2026-11-27' }), 400, START_AFTER_DUE);
    assert.equal((await amend(ann, a, { plannedStart: '2026-11-20' })).status, 201, 'on the due date itself is allowed');
    const p = await propose({});
    refused(await owner.request('POST', `/proposals/${p.body.proposal.id}/authorise`, { assigneeId: ids.ann, dueOn: '2026-11-27', plannedStart: '2026-11-28' }), 400, START_AFTER_DUE);
  });

  test('a due date moved earlier than the start is refused unless the start moves too', async () => {
    const a = await task({ due: '2026-11-20', start: '2026-11-16' });
    refused(await amend(ann, a, { dueOn: '2026-11-13' }), 400, START_AFTER_DUE);
    const r = await amend(owner, a, { dueOn: '2026-11-13', plannedStart: '2026-11-10' }, true);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(await plannedStartOf(a), '2026-11-10');
    const b = await task({ due: '2026-11-20', start: '2026-11-16' });
    const cleared = await amend(owner, b, { dueOn: '2026-11-13', plannedStart: null }, true);
    assert.equal(cleared.status, 201, JSON.stringify(cleared.body));
    assert.equal(await plannedStartOf(b), null, 'or the start is removed');
  });

  test('the 21st link is refused 400 TOO_MANY_START_LINKS', async () => {
    const a = await task({ title: 'Alpha' });
    const before: string[] = [];
    for (let i = 0; i < 21; i++) before.push(await task({ title: `Before ${i}`, due: '2026-11-12' }));
    refused(await amend(ann, a, { startsAfter: before }), 400, TOO_MANY);
    await amended(a, { startsAfter: before.slice(0, 20) });
    assert.equal((await page(a)).task.startsAfter.length, 20);
    const p = await propose({ startsAfter: before });
    if (p.status === 201) {
      refused(await owner.request('POST', `/proposals/${p.body.proposal.id}/authorise`, { assigneeId: ids.ann, dueOn: '2026-11-27' }), 400, TOO_MANY);
    } else refused(p, 400, TOO_MANY);
  });

  test('a link to a task in another project is refused', async () => {
    const a = await task();
    const elsewhere = await task({ project: otherId, title: 'Elsewhere' });
    const r = await amend(ann, a, { startsAfter: [elsewhere] });
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.doesNotMatch(r.body.message, /Elsewhere/);
    const unknown = await amend(ann, a, { startsAfter: [uuidv7()] });
    assert.deepEqual([unknown.status, unknown.body.message], [400, r.body.message], 'the same answer as a task that does not exist');
    const p = await propose({ startsAfter: [elsewhere] });
    assert.equal(p.status, 201, 'checked when authorised');
    // Sent by the authoriser it is refused; stored by the proposer alone it is dropped (final review I-3).
    const auth = await owner.request('POST', `/proposals/${p.body.proposal.id}/authorise`, { assigneeId: ids.ann, dueOn: '2026-11-27', startsAfter: [elsewhere] });
    assert.deepEqual([auth.status, auth.body.message], [400, r.body.message]);
    assert.equal(Number((await t.pool.query(`SELECT count(*) FROM task_start_links`)).rows[0].count), 0);
  });

  test('a link closing a loop is refused 409 START_LOOP and the message names the loop', async () => {
    const a = await task({ title: 'Alpha' });
    const b = await task({ title: 'Beta' });
    const c = await task({ title: 'Gamma' });
    await amended(a, { startsAfter: [b] });
    await amended(b, { startsAfter: [c] });
    refused(await amend(ann, c, { startsAfter: [a] }), 409, 'This would make a loop: Gamma → Alpha → Beta → Gamma');
    refused(await amend(ann, a, { startsAfter: [a] }), 409, 'This would make a loop: Alpha → Alpha');
  });

  test('a loop through a held, uncleaned task is refused without naming it ("a task you cannot see")', async () => {
    const a = await task({ title: 'Alpha' });
    const h = await task({ title: 'Secret pipe' });
    const b = await task({ title: 'Beta' });
    await link(a, h);
    await link(h, b);
    const caseId = uuidv7();
    await t.pool.query(
      `INSERT INTO quarantine_cases (id, project_id, item_kind, item_id, reason, marked_length, state, waiting_for_key, reported_at)
       VALUES ($1, $2, 'task', $3, 'Reported', 8, 'held', true, now())`,
      [caseId, projectId, h],
    );
    await t.pool.query(`UPDATE tasks SET held_case_id = $2 WHERE id = $1`, [h, caseId]);
    const r = await amend(ann, b, { startsAfter: [a] });
    refused(r, 409, `This would make a loop: Beta → Alpha → ${UNSEEN} → Beta`);
    assert.doesNotMatch(JSON.stringify(r.body), /Secret/);
    const shown = await page(a);
    assert.deepEqual(shown.task.startsAfter, [], 'the held task is never listed');
    assert.doesNotMatch(JSON.stringify(shown), /Secret/);
    // A replacement list from someone who cannot see the held link keeps it.
    await amended(a, { startsAfter: [b] });
    const kept = (await t.pool.query(`SELECT after_task_id AS id FROM task_start_links WHERE task_id = $1`, [a])).rows.map((x) => x.id).sort();
    assert.deepEqual(kept, [h, b].sort());
  });

  test('a new link to a held, uncleaned task is refused like an unknown one', async () => {
    const h = await task({ title: 'Secret pipe' });
    const a = await task({ title: 'Alpha' });
    const p = await propose({ startsAfter: [h] });
    assert.equal(p.status, 201, JSON.stringify(p.body));
    const caseId = uuidv7();
    await t.pool.query(
      `INSERT INTO quarantine_cases (id, project_id, item_kind, item_id, reason, marked_length, state, waiting_for_key, reported_at)
       VALUES ($1, $2, 'task', $3, 'Reported', 8, 'held', true, now())`,
      [caseId, projectId, h],
    );
    await t.pool.query(`UPDATE tasks SET held_case_id = $2 WHERE id = $1`, [h, caseId]);
    // Sent by the authoriser, it is refused; the proposer's stored link alone is dropped (see the next test).
    const auth = await owner.request('POST', `/proposals/${p.body.proposal.id}/authorise`, { assigneeId: ids.ann, dueOn: '2026-11-27', startsAfter: [h] });
    refused(auth, 400, 'A task can only start after another task of the same project.');
    assert.doesNotMatch(JSON.stringify(auth.body), /Secret/);
    refused(await amend(ann, a, { startsAfter: [h] }), 400, 'A task can only start after another task of the same project.');
    assert.equal(Number((await t.pool.query(`SELECT count(*) FROM task_start_links`)).rows[0].count), 0);
  });

  const hold = async (taskId: string) => {
    const caseId = uuidv7();
    await t.pool.query(
      `INSERT INTO quarantine_cases (id, project_id, item_kind, item_id, reason, marked_length, state, waiting_for_key, reported_at)
       VALUES ($1, $2, 'task', $3, 'Reported', 8, 'held', true, now())`,
      [caseId, projectId, taskId],
    );
    await t.pool.query(`UPDATE tasks SET held_case_id = $2 WHERE id = $1`, [taskId, caseId]);
  };

  test('a proposal whose linked task is then held is listed and authorised without it', async () => {
    const h = await task({ title: 'Secret pipe' });
    const a = await task({ title: 'Alpha' });
    const elsewhere = await task({ title: 'Other site survey', project: otherId });
    const p = await propose({ startsAfter: [h, a, elsewhere, uuidv7()] });
    assert.equal(p.status, 201, JSON.stringify(p.body));
    await hold(h);
    const list = (await owner.request('GET', `/projects/${projectId}/proposals`)).body.proposals;
    const listed = list.find((x: { id: string }) => x.id === p.body.proposal.id);
    assert.deepEqual(listed.startsAfter, [a], 'only the live tasks of this project');
    assert.doesNotMatch(JSON.stringify(list), new RegExp(`${h}|${elsewhere}`));
    // The Authorise form sends what it shows; authorising succeeds with the remaining link.
    const r = await owner.request('POST', `/proposals/${p.body.proposal.id}/authorise`, { assigneeId: ids.ann, dueOn: '2026-11-27', startsAfter: listed.startsAfter });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.deepEqual((await page(r.body.record.id)).task.startsAfter, [{ id: a, title: 'Alpha', state: 'open' }]);
    // Without links in the authorise terms, the proposer's are used, the ones no longer live (or never this project's) dropped.
    const q = await propose({ text: 'Lay the slab', startsAfter: [h, a, elsewhere] });
    const s2 = await owner.request('POST', `/proposals/${q.body.proposal.id}/authorise`, { assigneeId: ids.ann, dueOn: '2026-11-27' });
    assert.equal(s2.status, 201, JSON.stringify(s2.body));
    const stored = (await t.pool.query(`SELECT after_task_id AS id FROM task_start_links WHERE task_id = $1`, [s2.body.record.id])).rows.map((x) => x.id);
    assert.deepEqual(stored, [a]);
  });

  test('a Deleted task that is also held is never listed or named by its id; a replacement list keeps the link', async () => {
    const a = await task({ title: 'Alpha' });
    const d = await task({ title: 'Secret pipe' });
    const b = await task({ title: 'Beta' });
    await amended(a, { startsAfter: [d] });
    await t.pool.query(`UPDATE tasks SET deleted_at = now(), deleted_by = $2, delete_reason = 'Entered in error' WHERE id = $1`, [d, ids.pm]);
    await hold(d);
    const shown = await page(a);
    assert.deepEqual(shown.task.startsAfter, [], 'not listed, as any held target');
    const entry = shown.history.find((h: { kind: string; detail: { startsAfter?: unknown } | null }) => h.kind === 'amended' && h.detail?.startsAfter);
    assert.deepEqual(entry.detail.startsAfter, { added: [{ id: null, title: UNSEEN }], removed: [] });
    assert.doesNotMatch(JSON.stringify(shown), new RegExp(d));
    assert.doesNotMatch(JSON.stringify(shown), /Secret/);
    // Someone who cannot see it replaces the list: the link stays.
    await amended(a, { startsAfter: [b] });
    const kept = (await t.pool.query(`SELECT after_task_id AS id FROM task_start_links WHERE task_id = $1`, [a])).rows.map((x) => x.id).sort();
    assert.deepEqual(kept, [d, b].sort());
  });

  test('a link to a Cancelled task shows state cancelled on the task page', async () => {
    const a = await task({ title: 'Alpha' });
    const c = await task({ title: 'Gamma', status: 'cancelled' });
    const d = await task({ title: 'Delta' });
    await amended(a, { startsAfter: [c, d] });
    await t.pool.query(`UPDATE tasks SET deleted_at = now(), deleted_by = $2, delete_reason = 'Entered in error' WHERE id = $1`, [d, ids.pm]);
    assert.equal(Number((await t.pool.query(`SELECT count(*) FROM task_start_links WHERE task_id = $1`, [a])).rows[0].count), 2, 'deleting keeps the link');
    const shown = (await page(a)).task.startsAfter as LinkView[];
    assert.deepEqual(shown.find((x) => x.id === c), { id: c, title: 'Gamma', state: 'cancelled' });
    const deleted = shown.find((x) => x.state === 'deleted');
    assert.ok(deleted, JSON.stringify(shown));
    assert.notEqual(deleted.title, 'Delta', 'a Deleted task is not named');
  });

  test('deadline review to a date before the planned start clears the start and records it', async () => {
    const a = await task({ due: '2026-11-20', start: '2026-11-16' });
    const deferred = await pm.request('POST', `/projects/${projectId}/transition`, { to: 'deferred', reason: 'Funding paused' });
    assert.equal(deferred.status, 200, JSON.stringify(deferred.body));
    const sub = await pm.request('POST', `/projects/${projectId}/deadline-review`, { tasks: [{ taskId: a, dueOn: '2026-11-12' }] });
    assert.equal(sub.status, 201, JSON.stringify(sub.body));
    t.clock.advanceSeconds(60);
    const ok = await owner.request('POST', `/changes/${sub.body.requests[0].requestId}/approve`, { version: 1 });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(await plannedStartOf(a), null);
    const detail = (await t.pool.query(`SELECT detail FROM task_events WHERE task_id = $1 AND kind = 'deadline_reviewed'`, [a])).rows[0].detail;
    assert.deepEqual(detail, { dueOn: { from: '2026-11-20', to: '2026-11-12' }, plannedStart: { from: '2026-11-16', to: null } });

    const b = await task({ due: '2026-11-20', start: '2026-11-16', title: 'Kept' });
    await t.pool.query(`UPDATE tasks SET deadline_review_required = true WHERE id = $1`, [b]);
    const later = await pm.request('POST', `/projects/${projectId}/deadline-review`, { tasks: [{ taskId: b, dueOn: '2026-11-27' }] });
    t.clock.advanceSeconds(60);
    assert.equal((await owner.request('POST', `/changes/${later.body.requests[0].requestId}/approve`, { version: 1 })).status, 200);
    assert.equal(await plannedStartOf(b), '2026-11-16', 'a later date keeps the start');
  });

  test('the follow-up link is unchanged', async () => {
    const x = await task({ title: 'Old try', status: 'cancelled' });
    const f = await ann.request('POST', `/records/tasks/${x}/follow-up`, { text: 'Try again' });
    assert.equal(f.status, 201, JSON.stringify(f.body));
    const r = await owner.request('POST', `/proposals/${f.body.proposal.id}/authorise`, { assigneeId: ids.ann, dueOn: '2026-11-27' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const made = (await page(r.body.record.id)).task;
    assert.deepEqual(made.follows, { id: x, title: 'Old try' });
    assert.deepEqual(made.startsAfter, [], 'a follow-up is not a "starts after" link');
    assert.deepEqual((await page(x)).task.followedBy, { id: made.id, title: 'Try again' });
    assert.equal(Number((await t.pool.query(`SELECT count(*) FROM task_start_links`)).rows[0].count), 0);
  });

  test('the tasks CSV has planned start after status', async () => {
    await t.pool.query(`UPDATE access_settings SET project_exports_allowed = true`);
    await task({ title: 'Alpha', due: '2026-11-20', start: '2026-11-16' });
    await task({ title: 'Beta', due: '2026-11-21' });
    const r = await pm.raw('GET', `/projects/${projectId}/export?kind=tasks`);
    assert.equal(r.status, 200, r.text);
    const lines = r.text.split('\r\n').filter((l) => l !== '' && !l.startsWith('# '));
    const header = lines[0].split(',');
    assert.equal(header[header.indexOf('status') + 1], 'planned start');
    const col = header.indexOf('planned start');
    const alpha = lines.find((l) => l.includes('Alpha'))!.split(',');
    const beta = lines.find((l) => l.includes('Beta'))!.split(',');
    assert.deepEqual([alpha[col], alpha[col + 1]], ['2026-11-16', '2026-11-20']);
    assert.deepEqual([beta[col], beta[col + 1]], ['', '2026-11-21']);
  });
});
