import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { Pool } from 'pg';
import { loadConfig } from '../config';
import { runMigrations } from '../db/migrate';
import { SKIP_NO_DB, resetPublicSchema, testDatabaseUrl } from '../testing/db';
import { CaptureSender, FakeClock, testEnv } from '../testing/fakes';
import { UsersService } from '../users/users.service';
import { AuthService } from './auth.service';
import { startSession, tokenHash } from './session-start';

const EMAIL = 'ada@example.org';

describe('one session start for every sign-in method', { skip: SKIP_NO_DB }, () => {
  let pool: Pool;
  let sender: CaptureSender;
  let clock: FakeClock;
  let service: AuthService;
  const config = loadConfig(testEnv(testDatabaseUrl() ?? 'postgres://unused'));

  before(() => {
    pool = new Pool({ connectionString: testDatabaseUrl() });
  });
  after(async () => {
    await pool.end();
  });
  beforeEach(async () => {
    await resetPublicSchema(pool);
    await runMigrations(pool, config.migrationsDir);
    sender = new CaptureSender();
    clock = new FakeClock(Date.UTC(2026, 10, 9, 2, 0, 0));
    service = new AuthService(pool, config, sender, clock.now);
    await new UsersService(pool, clock.now).create({ email: EMAIL, displayName: 'Ada' });
  });

  test('a code sign-in records method email_code and a sign_ins row with second_check_reported null', async () => {
    await service.requestCode(EMAIL);
    const result = await service.verifyCode(EMAIL, sender.lastCode(EMAIL));
    assert.ok(result);
    const user = (await pool.query('SELECT id FROM users WHERE email = $1', [EMAIL])).rows[0].id;
    const session = (await pool.query('SELECT id, method FROM sessions WHERE user_id = $1', [user])).rows;
    assert.equal(session.length, 1);
    assert.equal(session[0].method, 'email_code');
    assert.equal(await service.sessionMethod(session[0].id), 'email_code');
    const signIns = (await pool.query('SELECT method, second_check_reported FROM sign_ins WHERE user_id = $1', [user])).rows;
    assert.deepEqual(signIns, [{ method: 'email_code', second_check_reported: null }]);
    const audit = (await pool.query(`SELECT detail FROM audit_events WHERE action = 'auth.signed_in'`)).rows;
    assert.deepEqual(audit[0].detail, { method: 'email_code' });
  });

  test('a provider sign-in records its method, the second-check report, and activates an invited account', async () => {
    const id = (await pool.query('SELECT id FROM users WHERE email = $1', [EMAIL])).rows[0].id;
    await pool.query(`UPDATE users SET status = 'invited', failed_code_attempts = 3 WHERE id = $1`, [id]);
    const c = await pool.connect();
    try {
      const out = await startSession(c, { id, status: 'invited' }, 'microsoft', true, clock.now(), 8);
      assert.equal(out.expiresAt.getTime(), clock.now().getTime() + 8 * 3_600_000);
      assert.equal(await service.sessionMethod(out.sessionId), 'microsoft');
    } finally {
      c.release();
    }
    const u = (await pool.query('SELECT status, failed_code_attempts FROM users WHERE id = $1', [id])).rows[0];
    assert.deepEqual(u, { status: 'active', failed_code_attempts: 0 });
    const s = (await pool.query('SELECT method, second_check_reported FROM sign_ins WHERE user_id = $1', [id])).rows;
    assert.deepEqual(s, [{ method: 'microsoft', second_check_reported: true }]);
  });

  test('a token from startSession resolves through resolveSession, and its hash is what is stored', async () => {
    const id = (await pool.query('SELECT id FROM users WHERE email = $1', [EMAIL])).rows[0].id;
    const c = await pool.connect();
    let out: { token: string; sessionId: string };
    try {
      out = await startSession(c, { id, status: 'active' }, 'google', null, clock.now(), 12);
    } finally {
      c.release();
    }
    const resolved = await service.resolveSession(out.token);
    assert.equal(resolved?.sessionId, out.sessionId);
    assert.equal(resolved?.user.id, id);
    const stored = (await pool.query('SELECT token_hash FROM sessions WHERE id = $1', [out.sessionId])).rows[0].token_hash;
    assert.equal(stored, tokenHash(out.token));
    assert.notEqual(stored, out.token);
  });
});
