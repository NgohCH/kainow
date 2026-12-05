import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from '../common/uuid7';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedUser, seedWorkingProject } from '../testing/projects';

const RANGE = 'An estimate must be more than 0 and at most 9999 hours.';

describe('Effort estimates (D160)', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let pm: Client;
  let projectId: string;
  let pmId: string;

  beforeEach(async () => {
    t = await startTestApp();
    pmId = await seedUser(t.pool, 'pm@example.org');
    projectId = await seedWorkingProject(t.pool, pmId);
    pm = await t.signIn('pm@example.org');
  });
  afterEach(async () => {
    await t?.close();
  });

  const propose = (over: object = {}) => pm.request('POST', `/projects/${projectId}/proposals`, { kind: 'action', text: 'Survey the quay', ...over });
  const authorise = (id: string, over: object = {}) => pm.request('POST', `/proposals/${id}/authorise`, { assigneeId: pmId, dueOn: '2026-11-30', ...over });
  const task = async (id: string) => (await pm.request('GET', `/records/tasks/${id}`)).body;

  test('an estimate proposed and authorised is on the task, as a number, in every reader', async () => {
    const p = await propose({ effortHours: 12 });
    assert.equal(p.status, 201, JSON.stringify(p.body));
    const listed = (await pm.request('GET', `/projects/${projectId}/proposals`)).body.proposals;
    assert.equal(listed[0].effortHours, 12);
    const a = await authorise(p.body.proposal.id);
    assert.equal(a.status, 201, JSON.stringify(a.body));
    const one = await task(a.body.record.id);
    assert.equal(one.task.effortHours, 12);
    assert.equal(one.hoursPerDay, 8);
    const all = (await pm.request('GET', `/projects/${projectId}/records`)).body;
    assert.equal(all.tasks.find((x: { id: string }) => x.id === a.body.record.id).effortHours, 12);
    assert.equal(all.hoursPerDay, 8);
    const sched = (await pm.request('GET', `/projects/${projectId}/schedule`)).body;
    assert.equal(sched.rows.find((x: { id: string }) => x.id === a.body.record.id).effortHours, 12);
  });

  test('a task without an estimate has effortHours null', async () => {
    const a = await authorise((await propose()).body.proposal.id);
    assert.equal((await task(a.body.record.id)).task.effortHours, null);
  });

  test("the authoriser's estimate overrides the proposer's, and null removes it", async () => {
    const over = await authorise((await propose({ effortHours: 12 })).body.proposal.id, { effortHours: 20.5 });
    assert.equal((await task(over.body.record.id)).task.effortHours, 20.5);
    const none = await authorise((await propose({ effortHours: 12 })).body.proposal.id, { effortHours: null });
    assert.equal((await task(none.body.record.id)).task.effortHours, null);
  });

  test('a subtask keeps its estimate', async () => {
    const a = await authorise((await propose({ effortHours: 4 })).body.proposal.id, {
      subtasks: [{ title: 'Part', assigneeId: pmId, dueOn: '2026-11-25', effortHours: 6 }, { title: 'Other part', assigneeId: pmId, dueOn: '2026-11-26' }],
    });
    assert.equal(a.status, 201, JSON.stringify(a.body));
    assert.equal((await task(a.body.record.subtaskIds[0])).task.effortHours, 6);
    assert.equal((await task(a.body.record.subtaskIds[1])).task.effortHours, null);
  });

  test('an estimate of 0, over 9999, or not a number is refused at propose, authorise and for a subtask', async () => {
    for (const bad of [0, -2, 10000, 'abc']) {
      const r = await propose({ effortHours: bad });
      assert.equal(r.status, 400, JSON.stringify(bad));
      assert.equal(r.body.message, RANGE);
    }
    const p = await propose();
    const a = await authorise(p.body.proposal.id, { effortHours: 0 });
    assert.equal(a.status, 400, JSON.stringify(a.body));
    assert.equal(a.body.message, RANGE);
    const s = await authorise(p.body.proposal.id, { subtasks: [{ title: 'Part', assigneeId: pmId, dueOn: '2026-11-25', effortHours: 0 }] });
    assert.equal(s.status, 400, JSON.stringify(s.body));
    assert.equal(s.body.message, RANGE);
  });

  test('only a task can carry an estimate, and not on a parent project', async () => {
    const d = await propose({ kind: 'decision', effortHours: 3 });
    assert.equal(d.status, 400, JSON.stringify(d.body));
    assert.equal(d.body.message, 'Only a task can have an estimate.');
    await t.pool.query(`UPDATE projects SET is_parent = true WHERE id = $1`, [projectId]);
    const r = await propose({ effortHours: 3 });
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.equal(r.body.message, "A parent project's shared items cannot have an estimate.");
  });

  test('authorising a decision with an estimate is refused', async () => {
    const p = await propose({ kind: 'decision' });
    const r = await authorise(p.body.proposal.id, { effortHours: 3 });
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.equal(r.body.message, 'Only a task can have an estimate.');
  });

  describe('amend_task and the estimate', () => {
    const make = async (effort: number | null = 12, over: { parent?: string | null; depth?: number } = {}) => {
      const id = uuidv7();
      await t.pool.query(
        `INSERT INTO tasks (id, project_id, parent_id, depth, title, assignee_id, due_on, status, authorised_by, authorised_at, effort_hours)
         VALUES ($1, $2, $3, $4, 'Task', $5, '2026-11-20', 'not_started', $5, now(), $6)`,
        [id, projectId, over.parent ?? null, over.depth ?? 0, pmId, effort],
      );
      return id;
    };
    const amend = (id: string, terms: object, approve = false) =>
      pm.request('POST', `/projects/${projectId}/changes`, { kind: 'amend_task', targetKind: 'task', targetId: id, terms, approve });
    const stored = async (id: string) => (await t.pool.query(`SELECT effort_hours::text AS e FROM tasks WHERE id = $1`, [id])).rows[0].e as string | null;

    test('an approved change moves the estimate, and the history says from and to', async () => {
      const id = await make(12);
      const r = await amend(id, { effortHours: 16, reason: 'Scope grew' }, true);
      assert.equal(r.status, 201, JSON.stringify(r.body));
      assert.equal(await stored(id), '16.00');
      const history = (await task(id)).history;
      assert.deepEqual(history.find((h: { kind: string }) => h.kind === 'amended').detail, { effortHours: { from: 12, to: 16 } });
    });

    test('null removes the estimate; a first estimate is from null', async () => {
      const id = await make(12);
      assert.equal((await amend(id, { effortHours: null, reason: 'Unknown now' }, true)).status, 201);
      assert.equal(await stored(id), null);
      assert.equal((await amend(id, { effortHours: 5, reason: 'Known again' }, true)).status, 201);
      const detail = (await task(id)).history.filter((h: { kind: string }) => h.kind === 'amended').map((h: { detail: unknown }) => h.detail);
      assert.deepEqual(detail, [{ effortHours: { from: 12, to: null } }, { effortHours: { from: null, to: 5 } }]);
    });

    test('0, a negative, too large, or not a number is refused', async () => {
      const id = await make(12);
      for (const bad of [0, -1, 10000, 'abc', '12']) {
        const r = await amend(id, { effortHours: bad, reason: 'x' });
        assert.equal(r.status, 400, JSON.stringify(bad));
        assert.equal(r.body.message, RANGE);
      }
    });

    test('the same estimate is not a change', async () => {
      const id = await make(12);
      const r = await amend(id, { effortHours: 12, reason: 'x' });
      assert.equal(r.status, 409, JSON.stringify(r.body));
    });

    test('a new subtask carries its estimate', async () => {
      const id = await make(12);
      const r = await amend(id, { addSubtask: { title: 'Extra', assigneeId: pmId, dueOn: '2026-11-25', effortHours: 3.5 }, reason: 'More work' }, true);
      assert.equal(r.status, 201, JSON.stringify(r.body));
      const sub = (await t.pool.query(`SELECT effort_hours::text AS e FROM tasks WHERE parent_id = $1`, [id])).rows[0];
      assert.equal(sub.e, '3.50');
      const bad = await amend(id, { addSubtask: { title: 'Extra', assigneeId: pmId, dueOn: '2026-11-25', effortHours: 0 }, reason: 'x' });
      assert.equal(bad.status, 400, JSON.stringify(bad.body));
    });
  });
});
