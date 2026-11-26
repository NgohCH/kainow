import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from '../common/uuid7';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type Reply, type TestApp, startTestApp } from '../testing/http';
import { seedDepartment, seedProject, seedUser } from '../testing/projects';
import { grantGivesAccessSql } from './access-sql';
import { GRANT_READ_ONLY } from './matrix';
import {
  HELD_IN_SUB_PROJECT,
  LEADERSHIP_ON_PARENT,
  LEAD_BY_PARENT_PM,
  LEAD_NOT_LOCAL_DEPUTY,
  MANAGED_FROM_PARENT,
  NO_MEMBERS_ON_PARENT,
  SEPARATION_IN_SUB_PROJECT,
  SHARED_AT_CREATION,
} from './shared-leadership';

type Role = 'pm' | 'owner' | 'sponsor' | 'deputy_pm' | 'member';

describe('leadership shared from the parent; the sub-project lead (D144)', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  const ids: Record<string, string> = {};
  const c: Record<string, Client> = {};
  let dept: string;
  const PEOPLE = ['pm', 'own', 'spo', 'dep', 'lead', 'mem', 'aud', 'aud2', 'other', 'm1', 'm2', 'm3', 'm4', 'm5', 'm6'];

  beforeEach(async () => {
    t = await startTestApp();
    ids.admin = await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    for (const p of PEOPLE) ids[p] = await seedUser(t.pool, `${p}@example.org`);
    dept = await seedDepartment(t.pool, 'Registry');
    await t.pool.query(
      `INSERT INTO eligible_domains (id, domain, added_by, added_at) SELECT $1, 'example.org', $2, now()
        WHERE NOT EXISTS (SELECT 1 FROM eligible_domains WHERE domain = 'example.org' AND removed_at IS NULL)`,
      [uuidv7(), ids.admin],
    );
    for (const p of ['admin', 'pm', 'own', 'dep', 'lead', 'aud', 'aud2', 'other']) c[p] = await t.signIn(`${p}@example.org`);
  });
  afterEach(async () => {
    await t?.close();
  });

  type Seeded = { userId: string; role: Role; startsOn?: string; expiresOn?: string; revoked?: boolean };
  /** A parent project with the given leadership (the Project Manager and the Owner unless said). */
  const parentProject = async (members: Seeded[] = [{ userId: ids.pm, role: 'pm' }, { userId: ids.own, role: 'owner' }], status: 'draft' | 'active' = 'active') => {
    const id = await seedProject(t.pool, { status, name: `Accreditation ${uuidv7().slice(-6)}`, departmentId: dept, members });
    await t.pool.query(`UPDATE projects SET is_parent = true WHERE id = $1`, [id]);
    return id;
  };
  const sub = async (parent: string, name: string) => {
    const r = await c.pm.request('POST', `/projects/${parent}/sub-projects`, { name });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body.id as string;
  };
  const membershipOf = async (project: string, userId: string, role: Role) =>
    (await t.pool.query(`SELECT id FROM memberships WHERE project_id = $1 AND user_id = $2 AND role = $3 ORDER BY id DESC LIMIT 1`, [project, userId, role])).rows[0].id as string;
  /** A sub-project's copies of the parent's leadership, by role and person. */
  const copies = async (project: string) =>
    (
      await t.pool.query(
        `SELECT m.user_id AS "userId", m.role, m.from_parent AS "fromParent", to_char(m.starts_on, 'YYYY-MM-DD') AS "startsOn",
                to_char(m.expires_on, 'YYYY-MM-DD') AS "expiresOn", m.revoked_at IS NOT NULL AS revoked, m.revoke_reason AS "revokeReason"
           FROM memberships m WHERE m.project_id = $1 AND m.from_parent IS NOT NULL ORDER BY m.role, m.user_id`,
        [project],
      )
    ).rows;
  const events = async (project: string) =>
    (
      await t.pool.query(
        `SELECT m.role, e.kind, e.reason FROM membership_events e JOIN memberships m ON m.id = e.membership_id
          WHERE m.project_id = $1 AND m.from_parent IS NOT NULL ORDER BY e.at, e.id`,
        [project],
      )
    ).rows;
  const addLocal = (project: string, userId: string, role: Role) =>
    t.pool.query(`INSERT INTO memberships (id, project_id, user_id, role, starts_on) VALUES ($1, $2, $3, $4, '2026-11-01')`, [uuidv7(), project, userId, role]);
  const refused = (r: Reply, status: number, message: string) => {
    assert.equal(r.status, status, JSON.stringify(r.body));
    assert.equal(r.body.message, message);
  };

  test("appointing a parent's Owner gives the same Owner membership in every sub-project in one transaction", async () => {
    const parent = await parentProject([{ userId: ids.pm, role: 'pm' }, { userId: ids.spo, role: 'sponsor' }]);
    const subs = [await sub(parent, 'Programme A'), await sub(parent, 'Programme B'), await sub(parent, 'Programme C')];
    // Only the Administrator appoints an Owner.
    t.clock.advanceSeconds(60);
    const made = await c.admin.request('POST', `/projects/${parent}/members`, { userId: ids.own, role: 'owner', startsOn: '2026-11-09', expiresOn: '2027-06-30' });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const owner = made.body.membership.id as string;
    for (const s of subs) {
      const own = (await copies(s)).filter((m) => m.role === 'owner');
      assert.deepEqual(own, [{ userId: ids.own, role: 'owner', fromParent: owner, startsOn: '2026-11-09', expiresOn: '2027-06-30', revoked: false, revokeReason: null }]);
      assert.deepEqual((await events(s)).filter((e) => e.role === 'owner'), [{ role: 'owner', kind: 'appointed', reason: 'Appointed on the parent project' }]);
      // The Owner acts in the sub-project as its Owner.
      assert.deepEqual((await c.own.request('GET', `/projects/${s}`)).body.project.myRoles, ['owner']);
    }
    const audit = (await t.pool.query(`SELECT detail FROM audit_events WHERE action = 'membership.shared' ORDER BY occurred_at DESC, id DESC LIMIT 1`)).rows[0].detail;
    assert.deepEqual(audit, { subProjects: 3, changes: 3 });

    // Later changes of its dates follow, each in each sub-project's history.
    t.clock.advanceSeconds(60);
    assert.equal((await c.admin.request('POST', `/memberships/${owner}/extend`, { expiresOn: '2027-12-31' })).status, 200);
    t.clock.advanceSeconds(60);
    assert.equal((await c.admin.request('POST', `/memberships/${owner}/dates`, { startsOn: '2026-11-10', expiresOn: '2027-12-31' })).status, 200);
    for (const s of subs) {
      const own = (await copies(s)).find((m) => m.role === 'owner');
      assert.deepEqual([own.startsOn, own.expiresOn], ['2026-11-10', '2027-12-31']);
      assert.deepEqual(
        (await events(s)).filter((e) => e.role === 'owner').map((e) => [e.kind, e.reason]),
        [['appointed', 'Appointed on the parent project'], ['extended', 'Extended on the parent project'], ['dates_changed', 'Dates changed on the parent project']],
      );
    }
    // A parent has no Members, by appointment or invitation.
    refused(await c.pm.request('POST', `/projects/${parent}/members`, { userId: ids.mem, role: 'member', startsOn: '2026-11-09' }), 409, NO_MEMBERS_ON_PARENT);
    refused(await c.pm.request('POST', `/projects/${parent}/invitations`, { email: 'new@example.org', role: 'member', startsOn: '2026-11-09' }), 409, NO_MEMBERS_ON_PARENT);
    refused(await c.pm.request('POST', `/projects/${parent}/handover`, { email: 'new@example.org', outgoingRole: 'member' }), 409, NO_MEMBERS_ON_PARENT);
  });

  test("revoking the parent's PM revokes it in all 3 sub-projects; a failure in one rolls back all (fault injected through a deferred trigger in the test)", async () => {
    const parent = await parentProject([{ userId: ids.pm, role: 'pm' }, { userId: ids.own, role: 'owner' }]);
    const subs = [await sub(parent, 'Programme A'), await sub(parent, 'Programme B'), await sub(parent, 'Programme C')];
    // Outside Draft a required role cannot be removed without a replacement; a Draft parent lets the removal itself be tested.
    await t.pool.query(`UPDATE projects SET status = 'draft' WHERE id = $1`, [parent]);
    const pm = await membershipOf(parent, ids.pm, 'pm');
    const before = await t.pool.query(`SELECT count(*)::int AS n FROM membership_events`);

    // The last sub-project's write fails only when the transaction commits, after the other two were written.
    await t.pool.query(`CREATE FUNCTION test_injected_fault() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected fault'; END $$`);
    await t.pool.query(
      `CREATE CONSTRAINT TRIGGER test_injected_fault AFTER UPDATE ON memberships DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
         WHEN (NEW.project_id = '${subs[2]}' AND NEW.revoked_at IS NOT NULL) EXECUTE FUNCTION test_injected_fault()`,
    );
    const failed = await c.own.request('POST', `/memberships/${pm}/revoke`, { reason: 'Moved to other work' });
    assert.equal(failed.status, 500, JSON.stringify(failed.body));
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM memberships WHERE revoked_at IS NOT NULL`)).rows[0].n, 0);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM membership_events`)).rows[0].n, before.rows[0].n);

    await t.pool.query(`DROP TRIGGER test_injected_fault ON memberships`);
    t.clock.advanceSeconds(60);
    const done = await c.own.request('POST', `/memberships/${pm}/revoke`, { reason: 'Moved to other work' });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    for (const s of subs) {
      const pmCopy = (await copies(s)).find((m) => m.role === 'pm');
      assert.deepEqual([pmCopy.revoked, pmCopy.revokeReason], [true, 'Moved to other work']);
      assert.deepEqual((await events(s)).filter((e) => e.role === 'pm').map((e) => e.kind), ['appointed', 'revoked']);
      // The removed leader no longer opens the sub-project.
      assert.equal((await c.pm.request('GET', `/projects/${s}`)).status, 404);
    }
  });

  /**
   * Waits until another session is blocked on a lock (not merely slow), so a test proves the ordering it names. Fails
   * after 5 s, which is what happens when the lock it relies on is not taken.
   */
  const blockedOnLock = async () => {
    for (let i = 0; i < 50; i++) {
      const n = (
        await t.pool.query(
          `SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`,
        )
      ).rows[0].n as number;
      if (n > 0) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.fail('no request is waiting on a lock');
  };
  /** Whether a request has answered yet. */
  const settled = (p: Promise<unknown>) => {
    const state = { done: false };
    void p.then(() => (state.done = true), () => (state.done = true));
    return state;
  };

  test('a removal on the parent waits for a sub-project mid-change, then reaches it too', async () => {
    const parent = await parentProject([{ userId: ids.pm, role: 'pm' }, { userId: ids.own, role: 'owner' }, { userId: ids.dep, role: 'deputy_pm' }]);
    const subs = [await sub(parent, 'Programme A'), await sub(parent, 'Programme B')];
    const dep = await membershipOf(parent, ids.dep, 'deputy_pm');
    // A change inside Programme B holds its row and has written part of its work.
    const blocker = await t.pool.connect();
    try {
      await blocker.query('BEGIN');
      await blocker.query(`SELECT id FROM projects WHERE id = $1 FOR UPDATE`, [subs[1]]);
      await blocker.query(`INSERT INTO memberships (id, project_id, user_id, role, starts_on) VALUES ($1, $2, $3, 'member', '2026-11-09')`, [uuidv7(), subs[1], ids.mem]);
      const revoking = c.pm.request('POST', `/memberships/${dep}/revoke`, { reason: 'Left the team' });
      const answered = settled(revoking);
      // The removal stops at Programme B's row: it waits there, unanswered, until the change inside commits.
      await blockedOnLock();
      assert.equal(answered.done, false);
      await blocker.query('COMMIT');
      assert.equal((await revoking).status, 200);
    } finally {
      blocker.release();
    }
    for (const s of subs) assert.equal((await copies(s)).find((m) => m.role === 'deputy_pm').revoked, true);
    assert.equal((await c.dep.request('GET', `/projects/${subs[1]}`)).status, 404);
  });

  test('combining roles on the parent is refused when a seventh person joins a sub-project at the same moment', async () => {
    const parent = await parentProject();
    const crowded = await sub(parent, 'Programme A');
    // Programme A: the parent's PM and Owner and four of its own people, so six in all.
    for (const m of ['m1', 'm2', 'm3', 'm4']) await addLocal(crowded, ids[m], 'member');
    // A seventh person is joining Programme A: that change holds its row and has written the membership.
    const blocker = await t.pool.connect();
    try {
      await blocker.query('BEGIN');
      await blocker.query(`SELECT id FROM projects WHERE id = $1 FOR UPDATE`, [crowded]);
      await blocker.query(`INSERT INTO memberships (id, project_id, user_id, role, starts_on) VALUES ($1, $2, $3, 'member', '2026-11-01')`, [uuidv7(), crowded, ids.m5]);
      // Meanwhile the parent's PM is made Sponsor too: its check waits for Programme A, then counts the seventh person.
      const combining = c.own.request('POST', `/projects/${parent}/members`, { userId: ids.pm, role: 'sponsor', startsOn: '2026-11-09' });
      const answered = settled(combining);
      await blockedOnLock();
      assert.equal(answered.done, false);
      await blocker.query('COMMIT');
      refused(await combining, 409, SEPARATION_IN_SUB_PROJECT(1));
    } finally {
      blocker.release();
    }
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM memberships WHERE user_id = $1 AND role = 'sponsor'`, [ids.pm])).rows[0].n, 0);

    // The other way round: while the parent's change is under way, a change inside the sub-project waits for it.
    await t.pool.query(`DELETE FROM memberships WHERE project_id = $1 AND user_id = $2`, [crowded, ids.m5]);
    const parentSide = await t.pool.connect();
    try {
      await parentSide.query('BEGIN');
      await parentSide.query(`SELECT id FROM projects WHERE id = $1 FOR UPDATE`, [parent]);
      const joining = c.pm.request('POST', `/projects/${crowded}/members`, { userId: ids.lead, role: 'deputy_pm', startsOn: '2026-11-09' });
      const answered = settled(joining);
      await blockedOnLock();
      assert.equal(answered.done, false);
      await parentSide.query('COMMIT');
      assert.equal((await joining).status, 201);
    } finally {
      parentSide.release();
    }
  });

  test('a from_parent membership cannot be revoked, extended or held inside a sub-project (409 MANAGED_FROM_PARENT)', async () => {
    const parent = await parentProject([{ userId: ids.pm, role: 'pm' }, { userId: ids.own, role: 'owner' }, { userId: ids.dep, role: 'deputy_pm' }]);
    const s = await sub(parent, 'Programme A');
    const pmCopy = await membershipOf(s, ids.pm, 'pm');
    const ownerCopy = await membershipOf(s, ids.own, 'owner');
    const depCopy = await membershipOf(s, ids.dep, 'deputy_pm');
    refused(await c.admin.request('POST', `/memberships/${ownerCopy}/revoke`, { reason: 'Not needed' }), 409, MANAGED_FROM_PARENT);
    refused(await c.own.request('POST', `/memberships/${pmCopy}/extend`, { expiresOn: '2027-12-31' }), 409, MANAGED_FROM_PARENT);
    refused(await c.own.request('POST', `/memberships/${pmCopy}/dates`, { startsOn: '2026-11-09' }), 409, MANAGED_FROM_PARENT);
    refused(await c.pm.request('POST', `/projects/${s}/handover`, { email: 'new@example.org', outgoingRole: 'leave' }), 409, MANAGED_FROM_PARENT);
    // The sub-project's Project Manager, Owner and Sponsors are the parent's.
    refused(await c.admin.request('POST', `/projects/${s}/members`, { userId: ids.spo, role: 'sponsor', startsOn: '2026-11-09' }), 409, LEADERSHIP_ON_PARENT);
    refused(await c.own.request('POST', `/projects/${s}/invitations`, { email: 'new@example.org', role: 'pm', startsOn: '2026-11-09' }), 409, LEADERSHIP_ON_PARENT);
    // Its own people are managed there as today.
    const local = await c.pm.request('POST', `/projects/${s}/members`, { userId: ids.lead, role: 'deputy_pm', startsOn: '2026-11-09' });
    assert.equal(local.status, 201, JSON.stringify(local.body));
    assert.equal((await c.pm.request('POST', `/memberships/${local.body.membership.id}/revoke`, { reason: 'Changed plans' })).status, 200);

    // A held copy is restored on the parent only, and the restoration reaches the copy.
    await t.pool.query(`UPDATE memberships SET held_at = '2026-11-08T00:00:00Z', held_by = $2, hold_reason = 'Checking' WHERE user_id = $1`, [ids.dep, ids.admin]);
    refused(await c.pm.request('POST', `/memberships/${depCopy}/restore`, { reason: 'Cleared' }), 409, MANAGED_FROM_PARENT);
    t.clock.advanceSeconds(60);
    assert.equal((await c.pm.request('POST', `/memberships/${await membershipOf(parent, ids.dep, 'deputy_pm')}/restore`, { reason: 'Cleared' })).status, 200);
    const copy = (await t.pool.query(`SELECT restored_at IS NOT NULL AS restored, restore_reason AS reason FROM memberships WHERE id = $1`, [depCopy])).rows[0];
    assert.deepEqual(copy, { restored: true, reason: 'Cleared' });
    assert.deepEqual((await events(s)).filter((e) => e.role === 'deputy_pm').map((e) => [e.kind, e.reason]), [['appointed', SHARED_AT_CREATION], ['restored', 'Cleared']]);
    assert.equal((await c.dep.request('GET', `/projects/${s}`)).status, 200);
    // The project page says which roles come from the parent.
    const shown = (await c.pm.request('GET', `/projects/${s}`)).body.project.memberships;
    assert.deepEqual(shown.filter((m: { fromParent: boolean }) => m.fromParent).map((m: { role: string }) => m.role).sort(), ['deputy_pm', 'owner', 'pm']);
  });

  test('a new sub-project starts with the leadership', async () => {
    const parent = await parentProject([
      { userId: ids.pm, role: 'pm' },
      { userId: ids.own, role: 'owner' },
      { userId: ids.spo, role: 'sponsor', expiresOn: '2027-03-31' },
      { userId: ids.dep, role: 'deputy_pm' },
      { userId: ids.other, role: 'deputy_pm', expiresOn: '2026-11-05' },
      { userId: ids.aud, role: 'sponsor', revoked: true },
    ]);
    const s = await sub(parent, 'Programme A');
    const leadership = (
      await t.pool.query(
        `SELECT id, user_id AS "userId", role FROM memberships WHERE project_id = $1 AND user_id = ANY($2::uuid[]) AND revoked_at IS NULL`,
        [parent, [ids.pm, ids.own, ids.spo, ids.dep]],
      )
    ).rows;
    const from = (userId: string) => leadership.find((m) => m.userId === userId).id;
    // Only the current leadership is shared: the ended Deputy and the revoked Sponsor are not.
    assert.deepEqual(await copies(s), [
      { userId: ids.dep, role: 'deputy_pm', fromParent: from(ids.dep), startsOn: '2026-11-01', expiresOn: null, revoked: false, revokeReason: null },
      { userId: ids.own, role: 'owner', fromParent: from(ids.own), startsOn: '2026-11-01', expiresOn: null, revoked: false, revokeReason: null },
      { userId: ids.pm, role: 'pm', fromParent: from(ids.pm), startsOn: '2026-11-01', expiresOn: null, revoked: false, revokeReason: null },
      { userId: ids.spo, role: 'sponsor', fromParent: from(ids.spo), startsOn: '2026-11-01', expiresOn: '2027-03-31', revoked: false, revokeReason: null },
    ].sort((a, b) => (a.role + a.userId < b.role + b.userId ? -1 : 1)));
    assert.deepEqual(new Set((await events(s)).map((e) => `${e.kind}: ${e.reason}`)), new Set([`appointed: ${SHARED_AT_CREATION}`]));
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM memberships WHERE project_id = $1`, [s])).rows[0].n, 4);
    for (const who of ['pm', 'own', 'dep']) assert.equal((await c[who].request('GET', `/projects/${s}`)).status, 200, who);
    assert.equal((await c.other.request('GET', `/projects/${s}`)).status, 404);

    // A person who already holds a role inside a sub-project is not given it again from the parent.
    await addLocal(s, ids.lead, 'deputy_pm');
    refused(await c.pm.request('POST', `/projects/${parent}/members`, { userId: ids.lead, role: 'deputy_pm', startsOn: '2026-11-09' }), 409, HELD_IN_SUB_PROJECT);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM memberships WHERE project_id = $1 AND user_id = $2`, [parent, ids.lead])).rows[0].n, 0);
  });

  test('a parent Audit grant opens every sub-project read-only; a sub-project grant opens only that one', async () => {
    const parent = await parentProject();
    const [a, b] = [await sub(parent, 'Programme A'), await sub(parent, 'Programme B')];
    const grant = (project: string, userId: string, kind: 'audit' | 'oversight') =>
      t.pool.query(
        `INSERT INTO access_grants (id, project_id, user_id, kind, purpose, scope, starts_on, expires_on, requested_by, requested_at, decision, decided_by, decided_at)
         VALUES ($1, $2, $3, $4, 'Annual check', 'Everything', '2026-11-01', '2027-01-31', $5, now(), 'approved', $6, now())`,
        [uuidv7(), project, userId, kind, ids.own, ids.admin],
      );
    await grant(parent, ids.aud, 'audit');
    await grant(a, ids.aud2, 'oversight');

    for (const p of [parent, a, b]) {
      const r = await c.aud.request('GET', `/projects/${p}`);
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.deepEqual([r.body.project.access, r.body.project.myRoles], ['audit', []]);
    }
    refused(await c.aud.request('POST', `/projects/${a}/edit`, { name: 'Renamed' }), 403, GRANT_READ_ONLY);
    assert.equal((await c.aud2.request('GET', `/projects/${a}`)).body.project.access, 'oversight');
    assert.equal((await c.aud2.request('GET', `/projects/${b}`)).status, 404);
    assert.equal((await c.aud2.request('GET', `/projects/${parent}`)).status, 404);
    const listed = async (who: Client) => new Set(((await who.request('GET', '/projects')).body.projects as Array<{ id: string }>).map((p) => p.id));
    assert.deepEqual(await listed(c.aud), new Set([parent, a, b]));
    assert.deepEqual(await listed(c.aud2), new Set([a]));
    // The SQL twin used inside queries agrees.
    const sql = async (project: string, userId: string) =>
      (await t.pool.query(`SELECT ${grantGivesAccessSql('$1::uuid', '$2', '$3')} AS ok`, [project, userId, '2026-11-09'])).rows[0].ok as boolean;
    assert.deepEqual([await sql(parent, ids.aud), await sql(a, ids.aud), await sql(b, ids.aud)], [true, true, true]);
    assert.deepEqual([await sql(parent, ids.aud2), await sql(a, ids.aud2), await sql(b, ids.aud2)], [false, true, false]);
    // The personal dashboard follows the same rule.
    const home = (await c.aud.request('GET', '/dashboard/me')).body;
    for (const p of [a, b]) assert.ok(JSON.stringify(home).includes(p), 'a parent grant lists each sub-project on the dashboard');
    // A revoked parent grant closes every sub-project again.
    await t.pool.query(`UPDATE access_grants SET revoked_at = now(), revoked_by = $2, revoke_reason = 'Done' WHERE project_id = $1`, [parent, ids.own]);
    for (const p of [parent, a, b]) assert.equal((await c.aud.request('GET', `/projects/${p}`)).status, 404);
  });

  test("only the parent's PM marks the lead; the lead must be a local Deputy", async () => {
    const parent = await parentProject([{ userId: ids.pm, role: 'pm' }, { userId: ids.own, role: 'owner' }, { userId: ids.dep, role: 'deputy_pm' }]);
    const [s, other] = [await sub(parent, 'Programme A'), await sub(parent, 'Programme B')];
    const local = await c.pm.request('POST', `/projects/${s}/members`, { userId: ids.lead, role: 'deputy_pm', startsOn: '2026-11-09' });
    assert.equal(local.status, 201, JSON.stringify(local.body));
    const leadId = local.body.membership.id as string;
    await addLocal(s, ids.mem, 'member');
    const mark = (who: Client, subId: string, membershipId: string | null) => who.request('POST', `/projects/${parent}/sub-projects/${subId}/lead`, { membershipId });

    refused(await mark(c.own, s, leadId), 403, LEAD_BY_PARENT_PM);
    refused(await mark(c.dep, s, leadId), 403, LEAD_BY_PARENT_PM);
    assert.equal((await mark(c.other, s, leadId)).status, 404);
    // Never one of the parent's Deputies, never a Member, never someone of another sub-project.
    refused(await mark(c.pm, s, await membershipOf(s, ids.dep, 'deputy_pm')), 409, LEAD_NOT_LOCAL_DEPUTY);
    refused(await mark(c.pm, s, await membershipOf(s, ids.mem, 'member')), 409, LEAD_NOT_LOCAL_DEPUTY);
    refused(await mark(c.pm, other, leadId), 409, LEAD_NOT_LOCAL_DEPUTY);
    const elsewhere = await parentProject([{ userId: ids.pm, role: 'pm' }, { userId: ids.own, role: 'owner' }]);
    assert.equal((await c.pm.request('POST', `/projects/${elsewhere}/sub-projects/${s}/lead`, { membershipId: leadId })).status, 404);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM memberships WHERE is_lead`)).rows[0].n, 0);

    const marked = await mark(c.pm, s, leadId);
    assert.equal(marked.status, 200, JSON.stringify(marked.body));
    assert.deepEqual(marked.body.lead, { membershipId: leadId, userId: ids.lead });
    // One lead per sub-project: marking another moves the mark.
    await addLocal(s, ids.m1, 'deputy_pm');
    const second = await membershipOf(s, ids.m1, 'deputy_pm');
    assert.equal((await mark(c.pm, s, second)).status, 200);
    assert.deepEqual((await t.pool.query(`SELECT id FROM memberships WHERE is_lead`)).rows, [{ id: second }]);
    assert.deepEqual((await mark(c.pm, s, null)).body.lead, null);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM memberships WHERE is_lead`)).rows[0].n, 0);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM audit_events WHERE action = 'subproject.lead_marked' AND subject_id = $1`, [s])).rows[0].n, 3);
    // The database keeps the rule too.
    await assert.rejects(t.pool.query(`UPDATE memberships SET is_lead = true WHERE id = $1`, [await membershipOf(s, ids.dep, 'deputy_pm')]), /memberships_lead_is_local_deputy/);
  });

  test("effectiveLead falls back to the parent's PM", async () => {
    const parent = await parentProject();
    const s = await sub(parent, 'Programme A');
    const lead = async () => (await c.pm.request('GET', `/projects/${s}`)).body.project.lead;
    assert.deepEqual(await lead(), { userId: ids.pm, displayName: (await lead()).displayName, marked: false });
    const local = await c.pm.request('POST', `/projects/${s}/members`, { userId: ids.lead, role: 'deputy_pm', startsOn: '2026-11-09' });
    const leadId = local.body.membership.id as string;
    assert.equal((await c.pm.request('POST', `/projects/${parent}/sub-projects/${s}/lead`, { membershipId: leadId })).status, 200);
    assert.deepEqual([(await lead()).userId, (await lead()).marked], [ids.lead, true]);
    // The lead leaves: the parent's Project Manager leads again until a new lead is marked.
    assert.equal((await c.pm.request('POST', `/memberships/${leadId}/revoke`, { reason: 'Moved on' })).status, 200);
    assert.deepEqual([(await lead()).userId, (await lead()).marked], [ids.pm, false]);
    // A parent or an ordinary project has no sub-project lead.
    assert.equal((await c.pm.request('GET', `/projects/${parent}`)).body.project.lead, null);
  });

  test('combining PM and Owner on the parent is refused while a sub-project has 7 or more people', async () => {
    const parent = await parentProject();
    const [crowded, small] = [await sub(parent, 'Programme A'), await sub(parent, 'Programme B')];
    // Programme A: the parent's PM and Owner and six of its own people; Programme B: two of its own.
    for (const m of ['m1', 'm2', 'm3', 'm4', 'm5', 'm6']) await addLocal(crowded, ids[m], 'member');
    for (const m of ['m1', 'm2']) await addLocal(small, ids[m], 'member');
    const before = await t.pool.query(`SELECT count(*)::int AS n FROM memberships`);
    // The parent itself has two people, so only Programme A stops it (seven people with the PM also the Owner).
    refused(await c.admin.request('POST', `/projects/${parent}/members`, { userId: ids.pm, role: 'owner', startsOn: '2026-11-09' }), 409, SEPARATION_IN_SUB_PROJECT(1));
    refused(await c.own.request('POST', `/projects/${parent}/members`, { userId: ids.pm, role: 'sponsor', startsOn: '2026-11-09' }), 409, SEPARATION_IN_SUB_PROJECT(1));
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM memberships`)).rows[0].n, before.rows[0].n);
    assert.equal(SEPARATION_IN_SUB_PROJECT(2).endsWith('in 2 sub-projects.'), true);
    // With fewer people there, the roles may be combined, and every sub-project follows.
    await t.pool.query(`DELETE FROM memberships WHERE project_id = $1 AND user_id = ANY($2::uuid[])`, [crowded, [ids.m5, ids.m6]]);
    assert.equal((await c.own.request('POST', `/projects/${parent}/members`, { userId: ids.pm, role: 'sponsor', startsOn: '2026-11-09' })).status, 201);
    for (const s of [crowded, small]) assert.ok((await copies(s)).some((m) => m.userId === ids.pm && m.role === 'sponsor'));
  });
});
