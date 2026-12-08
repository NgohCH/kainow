import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, describe, mock, test } from 'node:test';
import { Pool } from 'pg';
import { loadConfig } from '../config';
import { runMigrations } from '../db/migrate';
import { SKIP_NO_DB, resetPublicSchema, testDatabaseUrl } from '../testing/db';
import { CaptureSender, FakeClock, differentCode, testEnv } from '../testing/fakes';
import { uuidv7 } from '../common/uuid7';
import { seedProject } from '../testing/projects';
import { UsersService } from '../users/users.service';
import { AuthService } from './auth.service';

const EMAIL = 'admin@example.org';

describe('passwordless sign-in', { skip: SKIP_NO_DB }, () => {
  let pool: Pool;
  let sender: CaptureSender;
  let clock: FakeClock;
  let service: AuthService;
  let users: UsersService;
  const config = loadConfig(testEnv(testDatabaseUrl() ?? 'postgres://unused'));
  // These tests move the clock by hours; the idle limit has its own tests (idle.http.test.ts).
  config.auth.idleMinutes = 0;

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
    users = new UsersService(pool, clock.now);
    await users.create({ email: EMAIL, displayName: 'Admin' });
  });
  afterEach(() => mock.restoreAll());

  const lockedUntil = async (): Promise<Date | null> =>
    (await pool.query('SELECT locked_until FROM users WHERE email = $1', [EMAIL])).rows[0].locked_until;
  const failedCount = async (): Promise<number> =>
    (await pool.query('SELECT failed_code_attempts AS n FROM users WHERE email = $1', [EMAIL])).rows[0].n;
  /** The latest code of the Administrator: wrong tries counted on it, and whether it is used up. */
  const codeRow = async (): Promise<{ attempts: number; used: boolean }> =>
    (
      await pool.query(
        `SELECT c.attempts, c.consumed_at IS NOT NULL AS used FROM login_codes c JOIN users u ON u.id = c.user_id WHERE u.email = $1 ORDER BY c.created_at DESC LIMIT 1`,
        [EMAIL],
      )
    ).rows[0];

  test('a correct code gives a session, and the code works only once', async () => {
    await service.requestCode(EMAIL);
    const code = sender.lastCode(EMAIL);
    assert.match(code, /^\d{6}$/);
    assert.equal(sender.sent[0].validForMinutes, 10);

    const result = await service.verifyCode(EMAIL, code);
    assert.ok(result);
    assert.equal(result.user.email, EMAIL);
    assert.equal(result.user.role, 'enterprise_administrator');
    assert.equal((await service.resolveSession(result.token))?.user.id, result.user.id);

    assert.equal(await service.verifyCode(EMAIL, code), null);
  });

  test('the address is matched without regard to case or spaces', async () => {
    await service.requestCode('  Admin@Example.ORG ');
    assert.equal(sender.sent.length, 1);
    assert.ok(await service.verifyCode(' ADMIN@example.org', sender.lastCode(EMAIL)));
  });

  test('an unknown address sends nothing and gives no sign of whether an account exists', async () => {
    await assert.doesNotReject(service.requestCode('nobody@example.org'));
    assert.equal(sender.sent.length, 0);
    assert.equal(await service.verifyCode('nobody@example.org', '123456'), null);
    const detail = (await pool.query(`SELECT string_agg(detail::text, ' ') AS d FROM audit_events`)).rows[0].d;
    assert.doesNotMatch(detail, /nobody@example\.org/);
  });

  test('a disabled account cannot sign in and its sessions stop working', async () => {
    const second = await users.create({ email: 'second@example.org', displayName: 'Second' });
    await service.requestCode(EMAIL);
    const session = await service.verifyCode(EMAIL, sender.lastCode(EMAIL));
    assert.ok(session);

    await users.disable(session.user.id, second.id);
    assert.equal(await service.resolveSession(session.token), null);

    clock.advanceMinutes(5);
    await service.requestCode(EMAIL);
    assert.equal(sender.sent.length, 1, 'no new code for a disabled account');
    assert.equal(await service.verifyCode(EMAIL, sender.lastCode(EMAIL)), null);
  });

  test('a code is valid for 10 minutes and not a second longer', async () => {
    await service.requestCode(EMAIL);
    const code = sender.lastCode(EMAIL);
    clock.advanceSeconds(10 * 60 - 1);
    assert.ok(await service.verifyCode(EMAIL, code), 'valid at 9:59');

    await resetPublicSchema(pool);
    await runMigrations(pool, config.migrationsDir);
    await users.create({ email: EMAIL, displayName: 'Admin' });
    await service.requestCode(EMAIL);
    const code2 = sender.lastCode(EMAIL);
    clock.advanceMinutes(10);
    assert.equal(await service.verifyCode(EMAIL, code2), null, 'expired at exactly 10:00');
  });

  test('five wrong tries use up the code, without locking the account: a new code works at once (pentest P3)', async () => {
    await service.requestCode(EMAIL);
    const code = sender.lastCode(EMAIL);
    for (let i = 0; i < 5; i++) {
      assert.equal(await service.verifyCode(EMAIL, differentCode(code)), null);
    }
    assert.deepEqual(await codeRow(), { attempts: 5, used: true });
    assert.equal(await service.verifyCode(EMAIL, code), null, 'the used-up code is refused even when right');
    assert.equal(await lockedUntil(), null, 'no account lock');
    assert.equal(await failedCount(), 0, 'nothing is counted on the account');

    clock.advanceSeconds(61);
    await service.requestCode(EMAIL);
    assert.equal(sender.sent.length, 2, 'a new code is sent at once');
    assert.ok(await service.verifyCode(EMAIL, sender.lastCode(EMAIL)));
  });

  test('each code gets five tries, and at most four codes are sent for one account in any hour', async () => {
    for (let n = 0; n < 4; n++) {
      await service.requestCode(EMAIL);
      for (let i = 0; i < 5; i++) await service.verifyCode(EMAIL, differentCode(sender.lastCode(EMAIL)));
      clock.advanceSeconds(61);
    }
    assert.equal(sender.sent.length, 4);
    await service.requestCode(EMAIL);
    assert.equal(sender.sent.length, 4, 'the fifth request within the hour is ignored');
    const reasons = (await pool.query(`SELECT detail->>'reason' AS r FROM audit_events WHERE action = 'auth.code_request_ignored'`)).rows.map((r) => r.r);
    assert.deepEqual(reasons, ['hourly_limit']);
    // An hour after the first code, one more may be sent.
    clock.advanceSeconds(3600 - 4 * 61 + 60);
    await service.requestCode(EMAIL);
    assert.equal(sender.sent.length, 5);
    assert.ok(await service.verifyCode(EMAIL, sender.lastCode(EMAIL)));
  });

  test('guesses made at the same moment are still counted one by one', async () => {
    await service.requestCode(EMAIL);
    const wrong = differentCode(sender.lastCode(EMAIL));
    const results = await Promise.all(Array.from({ length: 8 }, () => service.verifyCode(EMAIL, wrong)));
    assert.ok(results.every((r) => r === null));
    assert.deepEqual(await codeRow(), { attempts: 5, used: true }, 'the code dies at the fifth; later guesses find no code');
  });

  test('a sign-in by code ends the session this browser held before, whoever it belonged to (pentest S1)', async () => {
    await users.create({ email: 'second@example.org', displayName: 'Second' });
    await service.requestCode(EMAIL);
    const first = await service.verifyCode(EMAIL, sender.lastCode(EMAIL));
    assert.ok(first);
    await service.requestCode('second@example.org');
    const second = await service.verifyCode('second@example.org', sender.lastCode('second@example.org'), { previousToken: first.token });
    assert.ok(second);
    assert.equal(await service.resolveSession(first.token), null, 'the earlier person is signed out');
    assert.ok(await service.resolveSession(second.token));
    // A wrong code leaves the earlier session alone.
    clock.advanceSeconds(61);
    await service.requestCode(EMAIL);
    assert.equal(await service.verifyCode(EMAIL, differentCode(sender.lastCode(EMAIL)), { previousToken: second.token }), null);
    assert.ok(await service.resolveSession(second.token));
  });

  test('the overall limit counts only requests for real accounts, and a full one sends no code (pentest P5)', async () => {
    let asked = 0;
    const full = () => {
      asked += 1;
      return false;
    };
    await service.requestCode('nobody@example.org', full);
    assert.equal(await service.verifyCode('nobody@example.org', '123456', { overall: full }), null);
    assert.equal(asked, 0, 'unknown addresses never count');
    await service.requestCode(EMAIL, full);
    assert.equal(asked, 1);
    assert.equal(sender.sent.length, 0, 'no code while the limit is full');
    await service.requestCode(EMAIL, () => true);
    assert.equal(sender.sent.length, 1);
    await assert.rejects(service.verifyCode(EMAIL, sender.lastCode(EMAIL), { overall: full }), (e: Error & { getStatus?: () => number }) => e.getStatus?.() === 429);
    assert.deepEqual(await codeRow(), { attempts: 0, used: false }, 'a refused try is not counted on the code');
  });

  test('the answer to request-code does not wait for the email to be delivered (pentest P4)', async () => {
    let release!: () => void;
    const slow = { ...sender, send: () => new Promise<void>((r) => (release = r)) } as unknown as CaptureSender;
    const svc = new AuthService(pool, config, slow, clock.now);
    let answered = false;
    await Promise.race([svc.requestCode(EMAIL).then(() => (answered = true)), new Promise((r) => setTimeout(r, 2000))]);
    assert.equal(answered, true, 'answered while delivery is still pending');
    release();
    await svc.lastDelivery;
  });

  test('a wrong guess does not use up the code', async () => {
    await service.requestCode(EMAIL);
    const code = sender.lastCode(EMAIL);
    assert.equal(await service.verifyCode(EMAIL, differentCode(code)), null);
    assert.ok(await service.verifyCode(EMAIL, code));
  });

  test('a code that is not six digits is refused without counting as a guess', async () => {
    await service.requestCode(EMAIL);
    for (const bad of ['abc', '12345', '1234567', '', '12 456']) {
      assert.equal(await service.verifyCode(EMAIL, bad), null);
    }
    assert.equal(await service.verifyCode(EMAIL, undefined), null);
    assert.deepEqual(await codeRow(), { attempts: 0, used: false });
  });

  test('a second request within 60 seconds is ignored; a later one replaces the earlier code', async () => {
    await service.requestCode(EMAIL);
    await service.requestCode(EMAIL);
    assert.equal(sender.sent.length, 1);

    const first = sender.lastCode(EMAIL);
    clock.advanceSeconds(61);
    await service.requestCode(EMAIL);
    assert.equal(sender.sent.length, 2);
    const second = sender.lastCode(EMAIL);
    if (first !== second) {
      assert.equal(await service.verifyCode(EMAIL, first), null, 'the older code no longer works');
    }
    assert.ok(await service.verifyCode(EMAIL, second));
  });

  test('a session lasts 12 hours', async () => {
    await service.requestCode(EMAIL);
    const session = await service.verifyCode(EMAIL, sender.lastCode(EMAIL));
    assert.ok(session);
    assert.equal(session.expiresAt.getTime(), clock.ms + 12 * 3_600_000);

    clock.advanceMinutes(12 * 60 - 1);
    assert.ok(await service.resolveSession(session.token), 'valid at 11:59');
    clock.advanceMinutes(2);
    assert.equal(await service.resolveSession(session.token), null, 'expired after 12:00');
  });

  test('signing out ends the session', async () => {
    await service.requestCode(EMAIL);
    const session = await service.verifyCode(EMAIL, sender.lastCode(EMAIL));
    assert.ok(session);
    const auth = await service.resolveSession(session.token);
    assert.ok(auth);
    await service.signOut(auth);
    assert.equal(await service.resolveSession(session.token), null);
  });

  test('an unknown session token is refused', async () => {
    assert.equal(await service.resolveSession('not-a-real-token'), null);
    assert.equal(await service.resolveSession(''), null);
  });

  test('only hashes are stored, never the code or the session token', async () => {
    await service.requestCode(EMAIL);
    const code = sender.lastCode(EMAIL);
    const session = await service.verifyCode(EMAIL, code);
    assert.ok(session);

    const stored = await pool.query('SELECT code_hash FROM login_codes');
    assert.match(stored.rows[0].code_hash, /^[0-9a-f]{64}$/);
    assert.notEqual(stored.rows[0].code_hash, code);
    const sessions = await pool.query('SELECT token_hash FROM sessions');
    assert.match(sessions.rows[0].token_hash, /^[0-9a-f]{64}$/);
    assert.notEqual(sessions.rows[0].token_hash, session.token);
  });

  test('the audit trail records sign-in events without codes or tokens', async () => {
    await service.requestCode(EMAIL);
    const code = sender.lastCode(EMAIL);
    await service.verifyCode(EMAIL, differentCode(code));
    const session = await service.verifyCode(EMAIL, code);
    assert.ok(session);

    const actions = (await pool.query('SELECT action FROM audit_events ORDER BY occurred_at, id')).rows.map((r) => r.action);
    for (const expected of ['user.created', 'auth.code_requested', 'auth.sign_in_failed', 'auth.signed_in']) {
      assert.ok(actions.includes(expected), `missing ${expected}`);
    }
    const everything = (await pool.query(`SELECT string_agg(detail::text, ' ') AS d FROM audit_events`)).rows[0].d;
    assert.ok(!everything.includes(session.token));
  });

  test('if the code cannot be delivered the caller sees nothing different, and it is recorded', async () => {
    mock.method(console, 'error', () => undefined);
    sender.failNext = true;
    await assert.doesNotReject(service.requestCode(EMAIL));
    await service.lastDelivery;
    const { rows } = await pool.query(`SELECT 1 FROM audit_events WHERE action = 'auth.code_send_failed'`);
    assert.equal(rows.length, 1);
  });

  test('request-code sends nothing to an outside account or an outside invitee, with the same ok answer', async () => {
    await pool.query(`UPDATE sign_in_settings SET outside_members_allowed = true`);
    await users.create({ email: 'lee@partnerco.example', displayName: 'Lee' });
    await pool.query(`UPDATE users SET outside = true WHERE email = 'lee@partnerco.example'`);
    await assert.doesNotReject(service.requestCode('lee@partnerco.example'));
    assert.equal(sender.sent.length, 0, 'an outside account');
    // An open outside invitation is as unknown as no account at all.
    const admin = (await pool.query(`SELECT id FROM users WHERE email = $1`, [EMAIL])).rows[0].id;
    const pid = await seedProject(pool, { members: [{ userId: admin, role: 'pm' }] });
    await pool.query(
      `INSERT INTO invitations (id, project_id, email, role, starts_on, invited_by, token_hash, issued_at, expires_at) VALUES ($1, $2, 'new@partnerco.example', 'member', '2026-11-09', $3, 'h', $4, $5)`,
      [uuidv7(), pid, admin, clock.now(), new Date(clock.now().getTime() + 86_400_000)],
    );
    await assert.doesNotReject(service.requestCode('new@partnerco.example'));
    assert.equal(sender.sent.length, 0, 'an open outside invitation');
    assert.equal((await pool.query(`SELECT 1 FROM users WHERE email = 'new@partnerco.example'`)).rowCount, 0, 'no account is made for it');
  });

  test('with everyday codes Off, request-code sends a code only to an open setup or recovery link', async () => {
    await pool.query(`UPDATE sign_in_settings SET email_codes_everyday = false`);
    await service.requestCode(EMAIL);
    assert.equal(sender.sent.length, 0, 'an ordinary sign-in gets no code');
    const id = (await pool.query(`SELECT id FROM users WHERE email = $1`, [EMAIL])).rows[0].id;
    await pool.query(
      `INSERT INTO setup_invitations (id, user_id, email, token_hash, created_at, expires_at) VALUES (gen_random_uuid(), $1, $2, 'h1', $3, $4)`,
      [id, EMAIL, clock.now(), new Date(clock.now().getTime() + 86_400_000)],
    );
    await service.requestCode(EMAIL);
    assert.equal(sender.sent.length, 1, 'a setup link still gets one');
    await pool.query(`UPDATE setup_invitations SET superseded_at = now()`);
    clock.advanceSeconds(120);
    await service.requestCode(EMAIL);
    assert.equal(sender.sent.length, 1, 'a replaced link no longer does');
    // A recovery link counts the same way.
    await pool.query(
      `INSERT INTO setup_invitations (id, user_id, email, token_hash, created_at, expires_at, kind) VALUES (gen_random_uuid(), $1, $2, 'h2', $3, $4, 'recovery')`,
      [id, EMAIL, clock.now(), new Date(clock.now().getTime() + 86_400_000)],
    );
    clock.advanceSeconds(120);
    await service.requestCode(EMAIL);
    assert.equal(sender.sent.length, 2, 'a recovery link gets one');
  });
});
