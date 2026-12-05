import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from '../common/uuid7';
import { keyFile } from '../testing/ai-connections';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedProject, seedUser } from '../testing/projects';
import { SignInSettingsService, microsoftReady, outsiderProviderReady } from './sign-in-settings.service';

const SECRET = 'client-secret-test-value-AAAA-0123456789';
const SECRET_2 = 'client-secret-test-value-BBBB-0123456789';
const TENANT = '11111111-2222-3333-4444-555555555555';
const CLIENT = '66666666-7777-8888-9999-000000000000';
const GOOGLE_CLIENT = '1234567890-abcdef.apps.googleusercontent.com';
const OUTSIDE_FIRST = 'Set up Google sign-in, or Microsoft sign-in for other organisations, first.';
const reason = 'Setting up sign-in';

describe('sign-in settings over HTTP', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let dir: string;
  let admin: Client;
  let member: Client;
  let adminId: string;
  const rows = async (sql: string, params: unknown[] = []) => (await t.pool.query(sql, params)).rows;
  const svc = () => t.app.get(SignInSettingsService);
  const msOnly = (others = false) => admin.request('PUT', '/admin/sign-in/microsoft', { tenantId: TENANT, clientId: CLIENT, acceptsOtherOrganisations: others, reason });
  const msSecret = (s = SECRET) => admin.request('PUT', '/admin/sign-in/microsoft/secret', { clientSecret: s, reason });
  const setUpMicrosoft = async (others = false) => {
    assert.equal((await msOnly(others)).status, 200);
    assert.equal((await msSecret()).status, 200);
  };
  const setUpGoogle = async () => {
    assert.equal((await admin.request('PUT', '/admin/sign-in/google', { clientId: GOOGLE_CLIENT, reason })).status, 200);
    assert.equal((await admin.request('PUT', '/admin/sign-in/google/secret', { clientSecret: SECRET, reason })).status, 200);
  };
  const asMicrosoftSession = () => t.pool.query(`UPDATE sessions SET method = 'microsoft' WHERE user_id = $1`, [adminId]);

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'kainow-signin-'));
    t = await startTestApp(undefined, { protectedKeyFile: keyFile(dir) });
    adminId = await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    await seedUser(t.pool, 'member@example.org');
    admin = await t.signIn('admin@example.org');
    member = await t.signIn('member@example.org');
  });
  afterEach(async () => {
    await t?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  test('a Member gets 403 on every route', async () => {
    const calls: Array<[string, string, unknown?]> = [
      ['GET', '/admin/sign-in'],
      ['PUT', '/admin/sign-in/microsoft', { tenantId: TENANT, clientId: CLIENT, acceptsOtherOrganisations: false, reason }],
      ['PUT', '/admin/sign-in/microsoft/secret', { clientSecret: SECRET, reason }],
      ['DELETE', '/admin/sign-in/microsoft', { reason }],
      ['PUT', '/admin/sign-in/google', { clientId: GOOGLE_CLIENT, reason }],
      ['PUT', '/admin/sign-in/google/secret', { clientSecret: SECRET, reason }],
      ['DELETE', '/admin/sign-in/google', { reason }],
      ['PUT', '/admin/sign-in/email-codes', { everyday: false, reason }],
      ['GET', '/admin/outside-members/preview'],
      ['PUT', '/admin/outside-members', { allowed: true, reason }],
    ];
    for (const [m, p, b] of calls) assert.equal((await member.request(m, p, b)).status, 403, `${m} ${p}`);
  });

  test('the view starts empty with the redirect addresses, and changes need a reason', async () => {
    const got = await admin.request('GET', '/admin/sign-in');
    assert.equal(got.status, 200);
    assert.deepEqual(got.body, {
      microsoft: { tenantId: null, clientId: null, acceptsOtherOrganisations: false, hasSecret: false, redirectUri: got.body.microsoft.redirectUri },
      google: { clientId: null, hasSecret: false, redirectUri: got.body.google.redirectUri },
      emailCodesEveryday: true,
      outsideMembersAllowed: false,
      sessionMethod: 'email_code',
    });
    assert.match(got.body.microsoft.redirectUri, /\/api\/auth\/oidc\/microsoft\/callback$/);
    assert.match(got.body.google.redirectUri, /\/api\/auth\/oidc\/google\/callback$/);
    assert.equal((await admin.request('PUT', '/admin/sign-in/microsoft', { tenantId: TENANT, clientId: CLIENT, acceptsOtherOrganisations: false })).status, 400);
    assert.equal((await admin.request('PUT', '/admin/sign-in/microsoft', { tenantId: 'has space', clientId: CLIENT, acceptsOtherOrganisations: false, reason })).status, 400);
    assert.equal((await admin.request('PUT', '/admin/sign-in/microsoft', { tenantId: TENANT, clientId: CLIENT, acceptsOtherOrganisations: 'yes', reason })).status, 400);
    assert.equal((await admin.request('PUT', '/admin/sign-in/email-codes', { everyday: true })).status, 400);
    assert.equal((await admin.request('PUT', '/admin/outside-members', { allowed: false })).status, 400);
  });

  test('turning everyday codes Off is refused unless Microsoft is set up and this session signed in with Microsoft', async () => {
    const off = () => admin.request('PUT', '/admin/sign-in/email-codes', { everyday: false, reason: 'Provider sign-in is working' });
    assert.equal((await off()).status, 409); // nothing set up
    await setUpMicrosoft();
    assert.equal((await off()).status, 409); // set up, but this session came in with an emailed code
    assert.equal((await rows(`SELECT email_codes_everyday FROM sign_in_settings`))[0].email_codes_everyday, true);
    await asMicrosoftSession();
    assert.equal((await off()).status, 200);
    assert.equal((await admin.request('GET', '/admin/sign-in')).body.emailCodesEveryday, false);
    assert.equal((await admin.request('PUT', '/admin/sign-in/email-codes', { everyday: true, reason: 'Back on' })).status, 200);
    assert.equal((await admin.request('GET', '/admin/sign-in')).body.emailCodesEveryday, true);
  });

  test('a Microsoft session alone is not enough: Microsoft must be fully set up', async () => {
    await asMicrosoftSession();
    await msOnly(); // no secret yet
    assert.equal((await admin.request('PUT', '/admin/sign-in/email-codes', { everyday: false, reason })).status, 409);
  });

  test('removing Microsoft is refused while everyday codes are Off', async () => {
    await setUpMicrosoft();
    await asMicrosoftSession();
    assert.equal((await admin.request('PUT', '/admin/sign-in/email-codes', { everyday: false, reason })).status, 200);
    assert.equal((await admin.request('DELETE', '/admin/sign-in/microsoft', { reason })).status, 409);
    assert.equal((await admin.request('GET', '/admin/sign-in')).body.microsoft.clientId, CLIENT);
    assert.equal((await admin.request('PUT', '/admin/sign-in/email-codes', { everyday: true, reason })).status, 200);
    assert.equal((await admin.request('DELETE', '/admin/sign-in/microsoft', { reason })).status, 200);
    const v = (await admin.request('GET', '/admin/sign-in')).body.microsoft;
    assert.deepEqual([v.tenantId, v.clientId, v.hasSecret, v.acceptsOtherOrganisations], [null, null, false, false]);
    assert.equal((await rows(`SELECT microsoft_secret_ciphertext FROM sign_in_settings`))[0].microsoft_secret_ciphertext, null);
  });

  test('Allow external partners On is refused until Google or Microsoft-with-others is set up', async () => {
    const on = () => admin.request('PUT', '/admin/outside-members', { allowed: true, reason: 'Partners join projects' });
    let r = await on();
    assert.equal(r.status, 409);
    assert.equal(r.body.message, OUTSIDE_FIRST);
    await setUpMicrosoft(false); // staff only
    assert.equal((await on()).status, 409);
    await msOnly(true);
    assert.equal((await on()).status, 200);
    assert.equal((await admin.request('GET', '/admin/sign-in')).body.outsideMembersAllowed, true);
    assert.equal((await admin.request('PUT', '/admin/outside-members', { allowed: false, reason: 'Stop' })).status, 200);
    await admin.request('DELETE', '/admin/sign-in/microsoft', { reason });
    await setUpGoogle();
    r = await on();
    assert.equal(r.status, 200);
  });

  test('google with only an id and no secret does not count as set up', async () => {
    assert.equal((await admin.request('PUT', '/admin/sign-in/google', { clientId: GOOGLE_CLIENT, reason })).status, 200);
    assert.equal((await admin.request('PUT', '/admin/outside-members', { allowed: true, reason })).status, 409);
  });

  test('removing the last outsider-capable connection is refused while external partners are allowed', async () => {
    await setUpMicrosoft(true);
    await setUpGoogle();
    assert.equal((await admin.request('PUT', '/admin/outside-members', { allowed: true, reason })).status, 200);
    // Google can go while Microsoft-with-others stays.
    assert.equal((await admin.request('DELETE', '/admin/sign-in/google', { reason })).status, 200);
    // Now Microsoft is the last: neither deleting it nor turning "others" off is allowed.
    assert.equal((await admin.request('DELETE', '/admin/sign-in/microsoft', { reason })).status, 409);
    assert.equal((await msOnly(false)).status, 409);
    assert.equal((await admin.request('GET', '/admin/sign-in')).body.microsoft.acceptsOtherOrganisations, true);
    // With the switch Off, both are fine.
    assert.equal((await admin.request('PUT', '/admin/outside-members', { allowed: false, reason })).status, 200);
    assert.equal((await msOnly(false)).status, 200);
  });

  test('secrets are never returned, are stored sealed, and the audit rows hold no secret', async () => {
    await setUpMicrosoft();
    await setUpGoogle();
    await msSecret(SECRET_2);
    const view = await admin.request('GET', '/admin/sign-in');
    assert.equal(view.body.microsoft.hasSecret, true);
    assert.equal(view.body.google.hasSecret, true);
    const stored = await rows(`SELECT * FROM sign_in_settings`);
    assert.ok(Buffer.isBuffer(stored[0].microsoft_secret_ciphertext));
    assert.ok(!Buffer.from(stored[0].microsoft_secret_ciphertext).includes(Buffer.from(SECRET_2)));
    const audits = await rows(`SELECT action, actor_user_id, detail FROM audit_events WHERE action = 'sign_in_settings.changed' ORDER BY occurred_at`);
    assert.ok(audits.length >= 4);
    assert.equal(audits[0].actor_user_id, adminId);
    assert.ok(audits.some((a) => (a.detail.fields as string[]).includes('microsoftSecret')));
    assert.ok(audits.every((a) => typeof a.detail.reason === 'string'));
    const everything = JSON.stringify([view.body, audits, await rows(`SELECT detail FROM audit_events`)]);
    for (const s of [SECRET, SECRET_2]) assert.ok(!everything.includes(s));
    // A bad secret is refused without echoing it.
    const bad = await admin.request('PUT', '/admin/sign-in/google/secret', { clientSecret: 'short', reason });
    assert.equal(bad.status, 400);
    assert.ok(!JSON.stringify(bad.body).includes('short'));
    assert.equal(await svc().providerSecret('microsoft'), SECRET_2);
    assert.equal(await svc().providerSecret('google'), SECRET);
  });

  test('saving a secret is refused with a plain message when the protected key is not loaded', async () => {
    await t.close();
    t = await startTestApp();
    adminId = await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    admin = await t.signIn('admin@example.org');
    const r = await msSecret();
    assert.equal(r.status, 409);
    assert.match(r.body.message, /protected key/i);
    assert.equal((await rows(`SELECT microsoft_secret_ciphertext FROM sign_in_settings`))[0].microsoft_secret_ciphertext, null);
  });

  test('the preview counts outside people with an Active or Scheduled membership, and open outside invitations', async () => {
    const pm = await seedUser(t.pool, 'pm@example.org');
    const outA = await seedUser(t.pool, 'a@gmail.example');
    const outB = await seedUser(t.pool, 'b@partnerco.example');
    const outC = await seedUser(t.pool, 'c@partnerco.example');
    const outD = await seedUser(t.pool, 'd@partnerco.example');
    await t.pool.query(`UPDATE users SET outside = true WHERE id = ANY($1)`, [[outA, outB, outC, outD]]);
    const projectId = await seedProject(t.pool, {
      status: 'active',
      members: [
        { userId: pm, role: 'pm' },
        { userId: member.userId, role: 'member' }, // inside: not counted
        { userId: outA, role: 'member' }, // active
        { userId: outA, role: 'sponsor' }, // same person again: counted once
        { userId: outB, role: 'member', startsOn: '2026-12-30' }, // scheduled
        { userId: outC, role: 'member', revoked: true }, // revoked: not counted
        { userId: outD, role: 'member', expiresOn: '2026-11-01' }, // expired: not counted
      ],
    });
    await t.pool.query(`INSERT INTO eligible_domains (id, domain, added_by, added_at) VALUES ($1, 'example.org', $2, now())`, [uuidv7(), adminId]);
    const inv = (email: string, status: string, expiresAt: string) =>
      t.pool.query(
        `INSERT INTO invitations (id, project_id, email, role, starts_on, invited_by, token_hash, issued_at, expires_at, status)
         VALUES ($1, $2, $3, 'member', '2026-11-09', $4, $5, '2026-11-08T00:00:00Z', $6, $7)`,
        [uuidv7(), projectId, email, pm, uuidv7(), expiresAt, status],
      );
    await inv('new1@gmail.example', 'invited', '2026-11-20T00:00:00Z'); // counted
    await inv('new2@partnerco.example', 'invited', '2026-11-20T00:00:00Z'); // counted
    await inv('late@partnerco.example', 'invited', '2026-11-01T00:00:00Z'); // expired
    await inv('done@partnerco.example', 'accepted', '2026-11-20T00:00:00Z'); // not open
    await inv('staff@example.org', 'invited', '2026-11-20T00:00:00Z'); // eligible domain
    const r = await admin.request('GET', '/admin/outside-members/preview');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { activeOrScheduled: 2, openInvitations: 2 });
  });

  test('removing a provider that is not set up writes nothing', async () => {
    const count = async () => (await rows(`SELECT count(*)::int AS n FROM audit_events WHERE action = 'sign_in_settings.changed'`))[0].n;
    const before = await count();
    assert.equal((await admin.request('DELETE', '/admin/sign-in/microsoft', { reason })).status, 200);
    assert.equal((await admin.request('DELETE', '/admin/sign-in/google', { reason })).status, 200);
    assert.equal(await count(), before);
    assert.equal((await rows(`SELECT updated_at FROM sign_in_settings`))[0].updated_at, null);
  });

  test('the readiness helpers follow the rules', () => {
    const base = {
      microsoft: { tenantId: null, clientId: null, acceptsOtherOrganisations: false, hasSecret: false },
      google: { clientId: null, hasSecret: false },
      emailCodesEveryday: true,
      outsideMembersAllowed: false,
    };
    assert.equal(microsoftReady(base), false);
    assert.equal(outsiderProviderReady(base), false);
    const ms = { ...base, microsoft: { tenantId: 'x', clientId: 'y', acceptsOtherOrganisations: false, hasSecret: true } };
    assert.equal(microsoftReady(ms), true);
    assert.equal(outsiderProviderReady(ms), false);
    assert.equal(outsiderProviderReady({ ...ms, microsoft: { ...ms.microsoft, acceptsOtherOrganisations: true } }), true);
    assert.equal(outsiderProviderReady({ ...base, google: { clientId: 'g', hasSecret: true } }), true);
    assert.equal(outsiderProviderReady({ ...base, google: { clientId: 'g', hasSecret: false } }), false);
  });
});
