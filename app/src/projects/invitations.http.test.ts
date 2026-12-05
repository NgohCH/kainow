import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from '../common/uuid7';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedProject, seedUser } from '../testing/projects';

describe('project invitations', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let pm: Client;
  let projectId: string;

  beforeEach(async () => {
    t = await startTestApp();
    const admin = await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    await t.pool.query(`INSERT INTO eligible_domains (id, domain, added_by, added_at) VALUES ($1, 'example.com', $2, now())`, [uuidv7(), admin]);
    await seedUser(t.pool, 'pm@example.com');
    pm = await t.signIn('pm@example.com');
    projectId = await seedProject(t.pool, { members: [{ userId: pm.userId, role: 'pm' }] });
  });
  afterEach(async () => {
    await t?.close();
  });

  const invite = (b: object) => pm.request('POST', `/projects/${projectId}/invitations`, { role: 'member', startsOn: '2026-11-09', ...b });
  const tokenFor = async (email: string) => {
    const link = await t.lastInvitationLink(email);
    return link.slice(link.lastIndexOf('/') + 1);
  };

  test('an invitation goes only to an eligible domain, and its link reaches the invitee', async () => {
    const bad = await invite({ email: 'someone@outside.example.net' });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.message, 'That address is not in an eligible organisation domain. External partners are not allowed in this organisation.');
    assert.deepEqual(await t.outbox('someone@outside.example.net'), [], 'a refused invitation leaves no outbox row');
    const made = await invite({ email: 'Lee@EXAMPLE.com' });
    assert.equal(made.status, 201);
    assert.equal(made.body.invitation.email, 'lee@example.com');
    assert.equal(Date.parse(made.body.invitation.expiresAt) - Date.parse(made.body.invitation.issuedAt), 7 * 24 * 3600 * 1000, 'exactly seven days');
    assert.equal(made.body.invitation.token, undefined, 'the token is never returned');
    assert.match(await t.lastInvitationLink('lee@example.com'), /^http:\/\/localhost:3000\/#\/invitations\/[A-Za-z0-9_-]{43}$/);
    const queued = (await t.outbox('lee@example.com'))[0];
    assert.deepEqual([queued.kind, queued.status, queued.project_id, queued.subject], ['invitation', 'queued', projectId, 'You are invited to Project in Kainow']);
    assert.match(queued.text_body, /invited to the project "Project" in Kainow as Member\.[\s\S]*The invitation expires on 2026-11-16 \d\d:\d\d UTC\./);
    const shown = await t.anonymous('GET', `/invitations/by-token/${await tokenFor('lee@example.com')}`);
    assert.equal(shown.status, 200);
    assert.deepEqual(Object.keys(shown.body.invitation).sort(), ['email', 'expiresAt', 'expiresOn', 'kind', 'outside', 'projectName', 'role', 'startsOn', 'status']);
    assert.equal(shown.body.invitation.outside, false);
  });

  test('the invitation page learns that an address is outside, so it offers no emailed code (review M5)', async () => {
    await t.pool.query(`UPDATE sign_in_settings SET outside_members_allowed = true`);
    assert.equal((await invite({ email: 'jane@partnerco.example' })).status, 201);
    const shown = await t.anonymous('GET', `/invitations/by-token/${await tokenFor('jane@partnerco.example')}`);
    assert.equal(shown.status, 200);
    assert.equal(shown.body.invitation.outside, true);
  });

  test('the invite form asks whether an address is outside, and whether that is allowed now', async () => {
    const ask = (email: string, who: Client = pm) => who.request('POST', `/projects/${projectId}/invitations/check`, { email });
    let r = await ask('lee@example.com');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { outside: false, allowed: true });
    r = await ask('Jane@PartnerCo.example');
    assert.deepEqual(r.body, { outside: true, allowed: false }, 'the switch is Off');
    await t.pool.query(`UPDATE sign_in_settings SET outside_members_allowed = true`);
    assert.deepEqual((await ask('jane@partnerco.example')).body, { outside: true, allowed: true });
    assert.equal((await ask('not an address')).status, 400);
    assert.equal((await t.pool.query(`SELECT 1 FROM invitations`)).rowCount, 0, 'asking writes nothing');
  });

  test('only someone who may invite here can ask, and a stranger learns nothing of the project', async () => {
    await seedUser(t.pool, 'plain@example.com');
    const member = await t.signIn('plain@example.com');
    await t.pool.query(`INSERT INTO memberships (id, project_id, user_id, role, starts_on) VALUES ($1, $2, $3, 'member', '2026-11-01')`, [uuidv7(), projectId, member.userId]);
    const asMember = await member.request('POST', `/projects/${projectId}/invitations/check`, { email: 'x@partnerco.example' });
    assert.equal(asMember.status, 403);
    await seedUser(t.pool, 'stranger@example.com');
    const stranger = await t.signIn('stranger@example.com');
    const asStranger = await stranger.request('POST', `/projects/${projectId}/invitations/check`, { email: 'x@partnerco.example' });
    assert.equal(asStranger.status, 404);
  });

  test('a new person requests a code, signs in and accepts; the membership follows the invitation dates', async () => {
    await invite({ email: 'lee@example.com', displayName: 'Lee Wong', startsOn: '2026-12-01' });
    const lee = await t.signIn('lee@example.com');
    assert.equal((await t.pool.query(`SELECT role, display_name FROM users WHERE id = $1`, [lee.userId])).rows[0].display_name, 'Lee Wong');
    const ok = await lee.request('POST', `/invitations/by-token/${await tokenFor('lee@example.com')}/accept`);
    assert.equal(ok.status, 200);
    assert.equal(ok.body.membership.state, 'scheduled');
    assert.equal((await lee.request('GET', `/projects/${projectId}`)).status, 404, 'no access before the start date');
    const again = await lee.request('POST', `/invitations/by-token/${await tokenFor('lee@example.com')}/accept`);
    assert.equal(again.status, 409);
    assert.equal(again.body.message, 'This invitation link is no longer valid.');
  });

  test('an existing account accepts and is Active today', async () => {
    await seedUser(t.pool, 'sam@example.com');
    await invite({ email: 'sam@example.com' });
    const sam = await t.signIn('sam@example.com');
    const r = await sam.request('POST', `/invitations/by-token/${await tokenFor('sam@example.com')}/accept`);
    assert.equal(r.body.membership.state, 'active');
    assert.equal((await sam.request('GET', `/projects/${projectId}`)).status, 200);
  });

  test('an address without an invitation or account still gets no code', async () => {
    await t.anonymous('POST', '/auth/request-code', { email: 'nobody@example.com' });
    assert.throws(() => t.sender.lastCode('nobody@example.com'));
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM users WHERE email = 'nobody@example.com'`)).rows[0].n, 0);
  });

  test('decline, revoke and resend', async () => {
    await invite({ email: 'lee@example.com' });
    const first = await tokenFor('lee@example.com');
    t.clock.advanceSeconds(60); // so the resend is issued later; ids are not ordered within one millisecond
    const resent = await pm.request('POST', `/invitations/${(await t.pool.query(`SELECT id FROM invitations`)).rows[0].id}/resend`);
    assert.equal(resent.status, 201);
    const second = await tokenFor('lee@example.com');
    assert.notEqual(first, second);
    const lee = await t.signIn('lee@example.com');
    const old = await lee.request('POST', `/invitations/by-token/${first}/accept`);
    assert.equal(old.status, 409);
    assert.equal(old.body.message, 'This invitation link is no longer valid.');
    assert.equal((await lee.request('POST', `/invitations/by-token/${second}/decline`)).status, 200);
    assert.equal((await t.pool.query(`SELECT status FROM invitations ORDER BY issued_at, id`)).rows.map((r) => r.status).join(','), 'replaced,declined');

    await invite({ email: 'kim@example.com' });
    const kimInvitation = (await t.pool.query(`SELECT id FROM invitations WHERE email = 'kim@example.com'`)).rows[0].id;
    assert.equal((await pm.request('POST', `/invitations/${kimInvitation}/revoke`)).status, 200);
    const kim = await t.signIn('kim@example.com').catch(() => null);
    assert.equal(kim, null, 'a revoked invitation no longer opens sign-in for a new address');
  });

  test('an invitation expires exactly seven days after it was sent', async () => {
    const SIGN_IN_STEP = 61_000; // signIn moves the clock forward by this much
    const expiryOf = async (email: string) =>
      ((await t.pool.query(`SELECT expires_at FROM invitations WHERE email = $1`, [email])).rows[0].expires_at as Date).getTime();

    await seedUser(t.pool, 'sam@example.com');
    await invite({ email: 'sam@example.com' });
    const samToken = await tokenFor('sam@example.com');
    t.clock.ms = (await expiryOf('sam@example.com')) - 1000 - SIGN_IN_STEP;
    const sam = await t.signIn('sam@example.com');
    assert.equal((await sam.request('POST', `/invitations/by-token/${samToken}/accept`)).status, 200, 'one second before expiry');

    t.clock.ms = Date.UTC(2026, 10, 9, 3, 0, 0);
    pm = await t.signIn('pm@example.com');
    await invite({ email: 'kim@example.com' });
    const kimToken = await tokenFor('kim@example.com');
    t.clock.ms = (await expiryOf('kim@example.com')) - SIGN_IN_STEP;
    const kim = await t.signIn('kim@example.com');
    const late = await kim.request('POST', `/invitations/by-token/${kimToken}/accept`);
    assert.equal(late.status, 409, 'exactly at expiry');
    assert.equal(late.body.message, 'This invitation has expired. Ask for a new one.');
  });

  test('acceptance is refused while Deferred or Closed, and for a different signed-in address', async () => {
    await seedUser(t.pool, 'sam@example.com');
    await seedUser(t.pool, 'other@example.com');
    await invite({ email: 'sam@example.com' });
    const token = await tokenFor('sam@example.com');
    const other = await t.signIn('other@example.com');
    const wrong = await other.request('POST', `/invitations/by-token/${token}/accept`);
    assert.equal(wrong.status, 403);
    assert.equal(wrong.body.message, 'This invitation was sent to a different email address.');

    const sam = await t.signIn('sam@example.com');
    await t.pool.query(`UPDATE projects SET status = 'deferred' WHERE id = $1`, [projectId]);
    const deferred = await sam.request('POST', `/invitations/by-token/${token}/accept`);
    assert.equal(deferred.status, 409);
    assert.equal(deferred.body.message, 'Invitations cannot be accepted while the project is Deferred or Closed.');
    await t.pool.query(`UPDATE projects SET status = 'draft' WHERE id = $1`, [projectId]);
    await t.pool.query(`UPDATE eligible_domains SET removed_at = now(), removed_by = $1`, [pm.userId]);
    // An existing organisation account stays an organisation person when its domain is removed (spec 4.1).
    const removed = await sam.request('POST', `/invitations/by-token/${token}/accept`);
    assert.equal(removed.status, 200, JSON.stringify(removed.body));
  });

  test('a Member cannot invite, and nobody can invite while the project is Deferred', async () => {
    await seedUser(t.pool, 'mem@example.com');
    const mem = await t.signIn('mem@example.com');
    await t.pool.query(`INSERT INTO memberships (id, project_id, user_id, role, starts_on) VALUES ($1, $2, $3, 'member', '2026-11-01')`, [uuidv7(), projectId, mem.userId]);
    assert.equal((await mem.request('POST', `/projects/${projectId}/invitations`, { email: 'x@example.com', role: 'member', startsOn: '2026-11-09' })).status, 403);
    await t.pool.query(`UPDATE projects SET status = 'deferred' WHERE id = $1`, [projectId]);
    assert.equal((await invite({ email: 'y@example.com' })).status, 403);
  });

  describe('external partners (spec 5)', () => {
    const allow = (on: boolean) => t.pool.query(`UPDATE sign_in_settings SET outside_members_allowed = $1`, [on]);
    // Outside accounts have no emailed code, so the session is made while the account is briefly marked as an organisation one.
    const signInOutsider = async (email: string) => {
      await t.pool.query(`UPDATE users SET outside = false WHERE email = $1`, [email]);
      const c = await t.signIn(email);
      await t.pool.query(`UPDATE users SET outside = true WHERE email = $1`, [email]);
      return c;
    };
    const accept = (c: Client, token: string) => c.request('POST', `/invitations/by-token/${token}/accept`);

    test('inviting partnerco.example as Member is refused with the switch Off and accepted with it On', async () => {
      const off = await invite({ email: 'lee@partnerco.example' });
      assert.deepEqual([off.status, off.body.message], [400, 'That address is not in an eligible organisation domain. External partners are not allowed in this organisation.']);
      assert.deepEqual(await t.outbox('lee@partnerco.example'), []);
      await allow(true);
      const on = await invite({ email: 'lee@partnerco.example' });
      assert.equal(on.status, 201, JSON.stringify(on.body));
      assert.equal((await t.outbox('lee@partnerco.example')).length, 1);
    });

    test('inviting an outsider as deputy_pm is refused with "External partners can only be Members."', async () => {
      await allow(true);
      const r = await invite({ email: 'lee@partnerco.example', role: 'deputy_pm' });
      assert.deepEqual([r.status, r.body.message], [400, 'External partners can only be Members.']);
      assert.deepEqual(await t.outbox('lee@partnerco.example'), []);
    });

    test('the invitation email to an outside address explains, step by step, how to sign in with their own address', async () => {
      await allow(true);
      await invite({ email: 'lee@partnerco.example' });
      await invite({ email: 'kim@example.com' });
      const outside = (await t.outbox('lee@partnerco.example'))[0];
      assert.match(outside.text_body, /HOW TO SIGN IN/);
      assert.match(outside.text_body, /a Google or Microsoft account whose sign-in name is this email address: lee@partnerco\.example/);
      assert.match(outside.text_body, /You do not need a Gmail or Outlook mailbox/);
      assert.match(outside.text_body, /accounts\.google\.com\/signup/);
      assert.match(outside.text_body, /signup\.live\.com/);
      assert.match(outside.text_body, /2-step verification/);
      assert.match(outside.text_body, /has invited you to the project "Project"/);
      assert.match(outside.text_body, /http:\/\/localhost:3000\n/, 'it links to the sign-in page');
      assert.doesNotMatch(outside.text_body, /code Kainow emails you/);
      const inside = (await t.outbox('kim@example.com'))[0];
      assert.match(inside.text_body, /sign in with the code Kainow emails you/, 'the organisation wording is unchanged');
    });

    test('resending an outside invitation after the switch is turned Off is refused', async () => {
      await allow(true);
      const made = await invite({ email: 'lee@partnerco.example' });
      await allow(false);
      const r = await pm.request('POST', `/invitations/${made.body.invitation.id}/resend`);
      assert.deepEqual([r.status, r.body.message], [400, 'That address is not in an eligible organisation domain. External partners are not allowed in this organisation.']);
      assert.equal((await t.outbox('lee@partnerco.example')).length, 1, 'nothing more was sent');
    });

    test('an open outside invitation cannot be accepted after the switch is turned Off', async () => {
      await allow(true);
      await invite({ email: 'lee@partnerco.example' });
      const token = await tokenFor('lee@partnerco.example');
      await t.pool.query(`INSERT INTO users (id, email, display_name, role, status, outside, created_at, updated_at) VALUES ($1, 'lee@partnerco.example', 'Lee', 'member', 'invited', true, now(), now())`, [uuidv7()]);
      const lee = await signInOutsider('lee@partnerco.example');
      await allow(false);
      const r = await accept(lee, token);
      assert.deepEqual([r.status, r.body.message], [409, 'This invitation link is no longer valid.']);
      await allow(true);
      assert.equal((await accept(lee, token)).status, 200, 'and works again with the switch On');
    });

    test("an existing account's outside mark decides, not the domain as it is now", async () => {
      // An outside-marked account whose domain is approved later is still outside: Member only.
      await t.pool.query(`INSERT INTO users (id, email, display_name, role, status, outside, created_at, updated_at) VALUES ($1, 'ola@newdomain.example', 'Ola', 'member', 'active', true, now(), now())`, [uuidv7()]);
      await t.pool.query(`INSERT INTO eligible_domains (id, domain, added_by, added_at) VALUES ($1, 'newdomain.example', $2, now())`, [uuidv7(), pm.userId]);
      await allow(true);
      const r = await invite({ email: 'ola@newdomain.example', role: 'deputy_pm' });
      assert.deepEqual([r.status, r.body.message], [400, 'External partners can only be Members.']);
      // An organisation account whose domain was removed is still an organisation person: no switch needed.
      await seedUser(t.pool, 'old@gone.example');
      await allow(false);
      const ok = await invite({ email: 'old@gone.example' });
      assert.equal(ok.status, 201, JSON.stringify(ok.body));
    });

    test('accept by an outsider checks the switch, the account and the role, not the domain', async () => {
      await allow(true);
      await invite({ email: 'lee@partnerco.example' });
      const token = await tokenFor('lee@partnerco.example');
      await t.pool.query(`INSERT INTO users (id, email, display_name, role, status, outside, created_at, updated_at) VALUES ($1, 'lee@partnerco.example', 'Lee', 'member', 'invited', true, now(), now())`, [uuidv7()]);
      const lee = await signInOutsider('lee@partnerco.example');
      // The role is no longer Member.
      await t.pool.query(`UPDATE invitations SET role = 'deputy_pm' WHERE email = 'lee@partnerco.example'`);
      const wrongRole = await accept(lee, token);
      assert.deepEqual([wrongRole.status, wrongRole.body.message], [409, 'External partners can only be Members.']);
      await t.pool.query(`UPDATE invitations SET role = 'member' WHERE email = 'lee@partnerco.example'`);
      // A disabled account.
      await t.pool.query(`UPDATE users SET status = 'disabled' WHERE email = 'lee@partnerco.example'`);
      const disabled = await accept(lee, token);
      assert.deepEqual([disabled.status, disabled.body.message], [401, 'Unauthorized']);
      await t.pool.query(`UPDATE users SET status = 'active' WHERE email = 'lee@partnerco.example'`);
      // No approved domain covers the address, and it is accepted.
      const ok = await accept(lee, token);
      assert.equal(ok.status, 200, JSON.stringify(ok.body));
      assert.equal(ok.body.membership.role, 'member');
    });
  });
});
