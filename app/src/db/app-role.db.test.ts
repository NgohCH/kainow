import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { Pool } from 'pg';
import { uuidv7 } from '../common/uuid7';
import { loadDatabaseConfig } from '../config';
import { BOSS_SCHEMA, QUEUES, startQueues } from '../worker/queues';
import { SKIP_NO_DB, TEST_APP_PASSWORD, appRolePool, asAppRole, resetPublicSchema, testDatabaseUrl } from '../testing/db';
import { APP_ROLE, INSERT_ONLY_TABLES, READ_ONLY_TABLES, appPasswordProblem, connectionIsLimited, ensureAppRole } from './app-role';
import { runMigrations } from './migrate';
import { conditions } from '../golive/checklist';

const migrationsDir = loadDatabaseConfig({ DATABASE_URL: 'x' }).migrationsDir;

/** Runs `sql` as the app and returns the PostgreSQL error code it failed with, or null when it succeeded. */
async function refusal(pool: Pool, sql: string, params: unknown[] = []): Promise<string | null> {
  try {
    await pool.query(sql, params);
    return null;
  } catch (err) {
    return (err as { code?: string }).code ?? 'unknown';
  }
}
const DENIED = '42501'; // insufficient_privilege

describe('D170: the application database account (kainow_app)', { skip: SKIP_NO_DB }, () => {
  let owner: Pool;
  let app: Pool;

  before(async () => {
    owner = new Pool({ connectionString: testDatabaseUrl() });
    await owner.query(`DROP SCHEMA IF EXISTS ${BOSS_SCHEMA} CASCADE`);
    await resetPublicSchema(owner);
    await runMigrations(owner, migrationsDir);
    app = await appRolePool(owner);
  });
  after(async () => {
    await app.end();
    await owner.query(`DROP SCHEMA IF EXISTS ${BOSS_SCHEMA} CASCADE`);
    await owner.end();
  });

  test('the password must be letters and digits, at least 24', () => {
    assert.match(appPasswordProblem('short1') ?? '', /at least 24/);
    assert.match(appPasswordProblem("abc'def;DROP ROLE x--0000000000") ?? '', /letters and digits/);
    assert.equal(appPasswordProblem('a'.repeat(24)), null);
  });

  test('a bad password is refused before anything changes', async () => {
    await assert.rejects(ensureAppRole(owner, 'notlong'), /at least 24/);
  });

  test('the login is limited: no superuser, no role or database making, no replication, no row-security bypass', async () => {
    const r = (await owner.query(`SELECT * FROM pg_roles WHERE rolname = $1`, [APP_ROLE])).rows[0];
    assert.equal(r.rolcanlogin, true);
    for (const attr of ['rolsuper', 'rolcreaterole', 'rolcreatedb', 'rolreplication', 'rolbypassrls', 'rolinherit']) {
      assert.equal(r[attr], false, attr);
    }
  });

  test('it owns no table in public, and the go-live check tells it from the owner', async () => {
    const owned = await owner.query(`SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tableowner = $1`, [APP_ROLE]);
    assert.equal(owned.rowCount, 0);
    assert.equal(await connectionIsLimited(app), true);
    assert.equal(await connectionIsLimited(owner), false);
    assert.equal((await conditions(app)).database_account, true, 'the go-live requirement holds for the app');
    assert.equal((await conditions(owner)).database_account, false, 'and not for the superuser');
  });

  test('a login that is not a superuser but owns a table does not pass the go-live check', async () => {
    await owner.query(`CREATE TABLE owned_by_app (id int)`);
    await owner.query(`ALTER TABLE owned_by_app OWNER TO ${APP_ROLE}`);
    try {
      assert.equal(await connectionIsLimited(app), false);
    } finally {
      await owner.query(`DROP TABLE owned_by_app`);
    }
    assert.equal(await connectionIsLimited(app), true);
  });

  test('every table: rows read, added, changed and removed; never truncate, trigger or references', async () => {
    const { rows } = await owner.query<{ t: string; s: boolean; i: boolean; u: boolean; d: boolean; tr: boolean; trig: boolean; ref: boolean }>(
      `SELECT tablename AS t,
              has_table_privilege($1, format('public.%I', tablename), 'SELECT') AS s,
              has_table_privilege($1, format('public.%I', tablename), 'INSERT') AS i,
              has_table_privilege($1, format('public.%I', tablename), 'UPDATE') AS u,
              has_table_privilege($1, format('public.%I', tablename), 'DELETE') AS d,
              has_table_privilege($1, format('public.%I', tablename), 'TRUNCATE') AS tr,
              has_table_privilege($1, format('public.%I', tablename), 'TRIGGER') AS trig,
              has_table_privilege($1, format('public.%I', tablename), 'REFERENCES') AS ref
         FROM pg_tables WHERE schemaname = 'public'`,
      [APP_ROLE],
    );
    assert.ok(rows.length > 100, 'every Kainow table is checked');
    for (const r of rows) {
      const insertOnly = INSERT_ONLY_TABLES.includes(r.t);
      const readOnly = READ_ONLY_TABLES.includes(r.t);
      assert.deepEqual(
        { t: r.t, s: r.s, i: r.i, u: r.u, d: r.d, tr: r.tr, trig: r.trig, ref: r.ref },
        { t: r.t, s: true, i: !readOnly, u: !insertOnly && !readOnly, d: !insertOnly && !readOnly, tr: false, trig: false, ref: false },
      );
    }
  });

  test('the audit trail: the app adds and reads entries, and cannot change, remove, empty or unguard it', async () => {
    const id = uuidv7();
    assert.equal(await refusal(app, `INSERT INTO audit_events (id, action) VALUES ($1, 'test.app_role')`, [id]), null);
    assert.equal((await app.query(`SELECT action FROM audit_events WHERE id = $1`, [id])).rows[0].action, 'test.app_role');
    assert.equal(await refusal(app, `UPDATE audit_events SET action = 'rewritten' WHERE id = $1`, [id]), DENIED);
    assert.equal(await refusal(app, `DELETE FROM audit_events WHERE id = $1`, [id]), DENIED);
    assert.equal(await refusal(app, `TRUNCATE audit_events`), DENIED);
    assert.equal(await refusal(app, `ALTER TABLE audit_events DISABLE TRIGGER audit_events_no_update_delete`), DENIED);
    assert.equal(await refusal(app, `DROP TRIGGER audit_events_no_update_delete ON audit_events`), DENIED);
    assert.equal(await refusal(app, `DROP TABLE audit_events`), DENIED);
    assert.equal(await refusal(app, `SET session_replication_role = replica`), DENIED);
    assert.equal(await refusal(app, `ALTER ROLE ${APP_ROLE} SUPERUSER`), DENIED);
    assert.equal((await owner.query(`SELECT action FROM audit_events WHERE id = $1`, [id])).rows[0].action, 'test.app_role', 'unchanged');
  });

  test('the app cannot change the schema or the migration level', async () => {
    assert.equal(await refusal(app, `CREATE TABLE public.app_made (id int)`), DENIED);
    assert.equal(await refusal(app, `CREATE SCHEMA app_made`), DENIED);
    assert.equal(await refusal(app, `ALTER TABLE users ADD COLUMN app_made int`), DENIED);
    assert.equal(await refusal(app, `INSERT INTO schema_migrations (name, checksum) VALUES ('9999_app.sql', 'x')`), DENIED);
    assert.equal(await refusal(app, `DELETE FROM schema_migrations`), DENIED);
    assert.equal(await refusal(app, `SELECT count(*) FROM schema_migrations`), null);
  });

  test('on an up-to-date database the migration check runs as the app (golive-init does this) and changes nothing', async () => {
    const r = await runMigrations(app, migrationsDir);
    assert.deepEqual(r.applied, []);
    assert.ok(r.skipped.length > 50);
  });

  test('a table added by a later migration is covered at the next migrate step', async () => {
    await owner.query(`CREATE TABLE later_table (id int PRIMARY KEY)`);
    assert.equal(await refusal(app, `INSERT INTO later_table VALUES (1)`), DENIED);
    await ensureAppRole(owner, TEST_APP_PASSWORD);
    assert.equal(await refusal(app, `INSERT INTO later_table VALUES (1)`), null);
    assert.equal(await refusal(app, `TRUNCATE later_table`), DENIED);
    await owner.query(`DROP TABLE later_table`);
  });

  test('running it again keeps the rights and sets a new password', async () => {
    const other = 'kainowAppSecondPassword000000000';
    await ensureAppRole(owner, other);
    const reconnect = new Pool({ connectionString: asAppRole(testDatabaseUrl() as string).replace(TEST_APP_PASSWORD, other) });
    try {
      assert.equal(await connectionIsLimited(reconnect), true);
    } finally {
      await reconnect.end();
      await ensureAppRole(owner, TEST_APP_PASSWORD);
    }
  });

  test('the job queue: an existing queue schema made by the owner is handed over, and pg-boss runs as the app', async () => {
    await owner.query(`DROP SCHEMA IF EXISTS ${BOSS_SCHEMA} CASCADE`);
    // Before D170: pg-boss was installed by the owning superuser.
    const before = await startQueues(testDatabaseUrl() as string, BOSS_SCHEMA, { supervise: false, schedule: false });
    await before.stop({ graceful: false });
    await ensureAppRole(owner, TEST_APP_PASSWORD);
    const notApps = await owner.query(
      `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_roles r ON r.oid = c.relowner
        WHERE n.nspname = $1 AND c.relkind IN ('r', 'p', 'S', 'v', 'm') AND r.rolname <> $2`,
      [BOSS_SCHEMA, APP_ROLE],
    );
    assert.deepEqual(notApps.rows, [], 'everything in the queue schema now belongs to the app');
    const boss = await startQueues(asAppRole(testDatabaseUrl() as string), BOSS_SCHEMA, { supervise: false, schedule: false });
    try {
      const jobId = await boss.send(QUEUES.email, { probe: true });
      assert.ok(jobId, 'a job is queued as the app');
      const [job] = await boss.fetch(QUEUES.email);
      assert.equal(job?.id, jobId);
      await boss.complete(QUEUES.email, job.id);
    } finally {
      await boss.stop({ graceful: false });
    }
  });

  test('a new installation: pg-boss installs itself as the app into the empty schema migrate made', async () => {
    await owner.query(`DROP SCHEMA IF EXISTS ${BOSS_SCHEMA} CASCADE`);
    await ensureAppRole(owner, TEST_APP_PASSWORD);
    const boss = await startQueues(asAppRole(testDatabaseUrl() as string), BOSS_SCHEMA, { supervise: false, schedule: false });
    try {
      assert.ok(await boss.send(QUEUES.sweep, {}));
    } finally {
      await boss.stop({ graceful: false });
    }
  });
});
