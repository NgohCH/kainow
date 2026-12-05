import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from '../common/uuid7';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedProject, seedUser } from '../testing/projects';
import { allowExampleDomain } from '../testing/sub-projects';

const MARK = { outside: true, outsideDomain: 'partnerco.example' };
const NOT = { outside: false, outsideDomain: null };

describe('people in project responses carry the outside mark', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let pm: Client;
  let out: Client;
  let projectId: string;
  let outId: string;
  let pmId: string;
  let memberId: string;

  const invite = (email: string, status = 'invited', expiresAt = "'2099-01-01'") =>
    t.pool.query(
      `INSERT INTO invitations (id, project_id, email, role, starts_on, invited_by, token_hash, issued_at, expires_at, status)
       VALUES ($1, $2, $3, 'member', '2026-11-09', $4, $5, now(), ${expiresAt}, $6)`,
      [uuidv7(), projectId, email, pmId, uuidv7(), status],
    );
  const project = async (c: Client = pm) => (await c.request('GET', `/projects/${projectId}`)).body.project;

  beforeEach(async () => {
    t = await startTestApp();
    await allowExampleDomain(t.pool, await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator'));
    pmId = await seedUser(t.pool, 'pm@example.org');
    memberId = await seedUser(t.pool, 'ada@example.org');
    outId = await seedUser(t.pool, 'out@partnerco.example');
    projectId = await seedProject(t.pool, {
      status: 'active',
      members: [{ userId: pmId, role: 'pm' }, { userId: memberId, role: 'member' }, { userId: outId, role: 'member' }],
    });
    pm = await t.signIn('pm@example.org');
    out = await t.signIn('out@partnerco.example'); // signed in first: an outside account gets no emailed code
    await t.pool.query(`UPDATE users SET outside = true WHERE id = $1`, [outId]);
  });
  afterEach(async () => {
    await t?.close();
  });

  test("the project's people list marks the external partner with partnerco.example", async () => {
    const p = await project();
    const by = (id: string) => p.memberships.find((m: { userId: string }) => m.userId === id);
    assert.deepEqual({ outside: by(outId).outside, outsideDomain: by(outId).outsideDomain }, MARK);
    assert.deepEqual({ outside: by(memberId).outside, outsideDomain: by(memberId).outsideDomain }, NOT);
  });

  test('a task assigned to them carries outside and outsideDomain, and so does an unassigned or staff one', async () => {
    const task = async (assignee: string) => {
      const id = uuidv7();
      await t.pool.query(
        `INSERT INTO tasks (id, project_id, depth, title, assignee_id, due_on, status, authorised_by, authorised_at)
         VALUES ($1, $2, 0, 'T', $3, '2026-11-20', 'not_started', $4, now())`,
        [id, projectId, assignee, pmId],
      );
      return id;
    };
    const mine = await task(outId);
    const theirs = await task(memberId);
    const list = (await pm.request('GET', `/projects/${projectId}/records`)).body.tasks;
    const get = (id: string) => list.find((x: { id: string }) => x.id === id).assignee;
    assert.deepEqual([get(mine).outside, get(mine).outsideDomain], [true, 'partnerco.example']);
    assert.deepEqual([get(theirs).outside, get(theirs).outsideDomain], [false, null]);
    const page = (await pm.request('GET', `/records/tasks/${mine}`)).body.task.assignee;
    assert.deepEqual([page.outside, page.outsideDomain], [true, 'partnerco.example']);
  });

  test('a thread message by them carries the mark', async () => {
    const th = await out.request('POST', `/projects/${projectId}/threads`, { kind: 'discussion', title: 'Site access' });
    assert.equal(th.status, 201, JSON.stringify(th.body));
    const post = await out.request('POST', `/threads/${th.body.id}/messages`, { body: 'Hello from outside.' });
    assert.equal(post.status, 201, JSON.stringify(post.body));
    const read = await pm.request('GET', `/threads/${th.body.id}`);
    assert.equal(read.status, 200, JSON.stringify(read.body));
    const a = read.body.messages[0].author;
    assert.deepEqual([a.outside, a.outsideDomain], [true, 'partnerco.example']);
  });

  test('includesOutsideMembers follows an Active outside membership, then an open outside invitation', async () => {
    assert.equal((await project()).includesOutsideMembers, true, 'active outside membership');
    await t.pool.query(`UPDATE memberships SET revoked_at = now() WHERE user_id = $1`, [outId]);
    assert.equal((await project()).includesOutsideMembers, false, 'revoked, and nothing open');
    await invite('staff@example.org');
    await invite('late@partnerco.example', 'invited', "'2020-01-01'");
    await invite('done@partnerco.example', 'declined');
    assert.equal((await project()).includesOutsideMembers, false, 'a staff, an expired and an answered invitation do not count');
  });

  test('includesOutsideMembers is true once an outside invitation is open', async () => {
    await t.pool.query(`UPDATE memberships SET revoked_at = now() WHERE user_id = $1`, [outId]);
    await invite('new@partnerco.example');
    const p = await project();
    assert.equal(p.includesOutsideMembers, true);
    const row = p.invitations.find((i: { email: string }) => i.email === 'new@partnerco.example');
    assert.deepEqual([row.outside, row.outsideDomain], [true, 'partnerco.example']);
  });

  describe('secondCheck on the member rows', () => {
    const signedIn = (user: string, method: string, reported: boolean | null, at: string) =>
      t.pool.query(`INSERT INTO sign_ins (id, user_id, method, second_check_reported, at) VALUES ($1, $2, $3, $4, $5)`, [uuidv7(), user, method, reported, at]);
    const row = (p: { memberships: Array<{ userId: string; secondCheck: string | null }> }, id: string) => p.memberships.find((m) => m.userId === id)!;

    test('reads confirmed after a Google sign-in with amr mfa, not_reported without, null for a code-only person (as the PM)', async () => {
      await signedIn(outId, 'google', false, '2026-11-20T01:00:00Z');
      let p = await project();
      assert.equal(row(p, outId).secondCheck, 'not_reported');
      await signedIn(outId, 'google', true, '2026-11-21T01:00:00Z'); // the latest provider sign-in decides
      await signedIn(outId, 'email_code', null, '2026-11-22T01:00:00Z'); // a code sign-in never counts
      p = await project();
      assert.equal(row(p, outId).secondCheck, 'confirmed');
      assert.equal(row(p, memberId).secondCheck, null);
    });

    test('is sent only to the project’s leaders and Enterprise Administrators', async () => {
      await signedIn(outId, 'google', true, '2026-11-21T01:00:00Z');
      assert.equal(row(await project(), outId).secondCheck, 'confirmed', 'PM');
      assert.equal(row(await project(await t.signIn('admin@example.org')), outId).secondCheck, 'confirmed', 'Enterprise Administrator');
      assert.equal(row(await project(await t.signIn('ada@example.org')), outId).secondCheck, null, 'plain Member');
      assert.equal(row(await project(out), outId).secondCheck, null, 'the external partner');
    });
  });

  test('the history feed and the dashboard invitation names carry the mark', async () => {
    const task = uuidv7();
    await t.pool.query(
      `INSERT INTO tasks (id, project_id, depth, title, assignee_id, due_on, status, authorised_by, authorised_at)
       VALUES ($1, $2, 0, 'T', $3, '2026-11-20', 'not_started', $4, now())`,
      [task, projectId, outId, pmId],
    );
    await t.pool.query(`INSERT INTO task_events (id, task_id, kind, actor_id, at) VALUES ($1, $2, 'deleted', $3, now())`, [uuidv7(), task, outId]);
    const feed = await pm.request('GET', `/projects/${projectId}/history/deletions`);
    assert.equal(feed.status, 200, JSON.stringify(feed.body));
    const line = feed.body.lines.find((l: { kind: string; action: string }) => l.kind === 'task' && l.action === 'deleted');
    assert.ok(line, JSON.stringify(feed.body));
    assert.deepEqual([line.actorOutside, line.actorOutsideDomain], [true, 'partnerco.example']);
    await invite('new@partnerco.example');
    await invite('staff@example.org');
    const names = (await pm.request('GET', `/projects/${projectId}/dashboard`)).body.invitations.people;
    const by = (n: string) => names.find((x: { name: string }) => x.name === n);
    assert.deepEqual([by('new@partnerco.example').outside, by('new@partnerco.example').outsideDomain], [true, 'partnerco.example']);
    assert.equal(by('staff@example.org').outside, false);
  });
});
