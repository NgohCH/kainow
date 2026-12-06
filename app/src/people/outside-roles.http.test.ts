import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from '../common/uuid7';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedDepartment, seedProject, seedUser } from '../testing/projects';
import { allowExampleDomain, markParent } from '../testing/sub-projects';

const ONLY_MEMBERS = 'External partners can only be Members.';

describe('external partners hold only the Member role', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let admin: Client;
  let adminId: string;
  let projectId: string;
  const ids: Record<string, string> = {};

  beforeEach(async () => {
    t = await startTestApp();
    adminId = await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    await allowExampleDomain(t.pool, adminId);
    for (const p of ['pm', 'owner', 'sponsor', 'mem']) ids[p] = await seedUser(t.pool, `${p}@example.org`);
    ids.out = await seedUser(t.pool, 'out@partnerco.example');
    await t.pool.query(`UPDATE users SET outside = true WHERE id = $1`, [ids.out]);
    projectId = await seedProject(t.pool, {
      status: 'active',
      name: 'Apollo',
      members: [{ userId: ids.pm, role: 'pm' }, { userId: ids.owner, role: 'owner' }, { userId: ids.sponsor, role: 'sponsor' }, { userId: ids.mem, role: 'member' }],
    });
    admin = await t.signIn('admin@example.org');
  });
  afterEach(async () => {
    await t?.close();
  });

  const refused = (r: { status: number; body: any }) => assert.deepEqual([r.status, r.body.message], [403, ONLY_MEMBERS], JSON.stringify(r.body));

  for (const role of ['pm', 'deputy_pm', 'owner', 'sponsor']) {
    test(`appointing an external partner as ${role} is refused`, async () => {
      // Who may appoint differs by role: an Administrator appoints a Project Manager or Owner, the Owner the others.
      const by = role === 'pm' || role === 'owner' ? admin : await t.signIn('owner@example.org');
      refused(await by.request('POST', `/projects/${projectId}/members`, { userId: ids.out, role, startsOn: '2026-11-09' }));
      assert.equal((await t.pool.query(`SELECT 1 FROM memberships WHERE user_id = $1`, [ids.out])).rowCount, 0);
    });
  }

  test('appointing an external partner as a Member is still allowed', async () => {
    const owner = await t.signIn('owner@example.org');
    const r = await owner.request('POST', `/projects/${projectId}/members`, { userId: ids.out, role: 'member', startsOn: '2026-11-09' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
  });

  test('a handover to an outside address is refused', async () => {
    const pm = await t.signIn('pm@example.org');
    const r = await pm.request('POST', `/projects/${projectId}/handover`, { email: 'out@partnerco.example', outgoingRole: 'member' });
    assert.equal(r.status, 400, 'refused while external partners are not allowed');
    await t.pool.query(`UPDATE sign_in_settings SET outside_members_allowed = true`);
    const again = await pm.request('POST', `/projects/${projectId}/handover`, { email: 'out@partnerco.example', outgoingRole: 'member' });
    assert.deepEqual([again.status, again.body.message], [400, ONLY_MEMBERS], JSON.stringify(again.body));
  });

  test('Audit and Oversight grant requests for an external partner are refused', async () => {
    const owner = await t.signIn('owner@example.org');
    for (const kind of ['audit', 'oversight']) {
      refused(await owner.request('POST', `/projects/${projectId}/grants`, { userId: ids.out, kind, purpose: 'Review', scope: 'Everything', startsOn: '2026-11-09' }));
    }
    assert.equal((await t.pool.query(`SELECT 1 FROM access_grants`)).rowCount, 0);
  });

  test('a leadership grant for an external partner is refused', async () => {
    refused(await admin.request('POST', '/admin/leadership-grants', { userId: ids.out, scope: { kind: 'organisation' }, startsOn: '2026-11-09', reason: 'Oversight' }));
    assert.equal((await t.pool.query(`SELECT 1 FROM leadership_grants`)).rowCount, 0);
  });

  test('designating an external partner as a security reviewer is refused', async () => {
    refused(await admin.request('POST', `/security/reviewers/${ids.out}/designate`, { reason: 'Review' }));
    assert.equal((await t.pool.query(`SELECT security_reviewer FROM users WHERE id = $1`, [ids.out])).rows[0].security_reviewer, false);
  });

  test('making an external partner a storage Administrator is refused', async () => {
    refused(await admin.request('POST', '/admin/storage/admins', { userId: ids.out, reason: 'Storage' }));
    assert.equal((await t.pool.query(`SELECT 1 FROM storage_admins`)).rowCount, 0);
  });

  test('making an external partner a resource catalogue maintainer is refused', async () => {
    refused(await admin.request('POST', '/admin/resources/maintainers', { userId: ids.out, reason: 'Catalogue' }));
    assert.equal((await t.pool.query(`SELECT 1 FROM resource_catalogue_maintainers`)).rowCount, 0);
  });

  test('marking an external partner as a sub-project lead is refused', async () => {
    const dept = await seedDepartment(t.pool, 'Registry');
    const parent = await seedProject(t.pool, { status: 'active', name: 'Parent', departmentId: dept, members: [{ userId: ids.pm, role: 'pm' }, { userId: ids.owner, role: 'owner' }] });
    await markParent(t.pool, parent);
    const sub = await seedProject(t.pool, { status: 'active', name: 'Sub', departmentId: dept, members: [] });
    await t.pool.query(`UPDATE projects SET parent_id = $2 WHERE id = $1`, [sub, parent]);
    // An outside Deputy cannot be made through the API; this one is written straight in, as an older record might be.
    const membershipId = uuidv7();
    await t.pool.query(`INSERT INTO memberships (id, project_id, user_id, role, starts_on) VALUES ($1, $2, $3, 'deputy_pm', '2026-11-01')`, [membershipId, sub, ids.out]);
    const pm = await t.signIn('pm@example.org');
    refused(await pm.request('POST', `/projects/${parent}/sub-projects/${sub}/lead`, { membershipId }));
    assert.equal((await t.pool.query(`SELECT 1 FROM memberships WHERE id = $1 AND is_lead`, [membershipId])).rowCount, 0);
  });

  test('an ended role or grant of an outside account cannot be revived by a later date, a restore or an extension', async () => {
    const owner = await t.signIn('owner@example.org');
    const old = uuidv7();
    await t.pool.query(`INSERT INTO memberships (id, project_id, user_id, role, starts_on, expires_on) VALUES ($1, $2, $3, 'deputy_pm', '2026-11-01', '2026-11-05')`, [old, projectId, ids.out]);
    refused(await owner.request('POST', `/memberships/${old}/extend`, { expiresOn: '2026-12-31' }));
    refused(await owner.request('POST', `/memberships/${old}/dates`, { startsOn: '2026-11-01', expiresOn: '2026-12-31' }));
    assert.equal((await t.pool.query(`SELECT expires_on::text AS e FROM memberships WHERE id = $1`, [old])).rows[0].e, '2026-11-05');
    // A Member role of the same account can still be extended.
    const mem = uuidv7();
    await t.pool.query(`INSERT INTO memberships (id, project_id, user_id, role, starts_on, expires_on) VALUES ($1, $2, $3, 'member', '2026-11-01', '2026-11-05')`, [mem, projectId, ids.out]);
    assert.equal((await owner.request('POST', `/memberships/${mem}/extend`, { expiresOn: '2026-12-31' })).status, 200);
    // On Hold, a non-Member role is not restored.
    const held = uuidv7();
    await t.pool.query(`INSERT INTO memberships (id, project_id, user_id, role, starts_on, held_at, hold_reason) VALUES ($1, $2, $3, 'sponsor', '2026-11-01', now(), 'Account disabled')`, [held, projectId, ids.out]);
    refused(await owner.request('POST', `/memberships/${held}/restore`, { reason: 'Cleared' }));
    // An expired Audit grant and an expired leadership grant stay expired.
    const grant = uuidv7();
    await t.pool.query(
      `INSERT INTO access_grants (id, project_id, user_id, kind, purpose, scope, starts_on, expires_on, requested_by, requested_at, decision, decided_by, decided_at)
       VALUES ($1, $2, $3, 'audit', 'p', 's', '2026-10-01', '2026-10-15', $4, now(), 'approved', $5, now())`,
      [grant, projectId, ids.out, ids.owner, ids.sponsor],
    );
    const sponsor = await t.signIn('sponsor@example.org');
    refused(await sponsor.request('POST', `/grants/${grant}/extend`, { expiresOn: '2026-11-20' }));
    const lead = uuidv7();
    await t.pool.query(`INSERT INTO leadership_grants (id, user_id, scope_kind, starts_on, expires_on, reason, granted_by, granted_at) VALUES ($1, $2, 'organisation', '2026-10-01', '2026-10-15', 'x', $3, now())`, [lead, ids.out, adminId]);
    refused(await admin.request('POST', `/admin/leadership-grants/${lead}/end`, { expiresOn: '2026-12-31', reason: 'Longer' }));
    refused(await admin.request('POST', `/admin/leadership-grants/${lead}/end`, { expiresOn: null, reason: 'No end' }));
  });

  test('an outside account cannot create a project, so it cannot become its Project Manager', async () => {
    const dept = await seedDepartment(t.pool, 'Registry');
    const o = await seedUser(t.pool, 'insider@example.org');
    const c = await t.signIn('insider@example.org');
    // Marked outside after signing in, so the session is still live; the guard must hold whatever got them this far.
    await t.pool.query(`UPDATE users SET outside = true WHERE id = $1`, [o]);
    const r = await c.request('POST', '/projects', { name: 'New', purpose: 'p', owningDepartmentId: dept });
    assert.deepEqual([r.status, r.body.message], [403, 'External partners cannot use this.'], JSON.stringify(r.body));
    assert.equal((await t.pool.query(`SELECT 1 FROM memberships WHERE user_id = $1`, [o])).rowCount, 0);
  });
});

describe('changing the mark and unlinking', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let admin: Client;
  let adminId: string;
  let personId: string;
  let projectId: string;

  beforeEach(async () => {
    t = await startTestApp();
    adminId = await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    await allowExampleDomain(t.pool, adminId);
    personId = await seedUser(t.pool, 'pat@example.org');
    const pm = await seedUser(t.pool, 'pm@example.org');
    projectId = await seedProject(t.pool, { status: 'active', name: 'Apollo', members: [{ userId: pm, role: 'pm' }, { userId: personId, role: 'deputy_pm' }] });
    admin = await t.signIn('admin@example.org');
  });
  afterEach(async () => {
    await t?.close();
  });

  const mark = (id: string, outside: unknown, reason: unknown = 'Contractor now') => admin.request('PUT', `/users/${id}/outside`, { outside, reason });
  const link = (userId: string, provider = 'google') =>
    t.pool.query(`INSERT INTO user_identities (id, user_id, provider, issuer, subject, email_at_link) VALUES ($1, $2, $3, 'https://issuer.example', $4, 'x@example.org')`, [uuidv7(), userId, provider, uuidv7()]);
  const liveSessions = async (userId: string) => (await t.pool.query(`SELECT count(*)::int AS n FROM sessions WHERE user_id = $1 AND revoked_at IS NULL`, [userId])).rows[0].n as number;

  test('changing a person to outside is refused while they hold a Deputy role, naming the role', async () => {
    const r = await mark(personId, true);
    assert.equal(r.status, 409);
    assert.match(r.body.message, /external partners cannot hold: Deputy Project Manager in Apollo\./);
    assert.equal((await t.pool.query(`SELECT outside FROM users WHERE id = $1`, [personId])).rows[0].outside, false);
  });

  test('the refusal names every kind of holding, and ignores ended ones', async () => {
    const p = await seedUser(t.pool, 'holder@example.org');
    await t.pool.query(`UPDATE users SET security_reviewer = true WHERE id = $1`, [p]);
    await t.pool.query(`INSERT INTO storage_admins (id, user_id, designated_by, designated_at, reason) VALUES ($1, $2, $3, now(), 'x')`, [uuidv7(), p, adminId]);
    await t.pool.query(`INSERT INTO resource_catalogue_maintainers (user_id, added_by, added_at, reason) VALUES ($1, $2, now(), 'x')`, [p, adminId]);
    await t.pool.query(`INSERT INTO memberships (id, project_id, user_id, role, starts_on) VALUES ($1, $2, $3, 'sponsor', '2026-11-01')`, [uuidv7(), projectId, p]);
    await t.pool.query(`INSERT INTO memberships (id, project_id, user_id, role, starts_on, revoked_at, revoked_by) VALUES ($1, $2, $3, 'owner', '2026-11-01', now(), $4)`, [uuidv7(), projectId, p, adminId]);
    await t.pool.query(`INSERT INTO leadership_grants (id, user_id, scope_kind, starts_on, reason, granted_by, granted_at) VALUES ($1, $2, 'organisation', '2026-11-01', 'x', $3, now())`, [uuidv7(), p, adminId]);
    const r = await mark(p, true);
    assert.equal(r.status, 409);
    assert.equal(
      r.body.message,
      'This person holds roles that external partners cannot hold: security reviewer, storage Administrator, resource catalogue maintainer, Sponsor in Apollo, leadership grant.',
    );
    assert.match((await mark(adminId, true)).body.message, /Enterprise Administrator/);
  });

  test('contract roles block a change to outside: owner or PIC of an open contract, PIC of an open obligation, a contract access group', async () => {
    const [own, pic, obPic, member, done] = await Promise.all(['own', 'cpic', 'obpic', 'grp', 'done'].map((n) => seedUser(t.pool, `${n}@example.org`)));
    const cat = uuidv7();
    await t.pool.query(`INSERT INTO contract_categories (id, name, created_by, created_at) VALUES ($1, 'Software', $2, now())`, [cat, adminId]);
    const contract = async (ownerId: string, picId: string, status: string) => {
      const id = uuidv7();
      await t.pool.query(
        `INSERT INTO contracts (id, number, title, category_id, counterparty, owner_id, pic_id, term_kind, start_on, status, created_by, created_at, updated_at)
         VALUES ($1, nextval('contract_number_seq'), 'Cloud ERP licence', $2, 'Vendor A', $3, $4, 'open', '2026-01-01', $5, $6, now(), now())`,
        [id, cat, ownerId, picId, status, adminId],
      );
      return id;
    };
    const obligation = async (contractId: string, picId: string, status: string) =>
      t.pool.query(
        `INSERT INTO contract_obligations (id, contract_id, type, title, due_on, pic_id, series_id, status, created_by, created_at) VALUES ($1, $2, 'review', 'Review', '2027-01-01', $3, $1, $4, $5, now())`,
        [uuidv7(), contractId, picId, status, adminId],
      );
    const first = await contract(own, pic, 'active'); // C-0001
    await obligation(first, obPic, 'open');
    await obligation(first, done, 'done');
    await contract(done, done, 'closed'); // C-0002: closed, so it does not count
    await contract(own, own, 'draft'); // C-0003
    const group = uuidv7();
    await t.pool.query(`INSERT INTO contract_groups (id, name, created_by, created_at) VALUES ($1, 'Legal', $2, now())`, [group, adminId]);
    await t.pool.query(`INSERT INTO contract_group_members (id, group_id, user_id, added_by, added_at) VALUES ($1, $2, $3, $4, now())`, [uuidv7(), group, member, adminId]);

    const refusal = async (id: string) => {
      const r = await mark(id, true);
      assert.equal(r.status, 409, JSON.stringify(r.body));
      return r.body.message as string;
    };
    assert.equal(await refusal(own), 'This person holds roles that external partners cannot hold: owner of contract C-0001, owner and PIC of contract C-0003.');
    assert.match(await refusal(pic), /cannot hold: PIC of contract C-0001\.$/);
    assert.match(await refusal(obPic), /cannot hold: PIC of contract C-0001\.$/);
    assert.match(await refusal(member), /cannot hold: member of contract access group Legal\.$/);
    for (const id of [own, pic, obPic, member]) assert.equal((await t.pool.query(`SELECT outside FROM users WHERE id = $1`, [id])).rows[0].outside, false);
    // A closed contract, a done obligation and a removed membership no longer count.
    await t.pool.query(`INSERT INTO contract_group_members (id, group_id, user_id, added_by, added_at, removed_by, removed_at) VALUES ($1, $2, $3, $4, now(), $4, now())`, [uuidv7(), group, done, adminId]);
    assert.deepEqual((await mark(done, true)).body, { outside: true });
  });

  test('an expired but not revoked role still blocks a change to outside', async () => {
    const p = await seedUser(t.pool, 'lapsed@example.org');
    await t.pool.query(`INSERT INTO memberships (id, project_id, user_id, role, starts_on, expires_on) VALUES ($1, $2, $3, 'owner', '2026-10-01', '2026-10-05')`, [uuidv7(), projectId, p]);
    assert.match((await mark(p, true)).body.message, /Owner in Apollo\./);
  });

  test('changing to outside works with only Member roles, and is audited, with a reason required', async () => {
    const p = await seedUser(t.pool, 'plain@example.org');
    await t.pool.query(`INSERT INTO memberships (id, project_id, user_id, role, starts_on) VALUES ($1, $2, $3, 'member', '2026-11-01')`, [uuidv7(), projectId, p]);
    assert.equal((await mark(p, true, '  ')).status, 400);
    assert.equal((await mark(p, 'yes')).status, 400);
    assert.deepEqual((await mark(p, true)).body, { outside: true });
    assert.equal((await t.pool.query(`SELECT outside FROM users WHERE id = $1`, [p])).rows[0].outside, true);
    const audit = (await t.pool.query(`SELECT actor_user_id, detail FROM audit_events WHERE action = 'person.outside_changed' AND subject_id = $1`, [p])).rows;
    assert.equal(audit.length, 1);
    assert.equal(audit[0].actor_user_id, adminId);
    assert.deepEqual([audit[0].detail.from, audit[0].detail.to, audit[0].detail.reason], [false, true, 'Contractor now']);
    assert.equal((await mark(p, true)).status, 200, 'saving the mark already held is harmless');
    assert.equal((await t.pool.query(`SELECT 1 FROM audit_events WHERE action = 'person.outside_changed' AND subject_id = $1`, [p])).rowCount, 1);
    assert.equal((await mark('not-a-uuid', true)).status, 404);
  });

  test('changing to organisation is refused when their domain is not approved', async () => {
    const o = await seedUser(t.pool, 'vendor@partnerco.example');
    await t.pool.query(`UPDATE users SET outside = true WHERE id = $1`, [o]);
    const r = await mark(o, false);
    assert.equal(r.status, 409);
    assert.match(r.body.message, /not on one of the organisation's approved domains/);
    assert.equal((await t.pool.query(`SELECT outside FROM users WHERE id = $1`, [o])).rows[0].outside, true);
    const staff = await seedUser(t.pool, 'staff@example.org');
    await t.pool.query(`UPDATE users SET outside = true WHERE id = $1`, [staff]);
    assert.deepEqual((await mark(staff, false)).body, { outside: false });
  });

  test('a mark change ends sessions and unlinks providers', async () => {
    const p = await seedUser(t.pool, 'plain@example.org');
    const client = await t.signIn('plain@example.org');
    assert.equal((await client.request('GET', '/auth/me')).status, 200);
    await link(p, 'google');
    await link(p, 'microsoft');
    await t.pool.query(`INSERT INTO login_codes (id, user_id, code_hash, expires_at) VALUES ($1, $2, 'h', now() + interval '1 hour')`, [uuidv7(), p]);
    await t.pool.query(`INSERT INTO link_codes (id, user_id, provider, issuer, subject, code_hash, expires_at) VALUES ($1, $2, 'google', 'i', 's', 'h', now() + interval '1 hour')`, [uuidv7(), p]);
    assert.equal((await mark(p, true)).status, 200);
    assert.equal((await client.request('GET', '/auth/me')).status, 401, 'the old session no longer works');
    assert.equal(await liveSessions(p), 0);
    const ids = (await t.pool.query(`SELECT unlinked_at IS NOT NULL AS gone, unlinked_by, unlink_reason FROM user_identities WHERE user_id = $1`, [p])).rows;
    assert.deepEqual(ids.map((i) => [i.gone, i.unlinked_by, i.unlink_reason]), [[true, adminId, 'Contractor now'], [true, adminId, 'Contractor now']]);
    assert.equal((await t.pool.query(`SELECT 1 FROM login_codes WHERE user_id = $1 AND consumed_at IS NULL`, [p])).rowCount, 0);
    assert.equal((await t.pool.query(`SELECT 1 FROM link_codes WHERE user_id = $1 AND consumed_at IS NULL`, [p])).rowCount, 0);
    const detail = (await t.pool.query(`SELECT detail FROM audit_events WHERE action = 'person.outside_changed'`)).rows[0].detail;
    assert.deepEqual([detail.unlinked, detail.endedSessions], [2, 1]);
    assert.ok(!JSON.stringify(detail).includes('@'), 'no addresses in the audit detail');
  });

  test("unlinking ends that person's sessions and their next sign-in links again", async () => {
    const p = await seedUser(t.pool, 'plain@example.org');
    const client = await t.signIn('plain@example.org');
    await link(p, 'google');
    await link(p, 'microsoft');
    assert.equal((await admin.request('DELETE', `/users/${p}/identities/google`, { reason: ' ' })).status, 400);
    assert.equal((await admin.request('DELETE', `/users/${p}/identities/github`, { reason: 'Lost access' })).status, 404);
    const r = await admin.request('DELETE', `/users/${p}/identities/google`, { reason: 'Lost access' });
    assert.equal(r.status, 204);
    assert.equal((await client.request('GET', '/auth/me')).status, 401);
    const live = (await t.pool.query(`SELECT provider FROM user_identities WHERE user_id = $1 AND unlinked_at IS NULL`, [p])).rows;
    assert.deepEqual(live.map((i) => i.provider), ['microsoft'], 'only that provider is unlinked');
    const row = (await t.pool.query(`SELECT unlinked_by, unlink_reason FROM user_identities WHERE user_id = $1 AND provider = 'google'`, [p])).rows[0];
    assert.deepEqual([row.unlinked_by, row.unlink_reason], [adminId, 'Lost access']);
    assert.equal((await admin.request('DELETE', `/users/${p}/identities/google`, { reason: 'Again' })).status, 404, 'nothing left to unlink');
    // The slot is free, so the person can link a provider account again.
    await link(p, 'google');
    const audit = (await t.pool.query(`SELECT detail FROM audit_events WHERE action = 'person.identity_unlinked'`)).rows;
    assert.equal(audit.length, 1);
    assert.deepEqual([audit[0].detail.provider, audit[0].detail.endedSessions], ['google', 1]);
    await t.signIn('plain@example.org');
  });

  test('GET /users shows outside, last sign-in and phone check', async () => {
    const p = await seedUser(t.pool, 'plain@example.org');
    const q = await seedUser(t.pool, 'quiet@example.org');
    await t.pool.query(`UPDATE users SET outside = true WHERE id = $1`, [q]);
    await link(p, 'google');
    const row = (id: string) => admin.request('GET', '/users').then((r) => r.body.users.find((u: any) => u.id === id));
    const none = await row(q);
    assert.deepEqual([none.outside, none.lastSignInAt, none.lastSecondCheck, none.identities], [true, null, null, []]);
    await t.pool.query(`INSERT INTO sign_ins (id, user_id, method, second_check_reported, at) VALUES ($1, $2, 'google', true, '2026-11-09T01:00:00Z')`, [uuidv7(), p]);
    await t.pool.query(`INSERT INTO sign_ins (id, user_id, method, second_check_reported, at) VALUES ($1, $2, 'email_code', NULL, '2026-11-09T03:00:00Z')`, [uuidv7(), p]);
    let r = await row(p);
    assert.equal(new Date(r.lastSignInAt).toISOString(), '2026-11-09T03:00:00.000Z', 'any method counts for the last sign-in');
    assert.equal(r.lastSecondCheck, 'confirmed', 'an emailed code does not replace the last provider sign-in');
    assert.deepEqual(r.identities.map((i: any) => i.provider), ['google']);
    assert.ok(r.identities[0].linkedAt);
    assert.equal(r.outside, false);
    await t.pool.query(`INSERT INTO sign_ins (id, user_id, method, second_check_reported, at) VALUES ($1, $2, 'microsoft', false, '2026-11-09T04:00:00Z')`, [uuidv7(), p]);
    r = await row(p);
    assert.equal(r.lastSecondCheck, 'not_reported');
    await admin.request('DELETE', `/users/${p}/identities/google`, { reason: 'Lost access' });
    assert.deepEqual((await row(p)).identities, [], 'an unlinked account is no longer listed');
  });
});
