import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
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
});
