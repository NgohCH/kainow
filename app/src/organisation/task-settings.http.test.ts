import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedProject, seedUser } from '../testing/projects';

const URL = '/admin/task-settings';

describe('task settings (C129, C130)', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let admin: Client;
  let pm: Client;

  beforeEach(async () => {
    t = await startTestApp();
    await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    const pmId = await seedUser(t.pool, 'pm@example.org');
    await seedProject(t.pool, { name: 'Harbour', status: 'active', members: [{ userId: pmId, role: 'pm' }] });
    admin = await t.signIn('admin@example.org');
    pm = await t.signIn('pm@example.org');
  });
  afterEach(async () => {
    await t?.close();
  });

  const put = (b: Record<string, unknown>, reason: unknown = 'Our working day is shorter') => admin.request('PUT', URL, { ...b, reason });

  test('the Enterprise Administrator reads the settings, defaults and bounds', async () => {
    const r = await admin.request('GET', URL);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.settings, { hoursPerDay: 8, importMaxRows: 500 });
    assert.deepEqual(r.body.defaults, { hoursPerDay: 8, importMaxRows: 500 });
    assert.deepEqual(r.body.bounds, { hoursPerDay: { min: 1, max: 24 }, importMaxRows: { min: 1, max: 2000 } });
    assert.deepEqual(r.body.changes, []);
  });

  test('a Project Manager and an anonymous caller are refused', async () => {
    assert.equal((await pm.request('GET', URL)).status, 403);
    assert.equal((await pm.request('PUT', URL, { hoursPerDay: 7.5, importMaxRows: 500, reason: 'x' })).status, 403);
    assert.equal((await t.anonymous('GET', URL)).status, 401);
  });

  test('a change needs a reason, is stored as a number, audited, and listed', async () => {
    for (const reason of [null, '', '   ', 'x'.repeat(1001)]) assert.equal((await put({ hoursPerDay: 7.5, importMaxRows: 500 }, reason)).status, 400);
    const r = await put({ hoursPerDay: 7.5, importMaxRows: 300 });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.settings, { hoursPerDay: 7.5, importMaxRows: 300 });
    assert.equal(typeof r.body.settings.hoursPerDay, 'number');
    assert.equal(r.body.changes.length, 1);
    assert.equal(r.body.changes[0].reason, 'Our working day is shorter');
    assert.deepEqual(r.body.changes[0].previous, { hoursPerDay: 8, importMaxRows: 500 });
    const audit = (await t.pool.query(`SELECT detail FROM audit_events WHERE action = 'task_settings.changed'`)).rows;
    assert.equal(audit.length, 1);
    assert.deepEqual(audit[0].detail.fields, ['hoursPerDay', 'importMaxRows']);
    assert.equal(audit[0].detail.reason, 'Our working day is shorter');
  });

  test('values outside their bounds, or not whole or numeric, are refused', async () => {
    for (const b of [
      { hoursPerDay: 25, importMaxRows: 500 }, { hoursPerDay: 0.5, importMaxRows: 500 }, { hoursPerDay: '8', importMaxRows: 500 },
      { hoursPerDay: 7.555, importMaxRows: 500 }, { hoursPerDay: 8, importMaxRows: 0 }, { hoursPerDay: 8, importMaxRows: 2001 }, { hoursPerDay: 8, importMaxRows: 10.5 },
      { hoursPerDay: 8 }, {},
    ]) {
      const r = await put(b);
      assert.equal(r.status, 400, JSON.stringify(b));
    }
    assert.deepEqual((await admin.request('GET', URL)).body.settings, { hoursPerDay: 8, importMaxRows: 500 });
  });

  test('the new day length is what a project reports', async () => {
    const projectId = (await t.pool.query(`SELECT id FROM projects LIMIT 1`)).rows[0].id;
    assert.equal((await pm.request('GET', `/projects/${projectId}/task-summary`)).body.hoursPerDay, 8);
    assert.equal((await put({ hoursPerDay: 7.5, importMaxRows: 500 })).status, 200);
    assert.equal((await pm.request('GET', `/projects/${projectId}/task-summary`)).body.hoursPerDay, 7.5);
    assert.equal((await pm.request('GET', `/projects/${projectId}/records`)).body.hoursPerDay, 7.5);
  });
});
