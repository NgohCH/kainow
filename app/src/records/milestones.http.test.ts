import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from '../common/uuid7';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedUser, seedWorkingProject } from '../testing/projects';

describe('Milestones (D159)', { skip: SKIP_NO_DB }, () => {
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

  const propose = (over: object = {}) => pm.request('POST', `/projects/${projectId}/proposals`, { kind: 'action', text: 'Go live', ...over });
  const authorise = (id: string, over: object = {}) => pm.request('POST', `/proposals/${id}/authorise`, { assigneeId: pmId, dueOn: '2026-11-30', ...over });

  test('proposing an action with isMilestone and authorising it makes a milestone task', async () => {
    const p = await propose({ isMilestone: true });
    assert.equal(p.status, 201, JSON.stringify(p.body));
    const listed = (await pm.request('GET', `/projects/${projectId}/proposals`)).body.proposals;
    assert.equal(listed[0].isMilestone, true);
    const a = await authorise(p.body.proposal.id);
    assert.equal(a.status, 201, JSON.stringify(a.body));
    const task = (await pm.request('GET', `/records/tasks/${a.body.record.id}`)).body.task;
    assert.equal(task.isMilestone, true);
    const all = (await pm.request('GET', `/projects/${projectId}/records`)).body.tasks;
    assert.equal(all.find((x: { id: string }) => x.id === a.body.record.id).isMilestone, true);
  });

  test('a milestone proposal with a planned start is refused', async () => {
    const r = await propose({ isMilestone: true, plannedStart: '2026-11-20' });
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.equal(r.body.message, 'Milestones have no planned start');
  });

  test('a milestone proposal is refused for a decision', async () => {
    const r = await propose({ kind: 'decision', isMilestone: true });
    assert.equal(r.status, 400, JSON.stringify(r.body));
  });

  test('authorising a milestone with subtasks is refused', async () => {
    const p = await propose({ isMilestone: true });
    const r = await authorise(p.body.proposal.id, { subtasks: [{ title: 'Part', assigneeId: pmId, dueOn: '2026-11-25' }] });
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.equal(r.body.message, 'A milestone has no subtasks. Make it an ordinary task first.');
  });

  const NO_SUBTASKS = 'A milestone has no subtasks. Make it an ordinary task first.';
  const NO_START = 'Milestones have no planned start';
  const NOT_ON_PARENT = "A parent project's shared items cannot be milestones.";
  const CHOOSE = 'Choose whether this is a milestone.';

  test("a parent project's shared items cannot be milestones, at propose or at authorise", async () => {
    await t.pool.query(`UPDATE projects SET is_parent = true WHERE id = $1`, [projectId]);
    const r = await propose({ isMilestone: true });
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.equal(r.body.message, NOT_ON_PARENT);
    const p = await propose();
    assert.equal(p.status, 201, JSON.stringify(p.body));
    const a = await authorise(p.body.proposal.id, { isMilestone: true });
    assert.equal(a.status, 400, JSON.stringify(a.body));
    assert.equal(a.body.message, NOT_ON_PARENT);
  });

  test("the authoriser's isMilestone overrides the proposer's, both ways", async () => {
    const off = await authorise((await propose({ isMilestone: true })).body.proposal.id, { isMilestone: false });
    assert.equal(off.status, 201, JSON.stringify(off.body));
    assert.equal((await pm.request('GET', `/records/tasks/${off.body.record.id}`)).body.task.isMilestone, false);
    const on = await authorise((await propose()).body.proposal.id, { isMilestone: true });
    assert.equal(on.status, 201, JSON.stringify(on.body));
    assert.equal((await pm.request('GET', `/records/tasks/${on.body.record.id}`)).body.task.isMilestone, true);
  });

  test('authorising a milestone with a planned start given by the authoriser is refused', async () => {
    const p = await propose({ isMilestone: true });
    const r = await authorise(p.body.proposal.id, { plannedStart: '2026-11-20' });
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.equal(r.body.message, NO_START);
  });

  test('a non-boolean isMilestone is refused at propose, authorise and amend', async () => {
    const r = await propose({ isMilestone: 'yes' });
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.equal(r.body.message, CHOOSE);
    const p = await propose();
    const a = await authorise(p.body.proposal.id, { isMilestone: 'yes' });
    assert.equal(a.status, 400, JSON.stringify(a.body));
    assert.equal(a.body.message, CHOOSE);
  });

  describe('amend_task and the milestone mark', () => {
    const task = async (over: { parent?: string | null; depth?: number; plannedStart?: string | null; milestone?: boolean } = {}) => {
      const id = uuidv7();
      await t.pool.query(
        `INSERT INTO tasks (id, project_id, parent_id, depth, title, assignee_id, due_on, status, authorised_by, authorised_at, planned_start, is_milestone)
         VALUES ($1, $2, $3, $4, 'Task', $5, '2026-11-20', 'not_started', $5, now(), $6, $7)`,
        [id, projectId, over.parent ?? null, over.depth ?? 0, pmId, over.plannedStart ?? null, over.milestone === true],
      );
      return id;
    };
    const amend = (id: string, terms: object, approve = false) =>
      pm.request('POST', `/projects/${projectId}/changes`, { kind: 'amend_task', targetKind: 'task', targetId: id, terms, approve });
    const mark = async (id: string) => (await t.pool.query(`SELECT is_milestone AS m, planned_start::text AS s FROM tasks WHERE id = $1`, [id])).rows[0];

    test('milestone:true on a top-level task without subtasks is approved and marks it', async () => {
      const id = await task();
      const r = await amend(id, { milestone: true, reason: 'This is the go-live' }, true);
      assert.equal(r.status, 201, JSON.stringify(r.body));
      assert.equal((await mark(id)).m, true);
      const history = (await pm.request('GET', `/records/tasks/${id}`)).body.history;
      assert.deepEqual(history.find((h: { kind: string }) => h.kind === 'amended').detail, { milestone: { from: false, to: true } });
    });

    test('a non-boolean milestone term is refused', async () => {
      const m = await amend(await task(), { milestone: 'yes', reason: 'x' });
      assert.equal(m.status, 400, JSON.stringify(m.body));
      assert.equal(m.body.message, CHOOSE);
    });

    test('milestone:false removes the mark', async () => {
      const id = await task({ milestone: true });
      const r = await amend(id, { milestone: false, reason: 'Not a milestone after all' }, true);
      assert.equal(r.status, 201, JSON.stringify(r.body));
      assert.equal((await mark(id)).m, false);
    });

    test('milestone:true on a task with subtasks is refused', async () => {
      const id = await task();
      await task({ parent: id, depth: 1 });
      const r = await amend(id, { milestone: true, reason: 'x' }, true);
      assert.equal(r.status, 409, JSON.stringify(r.body));
      assert.equal(r.body.message, NO_SUBTASKS);
    });

    test('milestone:true on a subtask is refused', async () => {
      const id = await task();
      const sub = await task({ parent: id, depth: 1 });
      const r = await amend(sub, { milestone: true, reason: 'x' }, true);
      assert.equal(r.status, 409, JSON.stringify(r.body));
      assert.equal(r.body.message, 'A subtask cannot be a milestone.');
    });

    test('milestone:true on a task with a planned start is refused unless plannedStart:null is in the same change', async () => {
      const id = await task({ plannedStart: '2026-11-10' });
      const refused = await amend(id, { milestone: true, reason: 'x' }, true);
      assert.equal(refused.status, 409, JSON.stringify(refused.body));
      assert.equal(refused.body.message, NO_START);
      const ok = await amend(id, { milestone: true, plannedStart: null, reason: 'x' }, true);
      assert.equal(ok.status, 201, JSON.stringify(ok.body));
      const m = await mark(id);
      assert.equal(m.m, true);
      assert.equal(m.s, null);
    });

    test('addSubtask on a milestone is refused', async () => {
      const id = await task({ milestone: true });
      const r = await amend(id, { addSubtask: { title: 'Part', assigneeId: pmId, dueOn: '2026-11-18' }, reason: 'x' }, true);
      assert.equal(r.status, 409, JSON.stringify(r.body));
      assert.equal(r.body.message, NO_SUBTASKS);
    });

    test('plannedStart on a milestone is refused', async () => {
      const id = await task({ milestone: true });
      const r = await amend(id, { plannedStart: '2026-11-10', reason: 'x' }, true);
      assert.equal(r.status, 409, JSON.stringify(r.body));
      assert.equal(r.body.message, NO_START);
    });

    test('a shared copy from the parent project cannot become a milestone', async () => {
      const parent = await seedWorkingProject(t.pool, pmId);
      await t.pool.query(`UPDATE projects SET is_parent = true WHERE id = $1`, [parent]);
      const item = uuidv7();
      await t.pool.query(
        `INSERT INTO shared_items (id, parent_id, title, due_on, planned_start, authorised_by, authorised_at) VALUES ($1, $2, 'Shared', '2026-11-20', NULL, $3, now())`,
        [item, parent, pmId],
      );
      const copy = uuidv7();
      await t.pool.query(
        `INSERT INTO tasks (id, project_id, parent_id, depth, title, assignee_id, due_on, status, authorised_by, authorised_at, shared_item_id)
         VALUES ($1, $2, NULL, 0, 'Shared', $3, '2026-11-20', 'not_started', $3, now(), $4)`,
        [copy, projectId, pmId, item],
      );
      const r = await amend(copy, { milestone: true, reason: 'x' }, true);
      assert.equal(r.status, 409, JSON.stringify(r.body));
      assert.equal(r.body.message, "A shared task from the parent project can't be a milestone.");
      assert.equal((await mark(copy)).m, false);
    });
  });
});
