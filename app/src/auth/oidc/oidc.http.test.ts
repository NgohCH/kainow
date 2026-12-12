import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from '../../common/uuid7';
import { keyFile } from '../../testing/ai-connections';
import { SKIP_NO_DB } from '../../testing/db';
import { fakeOidc, type FakeOidc } from '../../testing/fake-oidc';
import { differentCode } from '../../testing/fakes';
import { type Client, type TestApp, startTestApp } from '../../testing/http';
import { seedProject, seedUser } from '../../testing/projects';
import { PERSONAL_MICROSOFT_TENANT } from './link-rules';

const ORG = '11111111-2222-3333-4444-555555555555';
const OTHER = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const THIRD = 'cccccccc-dddd-eeee-ffff-000000000000';
const MS_CLIENT = '66666666-7777-8888-9999-000000000000';
const GOOGLE_CLIENT = '1234567890-abcdef.apps.googleusercontent.com';
const SECRET = 'client-secret-test-value-AAAA-0123456789';
const APP = 'http://localhost:3000';
const reason = 'Setting up sign-in';

/** `<sub>|<email>|<tid>|<amr csv>|<email_verified>`: the identity the fake provider approves. */
const hint = (sub: string, email: string, tid = '', amr = '', verified = '') => [sub, email, tid, amr, verified].join('|');

interface Answer {
  status: number;
  location: string;
  cookies: string[];
}

describe('sign in with Microsoft or Google', { skip: SKIP_NO_DB }, () => {
  let fake: FakeOidc;
  let t: TestApp;
  let dir: string;
  let admin: Client;
  let adminCookie: string;
  const rows = async (sql: string, params: unknown[] = []) => (await t.pool.query(sql, params)).rows;

  before(async () => {
    fake = await fakeOidc.start();
  });
  after(async () => {
    await fake?.stop();
  });

  const microsoft = async (acceptsOtherOrganisations: boolean) => {
    const body = { tenantId: ORG, clientId: MS_CLIENT, acceptsOtherOrganisations, reason };
    assert.equal((await admin.request('PUT', '/admin/sign-in/microsoft', body)).status, 200);
  };

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'kainow-oidc-'));
    t = await startTestApp(undefined, { protectedKeyFile: keyFile(dir), oidcIssuers: fake.issuers() });
    const adminId = await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    await t.pool.query(`INSERT INTO eligible_domains (id, domain, added_by, added_at) VALUES ($1, 'example.org', $2, now())`, [uuidv7(), adminId]);
    admin = await t.signIn('admin@example.org');
    await microsoft(false);
    assert.equal((await admin.request('PUT', '/admin/sign-in/microsoft/secret', { clientSecret: SECRET, reason })).status, 200);
    assert.equal((await admin.request('PUT', '/admin/sign-in/google', { clientId: GOOGLE_CLIENT, reason })).status, 200);
    assert.equal((await admin.request('PUT', '/admin/sign-in/google/secret', { clientSecret: SECRET, reason })).status, 200);
  });
  afterEach(async () => {
    await t?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  /** The callback, as the browser comes back from the provider. */
  /** What the provider sends back (not yet given to Kainow), and the cookies of the browser that started the sign-in. */
  interface Flow {
    search: string;
    cookie: string;
    /** The browser-binding cookie set at start, alone. */
    browser: string;
  }

  /** The callback, as the browser comes back from the provider, carrying its cookies. */
  async function callback(provider: string, flow: { search: string; cookie: string }): Promise<Answer> {
    const res = await fetch(`${t.base}/auth/oidc/${provider}/callback${flow.search}`, { redirect: 'manual', headers: flow.cookie ? { Cookie: flow.cookie } : {} });
    return { status: res.status, location: res.headers.get('location') ?? '', cookies: res.headers.getSetCookie() };
  }

  /** Start, approve at the fake provider as `login`, and return what the provider sends back with the browser's cookies. */
  async function approve(provider: string, login: string, opts: { purpose?: string; cookie?: string; returnTo?: string } = {}): Promise<Flow> {
    const q = new URLSearchParams({ purpose: opts.purpose ?? 'sign_in', returnTo: opts.returnTo ?? '#/' });
    const start = await fetch(`${t.base}/auth/oidc/${provider}/start?${q}`, { redirect: 'manual', headers: opts.cookie ? { Cookie: opts.cookie } : {} });
    assert.equal(start.status, 302, `start answered ${start.status}: ${await start.text()}`);
    const set = start.headers.getSetCookie().find((c) => c.startsWith('kainow_oidc='));
    assert.ok(set, 'start sets the browser-binding cookie');
    assert.match(set, /HttpOnly; SameSite=Lax; Path=\/; Max-Age=600/);
    const browser = set.split(';')[0];
    const authorize = new URL(start.headers.get('location') as string);
    authorize.searchParams.set('login_hint', login);
    const approved = await fetch(authorize, { redirect: 'manual' });
    assert.equal(approved.status, 302);
    const back = new URL(approved.headers.get('location') as string);
    assert.equal(`${back.origin}${back.pathname}`, `${APP}/api/auth/oidc/${provider}/callback`);
    return { search: back.search, cookie: [opts.cookie, browser].filter(Boolean).join('; '), browser };
  }

  const signIn = async (provider: string, login: string, opts: { purpose?: string; cookie?: string; returnTo?: string } = {}) =>
    callback(provider, await approve(provider, login, opts));

  const cookieNamed = (a: Answer, name: string) => a.cookies.map((c) => c.split(';')[0]).find((c) => c.startsWith(`${name}=`) && c.length > name.length + 1);
  const me = async (cookie: string) => {
    const res = await fetch(`${t.base}/auth/me`, { headers: { Cookie: cookie } });
    return { status: res.status, body: res.status === 200 ? await res.json() : null };
  };
  const failed = (reasonText: string) => `${APP}/#/sign-in?failed=${reasonText}`;
  const signedIn = `${APP}/#/signed-in`;

  test('staff sign in with Microsoft from the organisation\'s tenant and get a session with method microsoft', async () => {
    const id = await seedUser(t.pool, 'sam@example.org');
    const a = await signIn('microsoft', hint('sam-oid', 'Sam@Example.org', ORG, 'pwd,mfa'));
    assert.equal(a.status, 302);
    assert.equal(a.location, signedIn);
    const cookie = cookieNamed(a, 'kainow_session');
    assert.ok(cookie, 'a session cookie is set on the redirect');
    assert.match(a.cookies.find((c) => c.startsWith('kainow_session='))!, /HttpOnly; SameSite=Lax; Path=\/; Max-Age=43200/);
    const who = await me(cookie);
    assert.equal(who.body.user.id, id);
    assert.equal(typeof who.body.csrfToken, 'string');
    assert.deepEqual(await rows(`SELECT method FROM sessions WHERE user_id = $1`, [id]), [{ method: 'microsoft' }]);
    assert.deepEqual(await rows(`SELECT method, second_check_reported FROM sign_ins WHERE user_id = $1`, [id]), [{ method: 'microsoft', second_check_reported: true }]);
    assert.deepEqual(await rows(`SELECT provider, issuer, subject, tenant_id, email_at_link FROM user_identities WHERE user_id = $1`, [id]), [
      { provider: 'microsoft', issuer: `https://login.microsoftonline.com/${ORG}/v2.0`, subject: 'sam-oid', tenant_id: ORG, email_at_link: 'sam@example.org' },
    ]);
    // What was asked of the provider: the tenant's own endpoint, the three scopes, PKCE, a nonce; no claims request for Microsoft.
    const asked = fake.authorizations.at(-1)!;
    assert.equal(asked.get('scope'), 'openid email profile');
    assert.equal(asked.get('code_challenge_method'), 'S256');
    assert.ok(asked.get('nonce'));
    assert.equal(asked.get('claims'), null);
    assert.equal(asked.get('redirect_uri'), `${APP}/api/auth/oidc/microsoft/callback`);
    // Only a hash of the state is kept.
    const state = new URLSearchParams(fake.authorizations.at(-1)!).get('state') as string;
    const req = await rows(`SELECT state_hash, used_at FROM oidc_requests`);
    assert.equal(req.length, 1);
    assert.equal(req[0].state_hash, createHash('sha256').update(state).digest('hex'));
    assert.ok(req[0].used_at);
  });

  test('staff are refused with Google, and from another tenant', async () => {
    await seedUser(t.pool, 'sam@example.org');
    let a = await signIn('google', hint('g-sam', 'sam@example.org', '', '', 'true'));
    assert.equal(a.location, failed('staff_use_microsoft'));
    assert.equal(cookieNamed(a, 'kainow_session'), undefined);
    assert.equal(fake.authorizations.at(-1)!.get('claims'), JSON.stringify({ id_token: { amr: { essential: true } } }));
    await microsoft(true);
    a = await signIn('microsoft', hint('sam-foreign', 'sam@example.org', OTHER));
    assert.equal(a.location, failed('staff_use_microsoft'));
    assert.equal(fake.authorizations.at(-1)!.get('redirect_uri'), `${APP}/api/auth/oidc/microsoft/callback`);
    assert.equal((await rows(`SELECT count(*)::int AS n FROM user_identities`))[0].n, 0);
    assert.equal((await rows(`SELECT count(*)::int AS n FROM sessions WHERE method <> 'email_code'`))[0].n, 0);
  });

  test('a foreign-tenant Microsoft account cannot link without the emailed proof', async () => {
    await microsoft(true);
    const id = await seedUser(t.pool, 'pat@partnerco.example');
    await t.pool.query(`UPDATE users SET outside = true WHERE id = $1`, [id]);
    const a = await signIn('microsoft', hint('pat-oid', 'pat@partnerco.example', OTHER, 'mfa'));
    assert.equal(a.location, failed('link_code'));
    assert.equal(cookieNamed(a, 'kainow_session'), undefined);
    const link = cookieNamed(a, 'kainow_link');
    assert.ok(link);
    assert.match(a.cookies.find((c) => c.startsWith('kainow_link='))!, /HttpOnly; SameSite=Lax; Path=\/; Max-Age=600/);
    assert.equal((await rows(`SELECT count(*)::int AS n FROM user_identities`))[0].n, 0);
    const code = t.sender.lastLinkCode('pat@partnerco.example');
    const mail = t.sender.linkCodes.at(-1)!;
    assert.equal(mail.validForMinutes, 10);
    assert.equal(mail.subject, 'Confirm linking a sign-in account to Kainow');
    assert.equal(
      mail.body,
      `Someone is linking a Microsoft account to your Kainow account. If this was you, enter this code: ${code} (valid 10 minutes). If it was not you, ignore this email \u2014 nothing changes.`,
    );
    assert.equal(t.sender.sent.filter((x) => x.email === 'pat@partnerco.example').length, 0, 'not worded as a sign-in code');
    const pending = await rows(`SELECT user_id, provider, issuer, subject, tenant_id FROM link_codes`);
    assert.deepEqual(pending, [{ user_id: id, provider: 'microsoft', issuer: `https://login.microsoftonline.com/${OTHER}/v2.0`, subject: 'pat-oid', tenant_id: OTHER }]);

    const post = (body: unknown, cookie?: string) =>
      fetch(`${t.base}/auth/oidc/link-code`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });
    assert.equal((await post({ code })).status, 401, 'no link cookie');
    assert.equal((await post({ code }, 'kainow_link=forged.value')).status, 401, 'a forged link cookie');
    assert.equal((await post({ code: differentCode(code) }, link)).status, 401, 'a wrong code');
    assert.equal((await rows(`SELECT attempts FROM link_codes`))[0].attempts, 1);
    const ok = await post({ code }, link);
    assert.equal(ok.status, 200);
    const body = (await ok.json()) as { user: { id: string; outside: boolean }; csrfToken: string };
    assert.equal(body.user.id, id);
    assert.equal(body.user.outside, true);
    assert.equal(typeof body.csrfToken, 'string');
    const session = ok.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith('kainow_session='));
    assert.ok(session);
    assert.equal((await me(session)).body.user.id, id);
    assert.deepEqual(await rows(`SELECT provider, subject, tenant_id FROM user_identities WHERE user_id = $1`, [id]), [{ provider: 'microsoft', subject: 'pat-oid', tenant_id: OTHER }]);
    assert.deepEqual(await rows(`SELECT method FROM sessions WHERE user_id = $1`, [id]), [{ method: 'microsoft' }]);
    assert.deepEqual(await rows(`SELECT second_check_reported FROM sign_ins WHERE user_id = $1`, [id]), [{ second_check_reported: true }]);
    assert.equal((await post({ code }, link)).status, 401, 'the code is used once');

    // a linked account signs in again without proof
    const sentBefore = t.sender.linkCodes.length;
    const again = await signIn('microsoft', hint('pat-oid', 'pat@partnerco.example', OTHER, 'pwd'));
    assert.equal(again.location, signedIn);
    assert.ok(cookieNamed(again, 'kainow_session'));
    assert.equal(t.sender.linkCodes.length, sentBefore);
  });

  test('the emailed proof allows five tries and ten minutes, then blocks new codes for that account for the lockout', async () => {
    await microsoft(true);
    const id = await seedUser(t.pool, 'pat@partnerco.example');
    await t.pool.query(`UPDATE users SET outside = true WHERE id = $1`, [id]);
    const post = (code: string, cookie: string) =>
      fetch(`${t.base}/auth/oidc/link-code`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ code }) });
    const attempt = () => signIn('microsoft', hint('pat-oid', 'pat@partnerco.example', OTHER));
    let link = cookieNamed(await attempt(), 'kainow_link')!;
    let code = t.sender.lastLinkCode('pat@partnerco.example');
    // Within the resend gap a second sign-in keeps the open code and sends nothing.
    const sent = t.sender.linkCodes.length;
    assert.equal(cookieNamed(await attempt(), 'kainow_link'), link);
    assert.equal(t.sender.linkCodes.length, sent);
    t.clock.advanceMinutes(10);
    assert.equal((await post(code, link)).status, 401, 'too late');

    link = cookieNamed(await attempt(), 'kainow_link')!;
    code = t.sender.lastLinkCode('pat@partnerco.example');
    for (let i = 0; i < 5; i++) assert.equal((await post(differentCode(code), link)).status, 401);
    assert.equal((await post(code, link)).status, 401, 'the fifth wrong try ends the code');
    // No new code for that provider account for the lockout period (30 minutes)...
    t.clock.advanceSeconds(61);
    const blocked = await attempt();
    assert.equal(blocked.location, failed('account'));
    assert.equal(cookieNamed(blocked, 'kainow_link'), undefined);
    // ...while another provider account of the same person (their own, say) is not affected.
    assert.equal((await signIn('microsoft', hint('pat-own', 'pat@partnerco.example', THIRD))).location, failed('link_code'));
    t.clock.advanceMinutes(30);
    assert.equal((await attempt()).location, failed('link_code'));
    assert.equal((await rows(`SELECT count(*)::int AS n FROM user_identities`))[0].n, 0);
    const reasons = (await rows(`SELECT detail->>'reason' AS r FROM audit_events WHERE action = 'auth.sign_in_failed'`)).map((r) => r.r);
    assert.ok(reasons.includes('link_blocked'));
  });

  test('at most three link codes an hour for one provider account', async () => {
    await microsoft(true);
    const id = await seedUser(t.pool, 'pat@partnerco.example');
    await t.pool.query(`UPDATE users SET outside = true WHERE id = $1`, [id]);
    const attempt = () => signIn('microsoft', hint('pat-oid', 'pat@partnerco.example', OTHER));
    for (let i = 0; i < 3; i++) {
      assert.equal((await attempt()).location, failed('link_code'));
      t.clock.advanceSeconds(61);
    }
    assert.equal(t.sender.linkCodes.length, 3);
    // The third code is still open: it is kept, and nothing more is sent.
    assert.equal((await attempt()).location, failed('link_code'));
    assert.equal(t.sender.linkCodes.length, 3);
    // Once it has lapsed, no fourth code within the hour.
    t.clock.advanceMinutes(10);
    assert.equal((await attempt()).location, failed('account'));
    assert.equal(t.sender.linkCodes.length, 3);
    t.clock.advanceMinutes(50);
    assert.equal((await attempt()).location, failed('link_code'));
    assert.equal(t.sender.linkCodes.length, 4);
  });

  test('a waiting link is refused once Microsoft stops accepting other organisations', async () => {
    await microsoft(true);
    const id = await seedUser(t.pool, 'pat@partnerco.example');
    await t.pool.query(`UPDATE users SET outside = true WHERE id = $1`, [id]);
    const link = cookieNamed(await signIn('microsoft', hint('pat-oid', 'pat@partnerco.example', OTHER)), 'kainow_link')!;
    await microsoft(false);
    const res = await fetch(`${t.base}/auth/oidc/link-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: link },
      body: JSON.stringify({ code: t.sender.lastLinkCode('pat@partnerco.example') }),
    });
    assert.equal(res.status, 401);
    assert.equal((await rows(`SELECT count(*)::int AS n FROM user_identities`))[0].n, 0);
  });

  test('a callback is refused without the start cookie, or with another browser\'s', async () => {
    const id = await seedUser(t.pool, 'sam@example.org');
    const mine = await approve('microsoft', hint('sam-oid', 'sam@example.org', ORG));
    const theirs = await approve('microsoft', hint('sam-oid', 'sam@example.org', ORG));
    const none = await callback('microsoft', { search: mine.search, cookie: '' });
    assert.equal(none.location, failed('expired'));
    assert.equal(cookieNamed(none, 'kainow_session'), undefined);
    const other = await callback('microsoft', { search: theirs.search, cookie: mine.browser });
    assert.equal(other.location, failed('expired'));
    assert.equal(cookieNamed(other, 'kainow_session'), undefined);
    assert.ok(!other.cookies.some((c) => c.startsWith('kainow_oidc=')), "another browser's request does not clear this browser's binding");
    assert.equal((await rows(`SELECT count(*)::int AS n FROM sessions WHERE user_id = $1`, [id]))[0].n, 0);
    assert.equal((await rows(`SELECT count(*)::int AS n FROM user_identities`))[0].n, 0);
    const reasons = (await rows(`SELECT detail->>'reason' AS r FROM audit_events WHERE action = 'auth.sign_in_failed'`)).map((r) => r.r);
    assert.deepEqual(reasons, ['browser_mismatch', 'browser_mismatch']);
    // With its own cookie, a fresh flow works.
    const ok = await signIn('microsoft', hint('sam-oid', 'sam@example.org', ORG));
    assert.equal(ok.location, signedIn);
    assert.ok(ok.cookies.some((c) => /^kainow_oidc=;.*Max-Age=0/.test(c)));
  });

  test('a stray callback does not clear the binding of a sign-in in flight', async () => {
    await seedUser(t.pool, 'sam@example.org');
    const flow = await approve('microsoft', hint('sam-oid', 'sam@example.org', ORG));
    const stray = await callback('microsoft', { search: '?state=not-a-request&code=x', cookie: flow.cookie });
    assert.equal(stray.location, failed('expired'));
    assert.deepEqual(stray.cookies, [], 'nothing cleared');
    const done = await callback('microsoft', flow);
    assert.equal(done.location, signedIn);
    assert.ok(done.cookies.some((c) => /^kainow_oidc=;.*Max-Age=0/.test(c)), 'cleared once its own request is answered');
  });

  describe('per-person limits across provider accounts', () => {
    let id: string;
    const post = (code: string, cookie: string) =>
      fetch(`${t.base}/auth/oidc/link-code`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ code }) });
    // A minute apart, to stay under the per-address request limit of the sign-in routes.
    const as = (sub: string) => {
      t.clock.advanceSeconds(61);
      return signIn('microsoft', hint(sub, 'pat@partnerco.example', OTHER));
    };
    beforeEach(async () => {
      await microsoft(true);
      id = await seedUser(t.pool, 'pat@partnerco.example');
      await t.pool.query(`UPDATE users SET outside = true WHERE id = $1`, [id]);
    });

    test('rotating subjects hits the per-person cap of six codes an hour', async () => {
      for (let i = 1; i <= 6; i++) assert.equal((await as(`rot-${i}`)).location, failed('link_code'), `subject ${i}`);
      assert.equal(t.sender.linkCodes.length, 6);
      const seventh = await as('rot-7');
      assert.equal(seventh.location, failed('account'));
      assert.equal(t.sender.linkCodes.length, 6);
      const reasons = (await rows(`SELECT detail->>'reason' AS r FROM audit_events WHERE action = 'auth.sign_in_failed'`)).map((r) => r.r);
      assert.ok(reasons.includes('link_code_limit'));
      t.clock.advanceMinutes(61);
      assert.equal((await as('rot-7')).location, failed('link_code'));
    });

    test("a new code from a second subject ends the first subject's open code", async () => {
      const first = cookieNamed(await as('sub-a'), 'kainow_link')!;
      const firstCode = t.sender.lastLinkCode('pat@partnerco.example');
      const second = cookieNamed(await as('sub-b'), 'kainow_link')!;
      const secondCode = t.sender.lastLinkCode('pat@partnerco.example');
      assert.equal((await post(firstCode, first)).status, 401);
      assert.equal((await post(secondCode, second)).status, 200);
      assert.deepEqual(await rows(`SELECT subject FROM user_identities WHERE user_id = $1`, [id]), [{ subject: 'sub-b' }]);
    });

    test('two codes dead of wrong tries block a third subject for the lockout period', async () => {
      for (const sub of ['dead-1', 'dead-2']) {
        const link = cookieNamed(await as(sub), 'kainow_link')!;
        const code = t.sender.lastLinkCode('pat@partnerco.example');
        for (let i = 0; i < 5; i++) assert.equal((await post(differentCode(code), link)).status, 401);
      }
      const third = await as('fresh-3');
      assert.equal(third.location, failed('account'));
      assert.equal(cookieNamed(third, 'kainow_link'), undefined);
      t.clock.advanceMinutes(31);
      assert.equal((await as('fresh-3')).location, failed('link_code'));
    });

    test('an already linked account still signs in while new codes are blocked', async () => {
      const link = cookieNamed(await as('mine'), 'kainow_link')!;
      assert.equal((await post(t.sender.lastLinkCode('pat@partnerco.example'), link)).status, 200);
      for (let i = 1; i <= 5; i++) await as(`rot-${i}`);
      assert.equal((await as('rot-6')).location, failed('account'));
      assert.equal((await as('mine')).location, signedIn);
    });
  });

  test('provider failures are told apart: unreachable, rejected, or a bad token', async () => {
    const auditReasons = async () => (await rows(`SELECT detail->>'reason' AS r FROM audit_events WHERE action = 'auth.sign_in_failed' ORDER BY id`)).map((r) => r.r);
    await seedUser(t.pool, 'sam@example.org');
    fake.failNextToken('invalid_client');
    assert.equal((await signIn('microsoft', hint('sam-oid', 'sam@example.org', ORG))).location, failed('provider'));
    fake.failNextToken('drop');
    assert.equal((await signIn('microsoft', hint('sam-oid', 'sam@example.org', ORG))).location, failed('provider'));
    assert.deepEqual((await auditReasons()).sort(), ['provider_rejected', 'provider_unreachable']);
    // The Enterprise Administrators are told once an hour per provider, in the app; no secret or address in it (review M1).
    const notices = async () => rows(`SELECT n.kind, n.summary, n.link, u.email FROM notifications n JOIN users u ON u.id = n.user_id WHERE n.kind LIKE 'sign_in_%_failing' ORDER BY n.id`);
    const once = await notices();
    assert.equal(once.length, 1);
    assert.deepEqual([once[0].kind, once[0].email, once[0].link], ['sign_in_microsoft_failing', 'admin@example.org', '#/settings/sign-in']);
    assert.doesNotMatch(once[0].summary, /@|secret-test|sam/);
    t.clock.advanceMinutes(61);
    fake.failNextToken('drop');
    assert.equal((await signIn('microsoft', hint('sam-oid', 'sam@example.org', ORG))).location, failed('provider'));
    assert.equal((await notices()).length, 2, 'again after an hour');
    // A bad token is the account's matter, not the connection's.
    fake.tamperNext({ nonce: 'wrong' });
    assert.equal((await signIn('microsoft', hint('sam-oid', 'sam@example.org', ORG))).location, failed('account'));
    assert.equal((await notices()).length, 2);
    // For an Administrator's Test the page is told which.
    const cookie = await adminSessionCookie();
    const test = (provider: string, sub: string) =>
      signIn(provider, hint(sub, provider === 'google' ? 'admin.g@gmail.example' : 'admin@example.org', provider === 'google' ? '' : ORG, '', 'true'), { purpose: 'test', cookie, returnTo: '#/settings/sign-in' });
    fake.failNextToken('drop');
    assert.equal((await test('google', 'g-admin')).location, `${APP}/#/settings/sign-in?test=failed&reason=unreachable`);
    fake.failNextToken('invalid_client');
    assert.equal((await test('google', 'g-admin')).location, `${APP}/#/settings/sign-in?test=failed&reason=rejected`);
    fake.tamperNext({ nonce: 'wrong' });
    assert.equal((await test('microsoft', 'admin-oid')).location, `${APP}/#/settings/sign-in?test=failed&reason=token`);
    assert.deepEqual((await auditReasons()).sort(), ['provider_rejected', 'provider_rejected', 'provider_unreachable', 'provider_unreachable', 'provider_unreachable', 'token_invalid', 'token_invalid']);
  });

  test('a tenant ID saved in capitals still lets staff in', async () => {
    assert.equal((await admin.request('PUT', '/admin/sign-in/microsoft', { tenantId: ORG.toUpperCase(), clientId: MS_CLIENT, acceptsOtherOrganisations: false, reason })).status, 200);
    await seedUser(t.pool, 'sam@example.org');
    assert.equal((await signIn('microsoft', hint('sam-oid', 'sam@example.org', ORG))).location, signedIn);
  });

  test('a linked account signs in again without proof, and only that provider account signs in to it', async () => {
    const id = await seedUser(t.pool, 'sam@example.org');
    assert.equal((await signIn('microsoft', hint('sam-oid', 'sam@example.org', ORG))).location, signedIn);
    const second = await signIn('microsoft', hint('sam-oid', 'sam@example.org', ORG));
    assert.equal(second.location, signedIn);
    assert.equal((await rows(`SELECT count(*)::int AS n FROM user_identities WHERE user_id = $1`, [id]))[0].n, 1);
    assert.ok((await rows(`SELECT last_used_at FROM user_identities WHERE user_id = $1`, [id]))[0].last_used_at);
    // Another account in the same tenant claiming the same address is not the linked one.
    assert.equal((await signIn('microsoft', hint('impostor-oid', 'sam@example.org', ORG))).location, failed('account'));
  });

  test('a personal Microsoft account needs the emailed proof too, and the organisation tenant is refused for an outsider', async () => {
    await microsoft(true);
    const id = await seedUser(t.pool, 'pat@partnerco.example');
    await t.pool.query(`UPDATE users SET outside = true WHERE id = $1`, [id]);
    assert.equal((await signIn('microsoft', hint('pat-msa', 'pat@partnerco.example', PERSONAL_MICROSOFT_TENANT))).location, failed('link_code'));
    assert.equal((await signIn('microsoft', hint('pat-org', 'pat@partnerco.example', ORG))).location, failed('account'));
  });

  test('a callback can be used once and only within ten minutes', async () => {
    await seedUser(t.pool, 'sam@example.org');
    const search = await approve('microsoft', hint('sam-oid', 'sam@example.org', ORG));
    assert.equal((await callback('microsoft', search)).location, signedIn);
    const replay = await callback('microsoft', search);
    assert.equal(replay.location, failed('expired'));
    assert.equal(cookieNamed(replay, 'kainow_session'), undefined);

    const late = await approve('microsoft', hint('sam-oid', 'sam@example.org', ORG));
    t.clock.advanceMinutes(10);
    t.clock.advanceSeconds(1);
    assert.equal((await callback('microsoft', late)).location, failed('expired'));
    // A request for the other provider is not accepted at this provider's callback either.
    const other = await approve('microsoft', hint('sam-oid', 'sam@example.org', ORG));
    assert.equal((await callback('google', other)).location, failed('expired'));
    assert.equal((await callback('microsoft', { search: '?code=x', cookie: other.cookie })).location, failed('expired'));
  });

  test('a wrong nonce is refused', async () => {
    await seedUser(t.pool, 'sam@example.org');
    fake.tamperNext({ nonce: 'not-the-nonce-kainow-sent' });
    const a = await signIn('microsoft', hint('sam-oid', 'sam@example.org', ORG));
    assert.equal(a.location, failed('account'));
    assert.equal(cookieNamed(a, 'kainow_session'), undefined);
    assert.equal((await rows(`SELECT count(*)::int AS n FROM user_identities`))[0].n, 0);
  });

  test('a mismatched issuer is refused', async () => {
    const id = await seedUser(t.pool, 'pat@partnerco.example');
    await t.pool.query(`UPDATE users SET outside = true WHERE id = $1`, [id]);
    // The tenant's own endpoint: a token from another tenant's issuer is refused.
    await seedUser(t.pool, 'sam@example.org');
    assert.equal((await signIn('microsoft', hint('sam-oid', 'sam@example.org', OTHER))).location, failed('account'));
    // The common endpoint: the issuer must be the one built from the token's own tid.
    await microsoft(true);
    fake.tamperNext({ iss: `https://login.microsoftonline.com/${THIRD}/v2.0` });
    assert.equal((await signIn('microsoft', hint('pat-oid', 'pat@partnerco.example', OTHER))).location, failed('account'));
    assert.equal((await rows(`SELECT count(*)::int AS n FROM link_codes`))[0].n, 0);
    // The matching issuer for that tid is accepted (and goes on to the emailed proof).
    assert.equal((await signIn('microsoft', hint('pat-oid', 'pat@partnerco.example', OTHER))).location, failed('link_code'));
    // Google's issuer is fixed.
    fake.tamperNext({ iss: 'https://accounts.google.example' });
    assert.equal((await signIn('google', hint('g-pat', 'pat@partnerco.example', '', '', 'true'))).location, failed('account'));
  });

  test('a disabled account is refused, and so is an unknown one; an emailed-code lock no longer blocks Microsoft (pentest P3)', async () => {
    const id = await seedUser(t.pool, 'sam@example.org');
    assert.equal((await signIn('microsoft', hint('sam-oid', 'sam@example.org', ORG))).location, signedIn);
    await t.pool.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [id]);
    const a = await signIn('microsoft', hint('sam-oid', 'sam@example.org', ORG));
    assert.equal(a.location, failed('account'));
    assert.equal(cookieNamed(a, 'kainow_session'), undefined);
    await t.pool.query(`UPDATE users SET status = 'active', locked_until = $2 WHERE id = $1`, [id, new Date(t.clock.now().getTime() + 600_000)]);
    assert.equal((await signIn('microsoft', hint('sam-oid', 'sam@example.org', ORG))).location, signedIn);
    assert.equal((await signIn('microsoft', hint('nobody-oid', 'nobody@example.org', ORG))).location, failed('account'));
    assert.equal((await rows(`SELECT count(*)::int AS n FROM users WHERE email = 'nobody@example.org'`))[0].n, 0);
  });

  test('the sign-in page learns, without signing in, which buttons to show', async () => {
    const read = async () => {
      const res = await fetch(`${t.base}/auth/sign-in-options`);
      assert.equal(res.status, 200);
      return res.json();
    };
    assert.deepEqual(await read(), { microsoft: true, google: true, emailCodes: true });
    await t.pool.query(`UPDATE sign_in_settings SET google_client_id = NULL, email_codes_everyday = false`);
    assert.deepEqual(await read(), { microsoft: true, google: false, emailCodes: false });
    await t.pool.query(`UPDATE sign_in_settings SET microsoft_secret_ciphertext = NULL`);
    assert.deepEqual(await read(), { microsoft: false, google: false, emailCodes: false });
  });

  test('an open invitation to an outside address creates an outside Invited account at first Google sign-in', async () => {
    const pm = await seedUser(t.pool, 'pm@example.org');
    const projectId = await seedProject(t.pool, { members: [{ userId: pm, role: 'pm' }] });
    await t.pool.query(
      `INSERT INTO invitations (id, project_id, email, display_name, role, starts_on, invited_by, token_hash, issued_at, expires_at, status)
       VALUES ($1, $2, 'gina@gmail.example', 'Gina', 'member', '2026-11-09', $3, $4, '2026-11-08T00:00:00Z', '2026-11-20T00:00:00Z', 'invited')`,
      [uuidv7(), projectId, pm, uuidv7()],
    );
    // While the switch is Off the outside invitation cannot be accepted, so it opens no account either (spec 5.2).
    assert.equal((await signIn('google', hint('g-gina', 'gina@gmail.example', '', 'pwd', 'true'))).location, failed('account'));
    assert.deepEqual(await rows(`SELECT 1 FROM users WHERE email = 'gina@gmail.example'`), []);
    await t.pool.query(`UPDATE sign_in_settings SET outside_members_allowed = true`);
    // Without a verified address nothing is linked (but the invitee's account exists, as for an emailed code).
    assert.equal((await signIn('google', hint('g-gina', 'gina@gmail.example', '', 'pwd', 'false'))).location, failed('account'));
    const made = await rows(`SELECT id, status, outside, role, display_name FROM users WHERE email = 'gina@gmail.example'`);
    assert.deepEqual(made.map(({ id: _id, ...r }) => r), [{ status: 'invited', outside: true, role: 'member', display_name: 'Gina' }]);
    const a = await signIn('google', hint('g-gina', 'Gina@Gmail.example', '', 'pwd,otp', 'true'));
    assert.equal(a.location, signedIn);
    const user = (await rows(`SELECT id, status, outside FROM users WHERE email = 'gina@gmail.example'`))[0];
    assert.deepEqual([user.status, user.outside], ['active', true]);
    assert.deepEqual(await rows(`SELECT provider, issuer, subject, tenant_id FROM user_identities WHERE user_id = $1`, [user.id]), [
      { provider: 'google', issuer: 'https://accounts.google.com', subject: 'g-gina', tenant_id: null },
    ]);
    assert.deepEqual(await rows(`SELECT method, second_check_reported FROM sign_ins WHERE user_id = $1`, [user.id]), [{ method: 'google', second_check_reported: true }]);
    assert.equal((await rows(`SELECT count(*)::int AS n FROM audit_events WHERE action = 'user.created_for_invitation' AND subject_id = $1`, [user.id]))[0].n, 1);
  });

  test('Google test links nothing and starts no session', async () => {
    adminCookie = await adminSessionCookie();
    const sessionsBefore = (await rows(`SELECT count(*)::int AS n FROM sessions`))[0].n;
    const a = await signIn('google', hint('g-admin', 'Admin.Test@gmail.example', '', '', 'true'), { purpose: 'test', cookie: adminCookie, returnTo: '#/settings/sign-in' });
    assert.equal(a.location, `${APP}/#/settings/sign-in?googleTest=ok&address=${encodeURIComponent('admin.test@gmail.example')}`);
    assert.deepEqual(a.cookies, ['kainow_oidc=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0'], 'no session cookie, only the binding cleared');
    assert.equal((await rows(`SELECT count(*)::int AS n FROM user_identities`))[0].n, 0);
    assert.equal((await rows(`SELECT count(*)::int AS n FROM sessions`))[0].n, sessionsBefore);
    assert.equal((await rows(`SELECT count(*)::int AS n FROM sign_ins WHERE method = 'google'`))[0].n, 0);
  });

  test('a test needs a signed-in Administrator', async () => {
    await seedUser(t.pool, 'member@example.org');
    const start = (cookie?: string) =>
      fetch(`${t.base}/auth/oidc/google/start?purpose=test&returnTo=%23%2F`, { redirect: 'manual', headers: cookie ? { Cookie: cookie } : {} });
    assert.equal((await start()).status, 403);
    const memberCookie = await sessionCookieOf('member@example.org');
    assert.equal((await start(memberCookie)).status, 403);
    assert.equal((await start(await adminSessionCookie())).status, 302);
    assert.equal((await fetch(`${t.base}/auth/oidc/google/start?purpose=link`, { redirect: 'manual' })).status, 400);
    assert.equal((await fetch(`${t.base}/auth/oidc/yahoo/start?purpose=sign_in`, { redirect: 'manual' })).status, 404);
  });

  test("Microsoft's test renews the Administrator's session as a Microsoft one, for the same person only", async () => {
    const cookie = await adminSessionCookie();
    const a = await signIn('microsoft', hint('admin-oid', 'admin@example.org', ORG), { purpose: 'test', cookie, returnTo: '#/settings/sign-in' });
    assert.equal(a.location, `${APP}/#/signed-in?returnTo=${encodeURIComponent('#/settings/sign-in')}`);
    const renewed = cookieNamed(a, 'kainow_session');
    assert.ok(renewed);
    const who = await me(renewed);
    assert.equal(who.body.user.email, 'admin@example.org');
    const method = (await rows(`SELECT method FROM sessions WHERE token_hash = $1`, [createHash('sha256').update(decodeURIComponent(renewed.split('=')[1])).digest('hex')]))[0].method;
    assert.equal(method, 'microsoft');
    assert.equal((await me(cookie)).status, 401, 'the session it renewed has ended');
    // Turning everyday codes Off now works for that session.
    const csrf = who.body.csrfToken as string;
    const off = await fetch(`${t.base}/admin/sign-in/email-codes`, {
      method: 'PUT',
      headers: { Cookie: renewed, 'X-CSRF-Token': csrf, 'Content-Type': 'application/json' },
      body: JSON.stringify({ everyday: false, reason: 'Microsoft works' }),
    });
    assert.equal(off.status, 200);

    // Signing in at Microsoft as someone else refuses the test.
    await seedUser(t.pool, 'sam@example.org');
    const other = await signIn('microsoft', hint('sam-oid', 'sam@example.org', ORG), { purpose: 'test', cookie: renewed, returnTo: '#/settings/sign-in' });
    // The Administrator is told on the Sign-in settings page, where they are, not on a sign-in page they never see (review I3).
    assert.equal(other.location, `${APP}/#/settings/sign-in?test=failed&reason=other_user`);
    assert.equal((await rows(`SELECT count(*)::int AS n FROM user_identities WHERE subject = 'sam-oid'`))[0].n, 0);
  });

  test('returnTo is kept only when it is a hash route', async () => {
    const kept = async (returnTo: string) => {
      await t.pool.query(`DELETE FROM oidc_requests`);
      await approve('google', hint('x', 'x@gmail.example', '', '', 'true'), { returnTo });
      return (await rows(`SELECT return_to FROM oidc_requests`))[0].return_to;
    };
    assert.equal(await kept('#/projects/1'), '#/projects/1');
    assert.equal(await kept('https://evil.example/#/'), '#/');
    assert.equal(await kept('#//evil.example'), '#/');
    assert.equal(await kept('#/a\\b'), '#/');
  });

  test('a refusal audit row holds no address', async () => {
    const id = await seedUser(t.pool, 'sam@example.org');
    await signIn('google', hint('g-sam', 'sam@example.org', '', '', 'true'));
    await signIn('microsoft', hint('nobody', 'nobody@example.org', ORG));
    await t.pool.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [id]);
    await signIn('microsoft', hint('sam-oid', 'sam@example.org', ORG));
    const search = await approve('microsoft', hint('sam-oid', 'sam@example.org', ORG));
    await callback('microsoft', search);
    await callback('microsoft', search);
    const audit = await rows(`SELECT detail FROM audit_events WHERE action = 'auth.sign_in_failed' ORDER BY id`);
    assert.equal(audit.length, 5);
    for (const { detail } of audit) {
      assert.deepEqual(Object.keys(detail).sort(), ['method', 'reason']);
      assert.doesNotMatch(JSON.stringify(detail), /@|example/);
    }
    assert.deepEqual(audit.map((r) => r.detail.method).sort(), ['google', 'microsoft', 'microsoft', 'microsoft', 'microsoft']);
    assert.ok(audit.map((r) => r.detail.reason).includes('expired'));
  });

  test("a Microsoft Test refused for the tenant says so on the Sign-in settings page (review I3)", async () => {
    await microsoft(true);
    const cookie = await adminSessionCookie();
    const a = await signIn('microsoft', hint('admin-foreign', 'admin@example.org', OTHER), { purpose: 'test', cookie, returnTo: '#/settings/sign-in' });
    assert.equal(a.location, `${APP}/#/settings/sign-in?test=failed&reason=tenant`);
    const unknown = await signIn('microsoft', hint('nobody-oid', 'nobody@example.org', ORG), { purpose: 'test', cookie, returnTo: '#/settings/sign-in' });
    assert.equal(unknown.location, `${APP}/#/settings/sign-in?test=failed&reason=account`);
    assert.equal((await me(cookie)).status, 200, 'a refused test leaves the session as it was');
  });

  test('the emailed proof at first link returns to the page the sign-in started from (review I1)', async () => {
    await microsoft(true);
    const id = await seedUser(t.pool, 'pat@partnerco.example');
    await t.pool.query(`UPDATE users SET outside = true WHERE id = $1`, [id]);
    const a = await signIn('microsoft', hint('pat-oid', 'pat@partnerco.example', OTHER), { returnTo: '#/invitations/abc123' });
    assert.equal(a.location, failed('link_code'));
    assert.deepEqual(await rows(`SELECT return_to FROM link_codes`), [{ return_to: '#/invitations/abc123' }]);
    const res = await fetch(`${t.base}/auth/oidc/link-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieNamed(a, 'kainow_link')! },
      body: JSON.stringify({ code: t.sender.lastLinkCode('pat@partnerco.example') }),
    });
    assert.equal(res.status, 200);
    assert.equal(((await res.json()) as { returnTo: string }).returnTo, '#/invitations/abc123');
  });

  test('sign-ins from one office address are not refused by the callback; starting is limited at 30 a minute (review I2)', async () => {
    await seedUser(t.pool, 'sam@example.org');
    // Twelve complete sign-ins within one minute from one address (before: refused after five).
    for (let i = 0; i < 12; i++) assert.equal((await signIn('microsoft', hint('sam-oid', 'sam@example.org', ORG))).location, signedIn, `sign-in ${i + 1}`);
    const start = () => fetch(`${t.base}/auth/oidc/microsoft/start?purpose=sign_in`, { redirect: 'manual' });
    for (let i = 12; i < 30; i++) assert.equal((await start()).status, 302);
    const refused = await start();
    assert.equal(refused.status, 302);
    assert.equal(refused.headers.get('location'), failed('busy'), 'a browser is sent to the sign-in page, not shown a bare 429');
    t.clock.advanceSeconds(60);
    assert.notEqual((await start()).headers.get('location'), failed('busy'));
  });

  test("an organisation account first matched through the tenant needs its address on an approved domain (review M4)", async () => {
    await seedUser(t.pool, 'lee@legacy.example');
    const a = await signIn('microsoft', hint('lee-oid', 'lee@legacy.example', ORG));
    assert.equal(a.location, failed('staff_use_microsoft'));
    assert.equal((await rows(`SELECT count(*)::int AS n FROM user_identities`))[0].n, 0);
  });

  test("a provider sign-in ends the session the browser held for someone else (review M8)", async () => {
    await seedUser(t.pool, 'sam@example.org');
    const adminCookieNow = await adminSessionCookie();
    const a = await signIn('microsoft', hint('sam-oid', 'sam@example.org', ORG), { cookie: adminCookieNow });
    assert.equal(a.location, signedIn);
    assert.equal((await me(adminCookieNow)).status, 401, "the Administrator's session in this browser has ended");
    assert.equal((await me(cookieNamed(a, 'kainow_session')!)).body.user.email, 'sam@example.org');
    // And at the emailed proof of a first link.
    await microsoft(true);
    const id = await seedUser(t.pool, 'pat@partnerco.example');
    await t.pool.query(`UPDATE users SET outside = true WHERE id = $1`, [id]);
    const samCookie = cookieNamed(a, 'kainow_session')!;
    const pending = await signIn('microsoft', hint('pat-oid', 'pat@partnerco.example', OTHER), { cookie: samCookie });
    assert.equal(pending.location, failed('link_code'));
    assert.equal((await me(samCookie)).status, 200, 'nothing ends until the proof is typed');
    const res = await fetch(`${t.base}/auth/oidc/link-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: `${samCookie}; ${cookieNamed(pending, 'kainow_link')}` },
      body: JSON.stringify({ code: t.sender.lastLinkCode('pat@partnerco.example') }),
    });
    assert.equal(res.status, 200);
    assert.equal((await me(samCookie)).status, 401);
  });

  test('a waiting link of an invited outsider is refused once external partners are turned Off (review M3)', async () => {
    await microsoft(true);
    await t.pool.query(`UPDATE sign_in_settings SET outside_members_allowed = true`);
    const id = await seedUser(t.pool, 'pat@partnerco.example');
    await t.pool.query(`UPDATE users SET outside = true, status = 'invited' WHERE id = $1`, [id]);
    const a = await signIn('microsoft', hint('pat-oid', 'pat@partnerco.example', OTHER));
    assert.equal(a.location, failed('link_code'));
    await t.pool.query(`UPDATE sign_in_settings SET outside_members_allowed = false`);
    const res = await fetch(`${t.base}/auth/oidc/link-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieNamed(a, 'kainow_link')! },
      body: JSON.stringify({ code: t.sender.lastLinkCode('pat@partnerco.example') }),
    });
    assert.equal(res.status, 401);
    assert.equal((await rows(`SELECT count(*)::int AS n FROM user_identities`))[0].n, 0);
    const reasons = (await rows(`SELECT detail->>'reason' AS r FROM audit_events WHERE action = 'auth.sign_in_failed'`)).map((r) => r.r);
    assert.ok(reasons.includes('link_refused'));
  });

  test('one address is refused at the 201st callback in a minute, while another address still gets through (final round)', async () => {
    await t.close();
    t = await startTestApp(undefined, { protectedKeyFile: keyFile(dir), oidcIssuers: fake.issuers(), trustProxy: 1 });
    const from = async (ip: string) =>
      (await fetch(`${t.base}/auth/oidc/microsoft/callback?state=none&code=x`, { redirect: 'manual', headers: { 'X-Forwarded-For': ip } })).headers.get('location');
    for (let i = 0; i < 200; i++) assert.equal(await from('203.0.113.1'), failed('expired'), `callback ${i + 1}`);
    assert.equal(await from('203.0.113.1'), failed('busy'), 'the 201st from one address is refused');
    assert.equal(await from('203.0.113.2'), failed('expired'), 'another address is not affected');
    t.clock.advanceSeconds(60);
    assert.equal(await from('203.0.113.1'), failed('expired'), 'a minute later the address is let through again');
  });

  test("a busy refusal of a Test start returns to the Sign-in settings page (final round)", async () => {
    const start = async (purpose: string) =>
      (await fetch(`${t.base}/auth/oidc/microsoft/start?purpose=${purpose}`, { redirect: 'manual' })).headers.get('location');
    for (let i = 0; i < 30; i++) assert.notEqual(await start('sign_in'), failed('busy'));
    assert.equal(await start('test'), `${APP}/#/settings/sign-in?test=failed&reason=busy`);
    assert.equal(await start('sign_in'), failed('busy'));
  });

  test('a notice that cannot be queued never turns a failing provider into an error page (final round)', async () => {
    await seedUser(t.pool, 'sam@example.org');
    await t.pool.query(`ALTER TABLE notifications RENAME TO notifications_away`);
    try {
      fake.failNextToken('drop');
      const a = await signIn('microsoft', hint('sam-oid', 'sam@example.org', ORG));
      assert.equal(a.status, 302);
      assert.equal(a.location, failed('provider'));
    } finally {
      await t.pool.query(`ALTER TABLE notifications_away RENAME TO notifications`);
    }
  });

  test('a link code keeps no page address once used, replaced, dead or expired; lapsed requests are removed (final round)', async () => {
    await microsoft(true);
    const pat = await seedUser(t.pool, 'pat@partnerco.example');
    const kim = await seedUser(t.pool, 'kim@partnerco.example');
    await t.pool.query(`UPDATE users SET outside = true WHERE id = ANY($1)`, [[pat, kim]]);
    const returnTos = async () => (await rows(`SELECT return_to FROM link_codes ORDER BY created_at, id`)).map((r) => r.return_to);
    const linkCode = (a: Answer, code: string) =>
      fetch(`${t.base}/auth/oidc/link-code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieNamed(a, 'kainow_link')! },
        body: JSON.stringify({ code }),
      });
    // Replaced: a new code for the same person ends the old one, and the old one's page address goes.
    assert.equal((await signIn('microsoft', hint('pat-oid', 'pat@partnerco.example', OTHER), { returnTo: '#/invitations/tok1' })).location, failed('link_code'));
    t.clock.advanceSeconds(61);
    const second = await signIn('microsoft', hint('pat-oid', 'pat@partnerco.example', OTHER), { returnTo: '#/invitations/tok2' });
    assert.equal(second.location, failed('link_code'));
    assert.deepEqual(await returnTos(), [null, '#/invitations/tok2']);
    // Dead of wrong tries.
    const wrong = differentCode(t.sender.lastLinkCode('pat@partnerco.example'));
    for (let i = 0; i < 5; i++) assert.equal((await linkCode(second, wrong)).status, 401);
    assert.deepEqual(await returnTos(), [null, null]);
    // Used: the page is still returned to, but not kept.
    t.clock.advanceSeconds(61);
    const third = await signIn('microsoft', hint('pat-oid-2', 'pat@partnerco.example', OTHER), { returnTo: '#/invitations/tok3' });
    assert.equal(third.location, failed('link_code'));
    const used = await linkCode(third, t.sender.lastLinkCode('pat@partnerco.example'));
    assert.equal(used.status, 200);
    assert.equal(((await used.json()) as { returnTo: string }).returnTo, '#/invitations/tok3');
    assert.deepEqual(await returnTos(), [null, null, null]);
    // Expired: swept at the next start. A started but never answered request is removed once lapsed.
    assert.equal((await signIn('microsoft', hint('kim-oid', 'kim@partnerco.example', OTHER), { returnTo: '#/invitations/tok4' })).location, failed('link_code'));
    assert.equal((await fetch(`${t.base}/auth/oidc/google/start`, { redirect: 'manual' })).status, 302);
    assert.deepEqual(await rows(`SELECT return_to FROM link_codes WHERE user_id = $1`, [kim]), [{ return_to: '#/invitations/tok4' }]);
    t.clock.advanceMinutes(11);
    assert.equal((await fetch(`${t.base}/auth/oidc/google/start`, { redirect: 'manual' })).status, 302);
    assert.deepEqual(await returnTos(), [null, null, null, null]);
    assert.equal((await rows(`SELECT count(*)::int AS n FROM oidc_requests`))[0].n, 1, 'only the request just started is kept');
  });

  /** A fresh emailed-code session cookie for an existing person. */
  async function sessionCookieOf(email: string): Promise<string> {
    await fetch(`${t.base}/auth/request-code`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) });
    const res = await fetch(`${t.base}/auth/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, code: t.sender.lastCode(email) }),
    });
    assert.equal(res.status, 200);
    t.clock.advanceSeconds(61);
    return (res.headers.getSetCookie()[0] ?? '').split(';')[0];
  }
  const adminSessionCookie = () => sessionCookieOf('admin@example.org');
});
