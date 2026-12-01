import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { Pool } from 'pg';
import { uuidv7 } from '../common/uuid7';
import { loadDatabaseConfig } from '../config';
import { runMigrations } from '../db/migrate';
import { SKIP_NO_DB, resetPublicSchema, testDatabaseUrl } from '../testing/db';
import { seedUser } from '../testing/projects';
import { workerTick } from '../worker/heartbeat';
import { MONITOR_TEXT, alertKind, beat, monitorView, runMonitorAlerts } from './monitor';

const migrationsDir = loadDatabaseConfig({ DATABASE_URL: 'x' }).migrationsDir;
const NOW = new Date('2026-12-01T04:00:00Z');
const MIN = 60_000;
const H = 60 * MIN;
const ago = (ms: number): Date => new Date(NOW.getTime() - ms);
const GB = 1024 ** 3;

describe('monitoring (M8)', { skip: SKIP_NO_DB }, () => {
  let pool: Pool;
  let a1: string;
  let a2: string;
  before(async () => {
    pool = new Pool({ connectionString: testDatabaseUrl() });
    await resetPublicSchema(pool);
    await runMigrations(pool, migrationsDir);
    a1 = await seedUser(pool, 'monitor-a1@example.org', 'enterprise_administrator');
    a2 = await seedUser(pool, 'monitor-a2@example.org', 'enterprise_administrator');
  });
  after(async () => {
    await pool.query(`DROP SCHEMA IF EXISTS pgboss CASCADE`);
    await pool.end();
  });
  beforeEach(async () => {
    for (const table of ['notifications', 'email_outbox', 'ops_alerts', 'worker_heartbeats', 'storage_attempts', 'storage_grants', 'storage_folders', 'storage_readings', 'organisation']) {
      await pool.query(`DELETE FROM ${table}`);
    }
    await pool.query(`DROP SCHEMA IF EXISTS pgboss CASCADE`);
  });

  const register = (at: Date) =>
    pool.query(`INSERT INTO organisation (id, name, registered_at, updated_at) VALUES (1, 'Example Organisation', $1, $1)`, [at]);
  const email = (status: string, createdAt: Date) =>
    pool.query(
      `INSERT INTO email_outbox (id, to_address, subject, text_body, kind, initiated_by, status, created_at)
       VALUES ($1, 'someone@example.org', 'Subject', 'Body', 'test', 'system', $2, $3)`,
      [uuidv7(), status, createdAt],
    );
  const attempt = (outcome: string, at: Date) =>
    pool.query(`INSERT INTO storage_attempts (id, job, subject_id, outcome, duration_ms, at) VALUES ($1, 'share-sync', $2, $3, 5, $4)`, [uuidv7(), uuidv7(), outcome, at]);
  const revoking = async (updatedAt: Date) => {
    const dest = (
      await pool.query(
        `INSERT INTO storage_destinations (id, connector, kind, purpose, label, status, created_by, created_at)
         VALUES ($1, 'graph', 'sharepoint_library', 'outputs', 'Outputs', 'proposed', $2, $3) RETURNING id`,
        [uuidv7(), a1, NOW],
      )
    ).rows[0].id as string;
    const folder = (
      await pool.query(
        `INSERT INTO storage_folders (id, destination_id, level, key, item_id, name, created_at) VALUES ($1, $2, 'project', $3, 'item-1', 'Folder', $4) RETURNING id`,
        [uuidv7(), dest, uuidv7(), NOW],
      )
    ).rows[0].id as string;
    await pool.query(`INSERT INTO storage_grants (id, folder_id, user_id, role, state, permission_id, updated_at) VALUES ($1, $2, $3, 'read', 'revoking', 'perm-1', $4)`, [
      uuidv7(),
      folder,
      a2,
      updatedAt,
    ]);
  };
  const jobTable = async () => {
    await pool.query(`CREATE SCHEMA IF NOT EXISTS pgboss`);
    await pool.query(
      `CREATE TABLE IF NOT EXISTS pgboss.job (name text NOT NULL, state text NOT NULL, created_on timestamptz NOT NULL DEFAULT now(), start_after timestamptz NOT NULL DEFAULT now(), completed_on timestamptz)`,
    );
  };
  const notices = async () =>
    (await pool.query(`SELECT kind, user_id, urgent, summary FROM notifications ORDER BY kind, user_id`)).rows as Array<{ kind: string; user_id: string; urgent: boolean; summary: string }>;

  test('a quiet installation: a fresh heartbeat, nothing waiting, no problems and no notice', async () => {
    await register(ago(2 * H));
    await beat(pool, 'host-a:1', '0.1.0', ago(H), ago(30_000));
    const v = await monitorView(pool, NOW);
    assert.deepEqual(v.problems, []);
    assert.equal(v.worker.stale, false);
    assert.equal(v.worker.workersBeating, 1);
    assert.deepEqual(v.jobs, { queued: 0, oldestDueAt: null, late: false }, 'no job table: nothing queued');
    assert.deepEqual(await runMonitorAlerts(pool, NOW), []);
    assert.deepEqual(await notices(), []);
  });

  test('a heartbeat older than 5 minutes is a stopped worker: one urgent notice per administrator, once per episode', async () => {
    await register(ago(2 * H));
    await beat(pool, 'host-a:1', '0.1.0', ago(H), ago(5 * MIN + 1000));
    assert.deepEqual((await monitorView(pool, NOW)).problems, ['worker_stale']);
    assert.deepEqual(await runMonitorAlerts(pool, NOW), ['worker_stale']);
    const n = await notices();
    assert.deepEqual(n.map((x) => [x.kind, x.user_id, x.urgent]).sort(), [
      ['monitor_worker_stale', a1, true],
      ['monitor_worker_stale', a2, true],
    ].sort());
    assert.match(n[0].summary, /background worker has stopped/);
    // The next minute: the same episode, no second notice.
    assert.deepEqual(await runMonitorAlerts(pool, new Date(NOW.getTime() + MIN)), []);
    assert.equal((await notices()).length, 2);
    // The worker beats again: the episode closes silently; a later stop is a new episode with a new notice.
    await beat(pool, 'host-a:1', '0.1.0', ago(H), new Date(NOW.getTime() + 2 * MIN));
    assert.deepEqual(await runMonitorAlerts(pool, new Date(NOW.getTime() + 2 * MIN)), []);
    assert.equal((await pool.query(`SELECT count(*)::int AS n FROM ops_alerts WHERE kind = $1 AND closed_at IS NOT NULL`, [alertKind('worker_stale')])).rows[0].n, 1);
    assert.deepEqual(await runMonitorAlerts(pool, new Date(NOW.getTime() + 10 * MIN)), ['worker_stale']);
    assert.equal((await notices()).length, 4);
  });

  test('no heartbeat at all: quiet on a fresh installation, stale 10 minutes after the organisation was registered', async () => {
    assert.equal((await monitorView(pool, NOW)).worker.stale, false, 'not registered yet');
    await register(ago(9 * MIN));
    assert.equal((await monitorView(pool, NOW)).worker.stale, false);
    await pool.query(`UPDATE organisation SET registered_at = $1`, [ago(11 * MIN)]);
    assert.deepEqual((await monitorView(pool, NOW)).problems, ['worker_stale']);
  });

  test('the oldest unsent email over 30 minutes, and uncertain sends in the last 24 hours', async () => {
    await register(ago(2 * H));
    await beat(pool, 'host-a:1', '0.1.0', ago(H), NOW);
    await email('sent', ago(3 * H));
    await email('queued', ago(29 * MIN));
    let v = await monitorView(pool, NOW);
    assert.deepEqual([v.email.unsent, v.email.late, v.problems], [1, false, []]);
    await email('retry_wait', ago(31 * MIN));
    await email('uncertain', ago(25 * H)); // older than a day: not counted
    v = await monitorView(pool, NOW);
    assert.deepEqual([v.email.unsent, v.email.late, v.email.oldestUnsentAt?.getTime(), v.email.uncertain24h], [2, true, ago(31 * MIN).getTime(), 0]);
    await email('uncertain', ago(2 * H));
    v = await monitorView(pool, NOW);
    assert.deepEqual(v.problems, ['email_late', 'email_uncertain']);
    assert.equal(MONITOR_TEXT.email_uncertain(v), '1 email in the last 24 hours may or may not have been sent. Check the delivery history before sending again.');
    assert.deepEqual((await runMonitorAlerts(pool, NOW)).sort(), ['email_late', 'email_uncertain']);
  });

  test('Graph failures over 24 hours (10 or more) and unconfirmed revocations', async () => {
    await register(ago(2 * H));
    await beat(pool, 'host-a:1', '0.1.0', ago(H), NOW);
    for (let i = 0; i < 9; i++) await attempt('server', ago(H));
    await attempt('throttled', ago(25 * H)); // a day ago: not counted
    await attempt('ok', ago(H));
    let v = await monitorView(pool, NOW);
    assert.equal(v.storage.graphFailures24h, 9);
    assert.deepEqual(v.problems, []);
    await attempt('throttled', ago(MIN));
    v = await monitorView(pool, NOW);
    assert.deepEqual(v.problems, ['graph_failures']);
    // A revocation tried 10 minutes ago may still be in flight; one tried 20 minutes ago is not confirmed.
    await revoking(ago(10 * MIN));
    assert.equal((await monitorView(pool, NOW)).storage.revokeUnconfirmed, 0);
    await revoking(ago(20 * MIN));
    v = await monitorView(pool, NOW);
    assert.deepEqual([v.storage.revokeUnconfirmed, v.storage.oldestRevokeSince?.getTime()], [1, ago(20 * MIN).getTime()]);
    assert.deepEqual(v.problems, ['graph_failures', 'revoke_failures']);
    assert.match(MONITOR_TEXT.revoke_failures(v), /^1 removal of access to storage folders is not confirmed/);
  });

  test('the oldest queued job: due for over 30 minutes; a job due later does not count', async () => {
    await register(ago(2 * H));
    await beat(pool, 'host-a:1', '0.1.0', ago(H), NOW);
    await jobTable();
    await pool.query(`INSERT INTO pgboss.job (name, state, start_after) VALUES ('email', 'created', $1), ('ai', 'created', $2), ('sweep', 'completed', $3)`, [
      ago(20 * MIN),
      new Date(NOW.getTime() + H),
      ago(2 * H),
    ]);
    let v = await monitorView(pool, NOW);
    assert.deepEqual([v.jobs.queued, v.jobs.late, v.problems], [1, false, []]);
    await pool.query(`INSERT INTO pgboss.job (name, state, start_after) VALUES ('storage', 'retry', $1)`, [ago(31 * MIN)]);
    v = await monitorView(pool, NOW);
    assert.deepEqual([v.jobs.queued, v.jobs.late, v.jobs.oldestDueAt?.getTime(), v.problems], [2, true, ago(31 * MIN).getTime(), ['jobs_late']]);
  });

  test("the worker's minute: its heartbeat, its own database disk reading every 5th minute, and the alerts", async () => {
    await register(ago(2 * H));
    const logs: string[] = [];
    let measured = 0;
    const deps = {
      pool,
      clock: () => NOW,
      version: '0.1.0',
      dbDataDir: '/pgdata',
      statfs: () => {
        measured++;
        return { total: 100 * GB, free: 50 * GB };
      },
      log: (m: string) => logs.push(m),
    };
    const state = { warnedNoDisk: false };
    await workerTick(deps, 0, ago(H), 'host-w:7', state);
    assert.deepEqual(logs, []);
    assert.equal(measured, 1);
    assert.equal((await pool.query(`SELECT beat_at FROM worker_heartbeats WHERE id = 'host-w:7'`)).rows[0].beat_at.getTime(), NOW.getTime());
    const r = (await pool.query(`SELECT location, free_bytes::text AS free FROM storage_readings`)).rows;
    assert.deepEqual(r, [{ location: 'database_disk', free: String(50 * GB) }]);
    await workerTick(deps, 1, ago(H), 'host-w:7', state);
    assert.equal(measured, 1, 'the disk is read every 5 minutes, not every minute');
    // Not mounted in the worker: nothing recorded, one warning only.
    const none = { ...deps, statfs: () => null };
    await workerTick(none, 5, ago(H), 'host-w:7', state);
    await workerTick(none, 10, ago(H), 'host-w:7', state);
    assert.equal((await pool.query(`SELECT count(*)::int AS n FROM storage_readings`)).rows[0].n, 1);
    assert.equal(logs.length, 1);
    assert.match(logs[0], /not mounted in the worker/);
  });

  test("the worker's own reading below the safe floor turns protective mode on without the host cron", async () => {
    await register(ago(2 * H));
    await pool.query(`UPDATE operations_state SET protective = false, reason = NULL, since = NULL, detail = NULL WHERE id`);
    const deps = { pool, clock: () => NOW, version: '0.1.0', dbDataDir: '/pgdata', statfs: () => ({ total: 100 * GB, free: 4 * GB }), log: () => undefined };
    await workerTick(deps, 0, ago(H), 'host-w:8', { warnedNoDisk: false });
    const s = (await pool.query(`SELECT protective, reason FROM operations_state`)).rows[0];
    assert.deepEqual(s, { protective: true, reason: 'low_space' });
    await pool.query(`UPDATE operations_state SET protective = false, reason = NULL, since = NULL, detail = NULL WHERE id`);
  });

  test('a dead process row is removed after a day; the newest beat is what counts', async () => {
    await beat(pool, 'old:1', '0.1.0', ago(30 * H), ago(25 * H));
    await beat(pool, 'new:2', '0.1.0', ago(H), NOW);
    assert.deepEqual((await pool.query(`SELECT id FROM worker_heartbeats ORDER BY id`)).rows, [{ id: 'new:2' }]);
  });
});
