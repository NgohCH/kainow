import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedUser } from '../testing/projects';

describe('GET /admin/health (M8)', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let admin: Client;
  let member: Client;

  beforeEach(async () => {
    t = await startTestApp();
    await seedUser(t.pool, 'health-admin@example.org', 'enterprise_administrator');
    await seedUser(t.pool, 'health-member@example.org');
    admin = await t.signIn('health-admin@example.org');
    member = await t.signIn('health-member@example.org');
  });
  afterEach(async () => {
    await t?.close();
  });

  test('anyone not signed in and a member are refused; the public /health stays minimal', async () => {
    assert.equal((await t.anonymous('GET', '/admin/health')).status, 401);
    assert.equal((await member.request('GET', '/admin/health')).status, 403);
    const pub = await t.anonymous('GET', '/health');
    assert.equal(pub.status, 200);
    assert.deepEqual(pub.body, { status: 'ok', database: 'up' });
  });

  test('an Enterprise Administrator gets the detail: version, migrations, protective mode and every monitoring sign', async () => {
    const now = t.clock.now();
    await t.pool.query(`INSERT INTO worker_heartbeats (id, version, started_at, beat_at) VALUES ('host-a:1', '0.1.0', $1, $1)`, [now]);
    const ok = await admin.request('GET', '/admin/health');
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.status, 'ok');
    assert.equal(ok.body.database, 'up');
    assert.equal(ok.body.migrations.current, true);
    assert.equal(ok.body.migrations.applied, ok.body.migrations.code);
    assert.deepEqual(ok.body.protective, { on: false, reason: null });
    assert.deepEqual(Object.keys(ok.body).sort(), ['at', 'database', 'email', 'jobs', 'migrations', 'problems', 'protective', 'status', 'storage', 'version', 'worker']);
    assert.equal(ok.body.worker.stale, false);
    assert.deepEqual(ok.body.problems, []);

    // The worker stops and an email waits: attention, with the signs named.
    await t.pool.query(`UPDATE worker_heartbeats SET beat_at = $1`, [new Date(now.getTime() - 6 * 60_000)]);
    await t.pool.query(
      `INSERT INTO email_outbox (id, to_address, subject, text_body, kind, initiated_by, status, created_at)
       VALUES (gen_random_uuid(), 'someone@example.org', 'Private subject', 'Body', 'test', 'system', 'queued', $1)`,
      [new Date(now.getTime() - 45 * 60_000)],
    );
    const bad = await admin.request('GET', '/admin/health');
    assert.equal(bad.body.status, 'attention');
    assert.deepEqual(bad.body.problems, ['worker_stale', 'email_late']);
    assert.equal(bad.body.email.unsent, 1);
    // Counts and times only: never an address or a subject.
    const text = JSON.stringify(bad.body);
    assert.ok(!text.includes('someone@example.org') && !text.includes('Private subject'), text);

    // The Operations page carries the same signs.
    const ops = await admin.request('GET', '/admin/operations');
    assert.deepEqual(ops.body.health.monitor.problems, ['worker_stale', 'email_late']);
  });
});
