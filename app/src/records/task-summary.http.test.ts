import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from '../common/uuid7';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedUser, seedWorkingProject } from '../testing/projects';

describe('Task summary (milestones)', { skip: SKIP_NO_DB }, () => {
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

  const task = async (title: string, dueOn: string, over: { milestone?: boolean; status?: string; deleted?: boolean } = {}) => {
    const id = uuidv7();
    await t.pool.query(
      `INSERT INTO tasks (id, project_id, parent_id, depth, title, assignee_id, due_on, status, authorised_by, authorised_at, is_milestone, deleted_at, deleted_by, delete_reason)
       VALUES ($1, $2, NULL, 0, $3, $4, $5, $6, $4, now(), $7, $8, $9, $10)`,
      [id, projectId, title, pmId, dueOn, over.status ?? 'not_started', over.milestone === true, over.deleted ? new Date() : null, over.deleted ? pmId : null, over.deleted ? 'Removed' : null],
    );
    return id;
  };

  test('task-summary gives the next milestone and the missed count', async () => {
    const next = await task('Go live', '2026-11-13', { milestone: true });
    await task('Later one', '2026-11-27', { milestone: true });
    await task('Missed one', '2026-11-02', { milestone: true });
    await task('Done one', '2026-11-03', { milestone: true, status: 'completed' });
    await task('Gone one', '2026-11-04', { milestone: true, deleted: true });
    await task('Ordinary late task', '2026-11-04');
    const r = await pm.request('GET', `/projects/${projectId}/task-summary`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.milestones, { next: { id: next, title: 'Go live', dueOn: '2026-11-13', workingDaysAway: 4 }, missed: 1 });
    assert.equal(r.body.hoursPerDay, 8);
    assert.deepEqual(r.body.effort, { openHours: 0, doneHours: 0, withoutEstimate: 0, byPerson: [] });
  });

  test('with no milestones the next one is null and none are missed', async () => {
    await task('Ordinary', '2026-11-20');
    const r = await pm.request('GET', `/projects/${projectId}/task-summary`);
    assert.deepEqual(r.body.milestones, { next: null, missed: 0 });
  });

  test('someone outside the project cannot read it', async () => {
    await seedUser(t.pool, 'outsider@example.org');
    const other = await t.signIn('outsider@example.org');
    const r = await other.request('GET', `/projects/${projectId}/task-summary`);
    assert.ok(r.status === 403 || r.status === 404, String(r.status));
  });
});
