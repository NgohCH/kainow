import 'reflect-metadata';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { AppModule } from '../app.module';
import { loadConfig, type AppConfig } from '../config';
import { runMigrations } from '../db/migrate';
import { seedOrganisation } from '../testing/projects';
import { SKIP_NO_DB, resetPublicSchema, testDatabaseUrl } from '../testing/db';
import { CaptureSender, FakeClock, NO_FAN_OUT_NUDGE, differentCode, testEnv } from '../testing/fakes';
import { UsersService } from '../users/users.service';

const EMAIL = 'admin@example.org';

interface Reply {
  status: number;
  body: any;
  cookies: string[];
}

describe('sign-in over HTTP', { skip: SKIP_NO_DB }, () => {
  let app: INestApplication;
  let base: string;
  let sender: CaptureSender;
  let clock: FakeClock;

  async function start(patch: Partial<AppConfig> = {}): Promise<void> {
    const loaded = loadConfig(testEnv(testDatabaseUrl() as string));
    // These tests move the clock by hours; the idle limit has its own tests (idle.http.test.ts).
    const config = { ...loaded, auth: { ...loaded.auth, idleMinutes: 0 }, ...patch };
    const pool = new Pool({ connectionString: config.databaseUrl });
    await resetPublicSchema(pool);
    await runMigrations(pool, config.migrationsDir);
    await seedOrganisation(pool);
    const admin = await new UsersService(pool, clock.now).create({ email: EMAIL, displayName: 'Admin' });
    // New Administrators must be on an organisation email domain.
    await pool.query(`INSERT INTO eligible_domains (id, domain, added_by, added_at) VALUES (gen_random_uuid(), 'example.org', $1, now())`, [admin.id]);
    await pool.end();
    app = await NestFactory.create(AppModule.register(config, { codeSender: sender, clock: clock.now, fanOutNudge: NO_FAN_OUT_NUDGE }), { logger: false });
    await app.listen(0);
    base = await app.getUrl();
  }

  let csrf = '';
  async function call(method: string, path: string, body?: unknown, cookie?: string, extra: Record<string, string> = {}): Promise<Reply> {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { ...extra, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...(cookie && csrf ? { 'X-CSRF-Token': csrf } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    if (path === '/auth/verify' && res.ok) csrf = (JSON.parse(text) as { csrfToken: string }).csrfToken;
    return { status: res.status, body: text ? JSON.parse(text) : undefined, cookies: res.headers.getSetCookie() };
  }

  async function signIn(): Promise<string> {
    await call('POST', '/auth/request-code', { email: EMAIL });
    const reply = await call('POST', '/auth/verify', { email: EMAIL, code: sender.lastCode(EMAIL) });
    assert.equal(reply.status, 200);
    return reply.cookies[0].split(';')[0];
  }

  beforeEach(() => {
    sender = new CaptureSender();
    clock = new FakeClock(Date.UTC(2026, 10, 9, 2, 0, 0));
  });
  afterEach(async () => {
    await app?.close();
  });

  test('everything except health and the sign-in steps needs a session', async () => {
    await start();
    assert.equal((await call('GET', '/health')).status, 200);
    assert.equal((await call('GET', '/auth/me')).status, 401);
    assert.equal((await call('GET', '/auth/me', undefined, 'kainow_session=made-up')).status, 401);
    assert.equal((await call('POST', '/auth/logout')).status, 401);
    assert.equal((await call('POST', '/users', { email: 'x@example.org', displayName: 'X' })).status, 401);
    assert.equal((await call('POST', '/users/00000000-0000-7000-8000-000000000000/disable')).status, 401);
    assert.equal((await call('GET', '/no-such-route')).status, 404, 'an unknown route does not exist');
  });

  test('requesting a code gives the same reply for a known and an unknown address', async () => {
    await start();
    const known = await call('POST', '/auth/request-code', { email: EMAIL });
    const unknown = await call('POST', '/auth/request-code', { email: 'nobody@example.org' });
    assert.equal(known.status, 202);
    assert.deepEqual(known.body, { status: 'ok' });
    assert.equal(unknown.status, known.status);
    assert.deepEqual(unknown.body, known.body);
    assert.equal(sender.sent.length, 1);
  });

  test('a wrong code and an unknown address fail identically', async () => {
    await start();
    await call('POST', '/auth/request-code', { email: EMAIL });
    const wrong = await call('POST', '/auth/verify', { email: EMAIL, code: differentCode(sender.lastCode(EMAIL)) });
    const unknown = await call('POST', '/auth/verify', { email: 'nobody@example.org', code: '123456' });
    assert.equal(wrong.status, 401);
    assert.deepEqual(wrong.body, unknown.body);
    assert.equal(wrong.cookies.length, 0);
  });

  test('/auth/me reports outside: false for the Administrator', async () => {
    await start();
    await call('POST', '/auth/request-code', { email: EMAIL });
    const verify = await call('POST', '/auth/verify', { email: EMAIL, code: sender.lastCode(EMAIL) });
    const cookie = verify.cookies[0].split(';')[0];
    assert.equal(verify.body.user.outside, false);
    assert.equal((await call('GET', '/auth/me', undefined, cookie)).body.user.outside, false);
  });

  test('sign in, use the session, manage users, and sign out', async () => {
    await start();
    await call('POST', '/auth/request-code', { email: EMAIL });
    const verify = await call('POST', '/auth/verify', { email: EMAIL, code: sender.lastCode(EMAIL) });
    assert.equal(verify.status, 200);
    assert.deepEqual(Object.keys(verify.body), ['user', 'csrfToken', 'idleMinutes']);
    assert.match(verify.body.csrfToken, /^[0-9a-f]{64}$/);
    assert.equal(verify.body.user.email, EMAIL);

    const setCookie = verify.cookies[0];
    assert.match(setCookie, /^kainow_session=[A-Za-z0-9_-]{43}; HttpOnly; SameSite=Lax; Path=\/; Max-Age=43200$/);
    const cookie = setCookie.split(';')[0];

    const me = await call('GET', '/auth/me', undefined, cookie);
    assert.equal(me.status, 200);
    assert.equal(me.body.user.role, 'enterprise_administrator');

    const created = await call('POST', '/users', { email: 'Second@Example.org', displayName: 'Second' }, cookie);
    assert.equal(created.status, 201);
    assert.equal(created.body.user.email, 'second@example.org');
    assert.equal((await call('POST', '/users', { email: 'second@example.org', displayName: 'Again' }, cookie)).status, 409);

    assert.equal((await call('POST', `/users/${created.body.user.id}/disable`, undefined, cookie)).status, 204);
    assert.equal((await call('POST', `/users/${me.body.user.id}/disable`, undefined, cookie)).status, 409, 'last administrator');
    assert.equal((await call('POST', '/users/not-a-uuid/disable', undefined, cookie)).status, 404);

    const logout = await call('POST', '/auth/logout', undefined, cookie);
    assert.equal(logout.status, 204);
    assert.match(logout.cookies[0], /Max-Age=0/);
    assert.equal((await call('GET', '/auth/me', undefined, cookie)).status, 401, 'the old cookie no longer works');
  });

  test('bad input is a 400, not a server error', async () => {
    await start();
    const cookie = await signIn();
    assert.equal((await call('POST', '/auth/request-code', {})).status, 400);
    assert.equal((await call('POST', '/auth/request-code', { email: 42 })).status, 400);
    assert.equal((await call('POST', '/auth/verify', { email: EMAIL })).status, 400);
    assert.equal((await call('POST', '/users', { email: 'bad', displayName: 'X' }, cookie)).status, 400);
    assert.equal((await call('POST', '/users', { email: 'ok@example.org' }, cookie)).status, 400);
  });

  test('anti-forgery: a change without the right token is refused, reading is not', async () => {
    await start();
    const cookie = await signIn();
    const good = csrf;
    const post = (token?: string) =>
      fetch(`${base}/users`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie, ...(token ? { 'X-CSRF-Token': token } : {}) },
        body: JSON.stringify({ email: 'forged@example.org', displayName: 'Forged' }),
      });
    assert.equal((await post()).status, 403, 'no token');
    assert.equal((await post('0'.repeat(64))).status, 403, 'wrong token');
    assert.equal((await post(good.slice(1))).status, 403, 'truncated token');
    assert.equal((await post(good)).status, 201, 'right token');
    assert.equal((await call('GET', '/auth/me', undefined, cookie)).body.csrfToken, good, 'me gives the same token');
    assert.equal((await fetch(`${base}/users`, { headers: { Cookie: cookie } })).status, 200, 'reading needs no token');
    const logout = await fetch(`${base}/auth/logout`, { method: 'POST', headers: { Cookie: cookie } });
    assert.equal(logout.status, 403, 'signing out is a change too');
  });

  test("signing in by code in a browser that holds another person's session ends that session (pentest S1)", async () => {
    await start();
    const first = await signIn();
    const pool = new Pool({ connectionString: testDatabaseUrl() });
    try {
      await new UsersService(pool, clock.now).create({ email: 'second@example.org', displayName: 'Second' });
    } finally {
      await pool.end();
    }
    await call('POST', '/auth/request-code', { email: 'second@example.org' });
    const reply = await call('POST', '/auth/verify', { email: 'second@example.org', code: sender.lastCode('second@example.org') }, first);
    assert.equal(reply.status, 200);
    const second = reply.cookies[0].split(';')[0];
    assert.equal((await call('GET', '/auth/me', undefined, first)).status, 401, 'the earlier session ended on the server');
    assert.equal((await call('GET', '/auth/me', undefined, second)).body.user.email, 'second@example.org');
  });

  test('the session cookie is marked Secure when configured', async () => {
    await start({ cookieSecure: true });
    await call('POST', '/auth/request-code', { email: EMAIL });
    const verify = await call('POST', '/auth/verify', { email: EMAIL, code: sender.lastCode(EMAIL) });
    assert.match(verify.cookies[0], /; Secure$/);
  });

  test('the session stops working after 12 hours', async () => {
    await start();
    const cookie = await signIn();
    clock.advanceMinutes(12 * 60 - 1);
    assert.equal((await call('GET', '/auth/me', undefined, cookie)).status, 200);
    clock.advanceMinutes(2);
    assert.equal((await call('GET', '/auth/me', undefined, cookie)).status, 401);
  });
  // Review G03: the public sign-in steps are limited per address and overall, and unknown addresses cannot flood the audit.
  describe('request limits', () => {
    const limits = { requestCodePerAddress: 3, requestCodeOverall: 5, verifyPerAddress: 3, verifyOverall: 5, ignoredAuditPerMinute: 2, providerStartPerAddress: 3, providerStartOverall: 5, providerCallbackPerAddress: 5, providerCallbackOverall: 5 };
    const from = (ip: string) => ({ 'X-Forwarded-For': ip });
    const ignoredAudits = async () => {
      const pool = new Pool({ connectionString: testDatabaseUrl() });
      try {
        return (await pool.query(`SELECT detail FROM audit_events WHERE action = 'auth.code_request_ignored' ORDER BY occurred_at, id`)).rows.map((r) => r.detail);
      } finally {
        await pool.end();
      }
    };

    test('one address is refused with 429 after its limit, then allowed again a minute later', async () => {
      await start({ signInLimits: limits, trustProxyHops: 1 });
      for (let i = 0; i < 3; i++) assert.equal((await call('POST', '/auth/request-code', { email: `n${i}@example.org` }, undefined, from('203.0.113.1'))).status, 202);
      const refused = await call('POST', '/auth/request-code', { email: 'n9@example.org' }, undefined, from('203.0.113.1'));
      assert.equal(refused.status, 429);
      assert.equal(refused.body.message, 'Too many sign-in requests. Wait a minute and try again.');
      assert.equal((await call('POST', '/auth/request-code', { email: 'n9@example.org' }, undefined, from('203.0.113.2'))).status, 202, 'another address is not affected');
      clock.advanceSeconds(60);
      assert.equal((await call('POST', '/auth/request-code', { email: 'n9@example.org' }, undefined, from('203.0.113.1'))).status, 202);
    });

    test('the overall limit counts only codes for real accounts, then holds for everyone (pentest P5)', async () => {
      await start({ signInLimits: limits, trustProxyHops: 1 });
      const pool = new Pool({ connectionString: testDatabaseUrl() });
      try {
        const users = new UsersService(pool, clock.now);
        for (let i = 0; i < 6; i++) await users.create({ email: `k${i}@example.org`, displayName: `K${i}` });
      } finally {
        await pool.end();
      }
      const unknown: number[] = [];
      for (let i = 0; i < 12; i++) unknown.push((await call('POST', '/auth/request-code', { email: `n${i}@example.org` }, undefined, from(`198.51.100.${i}`))).status);
      assert.deepEqual(unknown, Array(12).fill(202), 'unknown addresses do not use up the overall limit');
      const known: number[] = [];
      for (let i = 0; i < 6; i++) known.push((await call('POST', '/auth/request-code', { email: `k${i}@example.org` }, undefined, from(`203.0.113.${i}`))).status);
      assert.deepEqual(known, [202, 202, 202, 202, 202, 429]);
      assert.equal(sender.sent.length, 5);
      assert.equal((await call('POST', '/auth/request-code', { email: 'n99@example.org' }, undefined, from('192.0.2.99'))).status, 429, 'once full, everyone gets the same answer');
    });

    test('IPv6 addresses in one /48 share a wider limit (pentest P5)', async () => {
      await start({ signInLimits: { ...limits, requestCodeOverall: 100 }, trustProxyHops: 1 });
      const statuses: number[] = [];
      for (let i = 0; i < 10; i++) statuses.push((await call('POST', '/auth/request-code', { email: `n${i}@example.org` }, undefined, from(`2001:db8:5:${i}::1`))).status);
      assert.deepEqual(statuses, [...Array(9).fill(202), 429], 'three times the per-address limit across the /48');
      assert.equal((await call('POST', '/auth/request-code', { email: 'n@example.org' }, undefined, from('2001:db8:6::1'))).status, 202, 'the next /48 is separate');
    });

    test('verify is limited too, so codes cannot be guessed across many accounts from one address', async () => {
      await start({ signInLimits: limits, trustProxyHops: 1 });
      const statuses: number[] = [];
      for (let i = 0; i < 4; i++) statuses.push((await call('POST', '/auth/verify', { email: `n${i}@example.org`, code: '123456' }, undefined, from('203.0.113.7'))).status);
      assert.deepEqual(statuses, [401, 401, 401, 429]);
    });

    test('without a trusted proxy, X-Forwarded-For is ignored and the connection address is used', async () => {
      await start({ signInLimits: limits, trustProxyHops: 0 });
      const statuses: number[] = [];
      for (let i = 0; i < 4; i++) statuses.push((await call('POST', '/auth/request-code', { email: `n${i}@example.org` }, undefined, from(`198.51.100.${i}`))).status);
      assert.deepEqual(statuses, [202, 202, 202, 429]);
    });

    test('ignored requests for unknown addresses are audited at most N per minute, with a count of the rest', async () => {
      await start({ signInLimits: { ...limits, requestCodePerAddress: 100, requestCodeOverall: 100 } });
      for (let i = 0; i < 5; i++) await call('POST', '/auth/request-code', { email: `n${i}@example.org` });
      assert.deepEqual(await ignoredAudits(), [{ reason: 'unknown_or_disabled' }, { reason: 'unknown_or_disabled' }]);
      clock.advanceSeconds(60);
      await call('POST', '/auth/request-code', { email: 'later@example.org' });
      assert.deepEqual((await ignoredAudits()).at(-1), { reason: 'unknown_or_disabled', suppressed: 3 });
    });
  });
});
