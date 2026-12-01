import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';
import { Pool } from 'pg';
import { uuidv7 } from '../common/uuid7';
import { loadDatabaseConfig } from '../config';
import { SKIP_NO_DB, resetPublicSchema, testDatabaseUrl } from '../testing/db';
import { seedUser } from '../testing/projects';
import { runMigrations } from './migrate';
import { approves, levelName, migrationFiles, refusalText, runGatedMigrations } from './update-gate';

const realMigrations = loadDatabaseConfig({ DATABASE_URL: 'x' }).migrationsDir;
const NOW = new Date('2026-12-01T04:00:00Z');
const H = 3_600_000;
const NEXT = '9999_gate_test';

describe('update gate (pure parts)', () => {
  test('KAINOW_APPROVE_UPDATE must name the target exactly, with or without .sql', () => {
    assert.equal(approves('0052_monitoring', '0052_monitoring'), true);
    assert.equal(approves(' 0052_monitoring.sql ', '0052_monitoring'), true);
    assert.equal(approves('0052', '0052_monitoring'), false);
    assert.equal(approves('yes', '0052_monitoring'), false);
    assert.equal(approves(undefined, '0052_monitoring'), false);
    assert.equal(approves('', '0052_monitoring'), false);
  });

  test('the refusal names what is missing and the exact commands', () => {
    const text = refusalText({ kind: 'refused', pending: ['0052_a.sql', '0053_b.sql'], target: '0053_b', current: '0051_c.sql', missing: ['pre_update_backup', 'approval'], approvalGiven: null }).join('\n');
    assert.match(text, /2 new migrations \(up to 0053_b\)/);
    assert.match(text, /The database is at 0051_c; this version of Kainow needs 0053_b\./);
    assert.ok(text.includes('docker compose --profile ops run --rm ops node dist/ops/backup-cli.js --kind pre_update'), text);
    assert.ok(text.includes('KAINOW_APPROVE_UPDATE=0053_b'), text);
    assert.ok(text.includes('docker compose up -d'), text);
    const wrong = refusalText({ kind: 'refused', pending: ['0052_a.sql'], target: '0052_a', current: '0051_c.sql', missing: ['approval'], approvalGiven: '0051' }).join('\n');
    assert.match(wrong, /set, but not to this update's level\. Set it to exactly 0052_a\./);
    assert.doesNotMatch(wrong, /backup-cli/);
    assert.equal(levelName('0052_monitoring.sql'), '0052_monitoring');
  });
});

describe('update gate', { skip: SKIP_NO_DB }, () => {
  let pool: Pool;
  let dir: string;
  let admin: string;

  before(() => {
    pool = new Pool({ connectionString: testDatabaseUrl() });
  });
  after(async () => {
    await pool.end();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });
  beforeEach(async () => {
    await resetPublicSchema(pool);
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = mkdtempSync(join(tmpdir(), 'kainow-gate-'));
    for (const f of migrationFiles(realMigrations)) copyFileSync(join(realMigrations, f), join(dir, f));
  });

  const run = async (env: NodeJS.ProcessEnv = {}) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await runGatedMigrations(pool, dir, env, { now: () => NOW, out: (l) => out.push(l), err: (l) => err.push(l) });
    return { code, out, err };
  };
  /** An existing installation (every real migration applied) and one new migration waiting. */
  const existingWithPending = async (): Promise<void> => {
    await runMigrations(pool, dir);
    admin = await seedUser(pool, 'gate-admin@example.org', 'enterprise_administrator');
    writeFileSync(join(dir, `${NEXT}.sql`), 'CREATE TABLE gate_probe (id int);');
  };
  const current = () => levelName(migrationFiles(realMigrations).pop() as string) + '.sql';
  const backup = async (over: { kind?: string; outcome?: string; finishedAt?: Date; level?: string } = {}): Promise<string> => {
    const id = uuidv7();
    const finished = over.finishedAt ?? new Date(NOW.getTime() - H);
    await pool.query(
      `INSERT INTO backup_runs (id, kind, started_at, finished_at, outcome, migration_level) VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, over.kind ?? 'pre_update', new Date(finished.getTime() - 60_000), finished, over.outcome ?? 'succeeded', over.level ?? current()],
    );
    return id;
  };
  const applied = async () => (await pool.query(`SELECT to_regclass('public.gate_probe') IS NOT NULL AS ok`)).rows[0].ok as boolean;
  const audits = async () =>
    (await pool.query(`SELECT action, subject_type, detail FROM audit_events WHERE action LIKE 'ops.update_gate%' ORDER BY occurred_at, id`)).rows;

  test('a first install (an empty database) is migrated at once, with no backup and no approval', async () => {
    const r = await run();
    assert.equal(r.code, 0, r.err.join('\n'));
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM schema_migrations')).rows[0].n, migrationFiles(realMigrations).length);
    assert.deepEqual(await audits(), []);
  });

  test('a schema_migrations table with nothing applied counts as a first install', async () => {
    await pool.query(`CREATE TABLE schema_migrations (name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    assert.equal((await run()).code, 0);
  });

  test('nothing pending: no gate, exit 0, nothing recorded', async () => {
    await runMigrations(pool, dir);
    const r = await run();
    assert.equal(r.code, 0, r.err.join('\n'));
    assert.ok(r.out.includes('applied: none'));
    assert.deepEqual(await audits(), []);
  });

  test('pending without a backup or an approval is refused, names both, changes nothing and is audited', async () => {
    await existingWithPending();
    const r = await run();
    assert.equal(r.code, 1);
    assert.equal(await applied(), false);
    const text = r.err.join('\n');
    assert.match(text, /backup-cli\.js --kind pre_update/);
    assert.ok(text.includes(`KAINOW_APPROVE_UPDATE=${NEXT}`), text);
    assert.deepEqual(await audits(), [
      { action: 'ops.update_gate_refused', subject_type: 'migration', detail: { target: NEXT, current: levelName(current()), pending: 1, missing: ['pre_update_backup', 'approval'] } },
    ]);
  });

  test('the approval alone is not enough: the pre-update backup is still missing', async () => {
    await existingWithPending();
    const r = await run({ KAINOW_APPROVE_UPDATE: NEXT });
    assert.equal(r.code, 1);
    assert.equal(await applied(), false);
    assert.deepEqual((await audits())[0].detail.missing, ['pre_update_backup']);
  });

  test('a backup that does not count is refused: too old, failed, not pre_update, or at another level', async () => {
    await existingWithPending();
    await backup({ finishedAt: new Date(NOW.getTime() - 6 * H - 1000) });
    await backup({ outcome: 'failed' });
    await backup({ kind: 'daily' });
    await backup({ level: '0001_identity_and_audit.sql' });
    const r = await run({ KAINOW_APPROVE_UPDATE: NEXT });
    assert.equal(r.code, 1, r.out.join('\n'));
    assert.equal(await applied(), false);
  });

  test('a fresh pre-update backup alone is not enough, and a wrong approval says so', async () => {
    await existingWithPending();
    await backup();
    const none = await run();
    assert.equal(none.code, 1);
    assert.deepEqual((await audits())[0].detail.missing, ['approval']);
    const wrong = await run({ KAINOW_APPROVE_UPDATE: '0051_outside_members_sign_in' });
    assert.equal(wrong.code, 1);
    assert.match(wrong.err.join('\n'), /not to this update's level/);
    assert.equal(await applied(), false);
  });

  test('a fresh pre-update backup and the right approval apply the migrations, audited with the run id', async () => {
    await existingWithPending();
    const runId = await backup({ finishedAt: new Date(NOW.getTime() - 5 * H) });
    const r = await run({ KAINOW_APPROVE_UPDATE: `${NEXT}.sql` });
    assert.equal(r.code, 0, r.err.join('\n'));
    assert.equal(await applied(), true);
    assert.ok(r.out.includes(`applied: ${NEXT}.sql`), r.out.join('\n'));
    assert.ok(r.out.some((l) => l.startsWith('Remove the KAINOW_APPROVE_UPDATE line')), r.out.join('\n'));
    assert.deepEqual(await audits(), [
      { action: 'ops.update_gate_passed', subject_type: 'migration', detail: { target: NEXT, pending: 1, via: 'approval', backup: 'pre_update', backupRunId: runId } },
    ]);
    // Once applied, the next start has nothing pending and needs nothing.
    assert.equal((await run()).code, 0);
  });

  test("the updater's own install passes without the variable: installing, its pre-update run recorded, its migrate step started", async () => {
    await existingWithPending();
    const runId = await backup();
    const updateId = uuidv7();
    await pool.query(
      `INSERT INTO updates (id, from_version, to_version, tag, commit, state, starts_at, expected_minutes, approved_by, approved_at, reason)
       VALUES ($1, '1.0.0', '1.1.0', 'v1.1.0', 'abc', 'installing', $2, 30, $3, $2, 'Monthly release')`,
      [updateId, new Date(NOW.getTime() - H), admin],
    );
    // Before its backup is recorded, or before the migrate step started, it is not the updater's install.
    assert.equal((await run()).code, 1);
    await pool.query(`UPDATE updates SET pre_update_backup_run_id = $2 WHERE id = $1`, [updateId, runId]);
    assert.equal((await run()).code, 1);
    await pool.query(`INSERT INTO update_steps (id, update_id, step, started_at, outcome) VALUES ($1, $2, 'migrate', $3, 'running')`, [uuidv7(), updateId, NOW]);
    const r = await run();
    assert.equal(r.code, 0, r.err.join('\n'));
    assert.equal(await applied(), true);
    const passed = (await audits()).find((a) => a.action === 'ops.update_gate_passed');
    assert.deepEqual(passed?.detail, { target: NEXT, pending: 1, via: 'updater', backup: 'pre_update', backupRunId: runId });
  });

  test("the updater's install with a pre-update run that failed is refused", async () => {
    await existingWithPending();
    const runId = await backup({ outcome: 'failed' });
    const updateId = uuidv7();
    await pool.query(
      `INSERT INTO updates (id, from_version, to_version, tag, commit, state, starts_at, expected_minutes, approved_by, approved_at, reason, pre_update_backup_run_id)
       VALUES ($1, '1.0.0', '1.1.0', 'v1.1.0', 'abc', 'installing', $2, 30, $3, $2, 'Monthly release', $4)`,
      [updateId, new Date(NOW.getTime() - H), admin, runId],
    );
    await pool.query(`INSERT INTO update_steps (id, update_id, step, started_at, outcome) VALUES ($1, $2, 'migrate', $3, 'running')`, [uuidv7(), updateId, NOW]);
    const r = await run();
    assert.equal(r.code, 1);
    assert.deepEqual((await audits())[0].detail.missing, ['pre_update_backup']);
  });

  test('a database still read-only since its restore counts as backed up (the set it came from); the approval is still needed', async () => {
    await existingWithPending();
    await pool.query(`UPDATE operations_state SET protective = true, reason = 'restored_from_backup', since = $1 WHERE id`, [NOW]);
    assert.equal((await run()).code, 1);
    const r = await run({ KAINOW_APPROVE_UPDATE: NEXT });
    assert.equal(r.code, 0, r.err.join('\n'));
    assert.equal((await audits()).find((a) => a.action === 'ops.update_gate_passed')?.detail.backup, 'restored');
  });
});
