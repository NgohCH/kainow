import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from '../common/uuid7';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedProject, seedUser } from '../testing/projects';
import { allowExampleDomain } from '../testing/sub-projects';

type Item = { kind: string; projectId: string; projectName: string; label: string; since: string | null; link: string };

describe('role requests in Needs you (D172)', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  const ids: Record<string, string> = {};
  const c: Record<string, Client> = {};

  beforeEach(async () => {
    t = await startTestApp();
    ids.admin = await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    await allowExampleDomain(t.pool, ids.admin);
    for (const p of ['pm', 'owner']) ids[p] = await seedUser(t.pool, `${p}@example.org`);
    for (const p of ['admin', 'pm', 'owner']) c[p] = await t.signIn(`${p}@example.org`);
  });
  afterEach(async () => {
    await t?.close();
  });

  const needs = async (who: string) => {
    const r = await c[who].request('GET', '/dashboard/me');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return (r.body.needsYou as Item[]).filter((n) => n.kind === 'role_request');
  };

  test('an Administrator in no project sees an Owner request; the PM does not; an invitation clears it', async () => {
    const project = await seedProject(t.pool, { name: 'Harbour survey', members: [{ userId: ids.pm, role: 'pm' }] });
    const asked = await c.pm.request('POST', `/projects/${project}/role-requests`, { role: 'owner', suggestedName: 'Jane Tan', suggestedEmail: 'jane@example.org' });
    assert.equal(asked.status, 201);
    const seen = await needs('admin');
    assert.equal(seen.length, 1);
    assert.deepEqual(
      [seen[0].projectId, seen[0].projectName, seen[0].label, seen[0].link],
      [project, 'Harbour survey', 'Appoint an Owner: suggested Jane Tan (jane@example.org)', `#/projects/${project}/people`],
    );
    assert.equal(seen[0].since, new Date(asked.body.request.createdAt).toISOString());
    assert.deepEqual(await needs('pm'), []);
    t.clock.advanceSeconds(60);
    const sent = await c.admin.request('POST', `/projects/${project}/invitations`, { startsOn: '2026-11-09', role: 'owner', email: 'jane@example.org' });
    assert.equal(sent.status, 201);
    assert.deepEqual(await needs('admin'), []);
  });

  test('the Owner sees a Sponsor request but not an Owner request; an Administrator who is also the Owner sees it once', async () => {
    const project = await seedProject(t.pool, { name: 'Quay repairs', members: [{ userId: ids.pm, role: 'pm' }, { userId: ids.owner, role: 'owner' }] });
    assert.equal((await c.pm.request('POST', `/projects/${project}/role-requests`, { role: 'sponsor' })).status, 201);
    await t.pool.query(
      `INSERT INTO project_role_requests (id, project_id, role, requested_by, created_at) VALUES ($1, $2, 'owner', $3, now())`,
      [uuidv7(), project, ids.pm],
    );
    const owner = await needs('owner');
    assert.deepEqual(owner.map((n) => n.label), ['Appoint a Sponsor']);
    assert.equal((await needs('admin')).length, 2, 'the Administrator sees both');
    assert.deepEqual(await needs('pm'), []);

    await t.pool.query(`UPDATE users SET role = 'enterprise_administrator' WHERE id = $1`, [ids.owner]);
    const both = await needs('owner');
    assert.deepEqual(both.map((n) => n.label).sort(), ['Appoint a Sponsor', 'Appoint an Owner']);
  });

  test('a project that is not Draft, Planned or Active is left out', async () => {
    const project = await seedProject(t.pool, { members: [{ userId: ids.pm, role: 'pm' }] });
    assert.equal((await c.pm.request('POST', `/projects/${project}/role-requests`, { role: 'sponsor' })).status, 201);
    assert.equal((await needs('admin')).length, 1);
    await t.pool.query(`UPDATE projects SET status = 'deferred' WHERE id = $1`, [project]);
    assert.deepEqual(await needs('admin'), []);
  });
});
