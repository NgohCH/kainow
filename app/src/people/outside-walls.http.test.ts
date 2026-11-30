import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedDepartment, seedProject, seedUser } from '../testing/projects';
import { allowExampleDomain, markParent } from '../testing/sub-projects';

const NOT_FOR_OUTSIDE = 'Outside members cannot use this.';

describe('outside members: the walls on organisation-wide routes', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let out: Client;
  let projectP: string;
  let parentQ: string;
  let projectR: string;
  let dept: string;

  beforeEach(async () => {
    t = await startTestApp();
    const adminId = await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    await allowExampleDomain(t.pool, adminId);
    const pm = await seedUser(t.pool, 'pm@example.org');
    const outId = await seedUser(t.pool, 'out@partnerco.example');
    dept = await seedDepartment(t.pool, 'Registry');
    parentQ = await seedProject(t.pool, { status: 'active', name: 'Quasar parent', departmentId: dept, members: [{ userId: pm, role: 'pm' }] });
    await markParent(t.pool, parentQ);
    projectP = await seedProject(t.pool, { status: 'active', name: 'Pulsar sub', departmentId: dept, members: [{ userId: pm, role: 'pm' }, { userId: outId, role: 'member' }] });
    await t.pool.query(`UPDATE projects SET parent_id = $2 WHERE id = $1`, [projectP, parentQ]);
    projectR = await seedProject(t.pool, { status: 'active', name: 'Rhodium secret', departmentId: dept, members: [{ userId: pm, role: 'pm' }] });
    // Signed in first (an outside account gets no emailed code), then marked outside; the guard reads the mark each request.
    out = await t.signIn('out@partnerco.example');
    await t.pool.query(`UPDATE users SET outside = true WHERE id = $1`, [outId]);
  });
  afterEach(async () => {
    await t?.close();
  });

  const refused = (r: { status: number; body: any }, message = NOT_FOR_OUTSIDE) => assert.deepEqual([r.status, r.body.message], [403, message], JSON.stringify(r.body));

  describe('A.2: organisation-wide routes open to every signed-in person', () => {
    test('GET /departments', async () => refused(await out.request('GET', '/departments')));
    test('PUT /me/department', async () => refused(await out.request('PUT', '/me/department', { departmentId: dept })));
    test('GET /stage-templates', async () => refused(await out.request('GET', '/stage-templates')));
    test('GET /resources/catalogue', async () => refused(await out.request('GET', '/resources/catalogue')));
    test('GET /ai/usage/mine', async () => refused(await out.request('GET', '/ai/usage/mine')));
    test('POST /projects', async () =>
      refused(await out.request('POST', '/projects', { name: 'New', purpose: 'p', owningDepartmentId: dept })));
    test('POST /projects/:id/duplicate', async () => refused(await out.request('POST', `/projects/${projectP}/duplicate`, {})));
    test('POST /projects/:id/sub-projects', async () => refused(await out.request('POST', `/projects/${projectP}/sub-projects`, { name: 'Sub' })));
    test('GET /report-types stays open: a Member submitting an output suggests a type from it', async () => {
      assert.equal((await out.request('GET', '/report-types')).status, 200);
    });
  });

  describe('project-scoped routes show only their project', () => {
    test('GET /projects lists P and the name of its parent Q, not R', async () => {
      const r = await out.request('GET', '/projects');
      assert.equal(r.status, 200, JSON.stringify(r.body));
      const text = JSON.stringify(r.body);
      assert.ok(text.includes('Pulsar sub') && text.includes('Quasar parent'), text);
      assert.ok(!text.includes('Rhodium'), text);
    });
    test('GET /search finds nothing from R', async () => {
      const r = await out.request('GET', '/search?q=Rhodium');
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.ok(!JSON.stringify(r.body).includes('Rhodium'), JSON.stringify(r.body));
    });
    test('Home, notifications and email preferences name only P (and Q)', async () => {
      for (const path of ['/dashboard/me', '/notifications', '/email-preferences']) {
        const r = await out.request('GET', path);
        assert.equal(r.status, 200, `${path}: ${JSON.stringify(r.body)}`);
        assert.ok(!JSON.stringify(r.body).includes('Rhodium'), `${path}: ${JSON.stringify(r.body)}`);
      }
      assert.ok(JSON.stringify((await out.request('GET', '/email-preferences')).body).includes('Pulsar sub'));
    });
    test("GET /projects/R is 404, and R's other routes too", async () => {
      assert.equal((await out.request('GET', `/projects/${projectR}`)).status, 404);
      assert.equal((await out.request('GET', `/projects/${projectR}/dashboard`)).status, 404);
    });
    test('GET /me/profile works', async () => {
      assert.equal((await out.request('GET', '/me/profile')).status, 200);
    });
  });

  describe('A.1: routes that need an Administrator action or a grant', () => {
    const paths = [
      '/users', '/admin/operations', '/admin/updates', '/admin/storage/admins', '/admin/leadership-grants', '/admin/analytics',
      '/admin/access-settings', '/admin/settings', '/admin/report-types', '/admin/resources/maintainers', '/admin/feedback',
      '/go-live', '/ai/models', '/ai/spend', '/deliveries', '/organisation', '/security/admin-cases',
    ];
    for (const path of paths) {
      test(`GET ${path} is refused or not found`, async () => {
        const r = await out.request('GET', path);
        assert.ok([403, 404].includes(r.status), `${path}: ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
      });
    }
  });
});
