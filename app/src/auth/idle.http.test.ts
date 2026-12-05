import 'reflect-metadata';
import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { SKIP_NO_DB } from '../testing/db';
import { seedUser } from '../testing/projects';
import { startTestApp, type Client, type TestApp } from '../testing/http';

const EMAIL = 'admin@example.org';

describe('idle timeout over HTTP', { skip: SKIP_NO_DB }, () => {
  let t: TestApp | undefined;
  afterEach(async () => {
    await t?.close();
    t = undefined;
  });

  /** Signs in; the helper has already moved the clock 61 seconds past the sign-in. */
  async function start(idleMinutes: number): Promise<{ t: TestApp; admin: Client }> {
    t = await startTestApp(undefined, { idleMinutes });
    await seedUser(t.pool, EMAIL, 'enterprise_administrator');
    return { t, admin: await t.signIn(EMAIL) };
  }

  test('a session ends after 30 idle minutes', async () => {
    const { t, admin } = await start(30);
    t.clock.advanceMinutes(28);
    assert.equal((await admin.request('GET', '/auth/me')).status, 200);
    t.clock.advanceMinutes(3);
    assert.equal((await admin.request('GET', '/auth/me')).status, 401);
  });

  test('POST /auth/activity keeps the session going', async () => {
    const { t, admin } = await start(30);
    t.clock.advanceMinutes(25);
    assert.equal((await admin.request('POST', '/auth/activity')).status, 204);
    t.clock.advanceMinutes(25);
    assert.equal((await admin.request('GET', '/auth/me')).status, 200);
  });

  test('reading the session, or any other GET, does not count as activity', async () => {
    const { t, admin } = await start(30);
    for (let i = 0; i < 3; i++) {
      t.clock.advanceMinutes(10);
      const r = await admin.request('GET', '/auth/session');
      // 61 s + 10, 20, 30 minutes: still inside the limit for the first three polls.
      assert.equal(r.status, i < 2 ? 200 : 401);
    }
    t.clock.advanceMinutes(10);
    assert.equal((await admin.request('GET', '/auth/session')).status, 401);
  });

  test('GET /auth/session says when the idle end and the overall end fall', async () => {
    const { t, admin } = await start(30);
    const signedInAt = t.clock.ms - 61_000;
    const r = await admin.request('GET', '/auth/session');
    assert.equal(r.status, 200);
    assert.equal(r.body.idleEndsAt, new Date(signedInAt + 30 * 60_000).toISOString());
    assert.equal(r.body.endsAt, new Date(signedInAt + 12 * 3_600_000).toISOString());
    await admin.request('POST', '/auth/activity');
    const after = await admin.request('GET', '/auth/session');
    assert.equal(after.body.idleEndsAt, new Date(t.clock.ms + 30 * 60_000).toISOString());
  });

  test('/auth/me reports the idle limit', async () => {
    const { admin } = await start(30);
    assert.equal((await admin.request('GET', '/auth/me')).body.idleMinutes, 30);
  });

  test('the 12-hour maximum still holds for a person who keeps working', async () => {
    const { t, admin } = await start(30);
    let status = 204;
    for (let m = 0; m < 12 * 60 + 5 && status === 204; m += 20) {
      t.clock.advanceMinutes(20);
      status = (await admin.request('POST', '/auth/activity')).status;
    }
    assert.equal(status, 401);
    assert.equal((await admin.request('GET', '/auth/me')).status, 401);
  });

  test('with the limit off, three idle hours keep the session', async () => {
    const { t, admin } = await start(0);
    t.clock.advanceMinutes(180);
    const me = await admin.request('GET', '/auth/me');
    assert.equal(me.status, 200);
    assert.equal(me.body.idleMinutes, 0);
    assert.equal((await admin.request('GET', '/auth/session')).body.idleEndsAt, null);
  });
});
