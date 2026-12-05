import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedDepartment, seedProject, seedUser } from '../testing/projects';
import { ProjectsService } from '../projects/projects.service';
import { allowExampleDomain, markParent } from '../testing/sub-projects';

const NOT_FOR_OUTSIDE = 'External partners cannot use this.';

describe('external partners: the walls on organisation-wide routes', { skip: SKIP_NO_DB }, () => {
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
    test('GET /search finds P by name, and nothing from R', async () => {
      const found = await out.request('GET', '/search?q=Pulsar');
      assert.equal(found.status, 200, JSON.stringify(found.body));
      assert.ok(JSON.stringify(found.body).includes('Pulsar sub'), JSON.stringify(found.body));
      const none = await out.request('GET', '/search?q=Rhodium');
      assert.equal(none.status, 200, JSON.stringify(none.body));
      assert.ok(!JSON.stringify(none.body).includes('Rhodium'), JSON.stringify(none.body));
    });
    test('Home, notifications and email preferences name only P (and Q)', async () => {
      for (const path of ['/dashboard/me', '/notifications', '/email-preferences']) {
        const r = await out.request('GET', path);
        assert.equal(r.status, 200, `${path}: ${JSON.stringify(r.body)}`);
        assert.ok(!JSON.stringify(r.body).includes('Rhodium'), `${path}: ${JSON.stringify(r.body)}`);
      }
      assert.ok(JSON.stringify((await out.request('GET', '/dashboard/me')).body).includes('Pulsar sub'), 'Home names P');
      assert.ok(JSON.stringify((await out.request('GET', '/email-preferences')).body).includes('Pulsar sub'), 'email preferences name P');
    });
    test('the Home dashboard and the projects behind its numbers show P only, and no Organisation items', async () => {
      // Even an account somehow carrying the Administrator role gets nothing organisation-wide while it is outside.
      await t.pool.query(`UPDATE users SET role = 'enterprise_administrator' WHERE email = 'out@partnerco.example'`);
      const home = await out.request('GET', '/dashboard/home');
      assert.equal(home.status, 200, JSON.stringify(home.body));
      assert.equal(home.body.groups.org, null, JSON.stringify(home.body.groups));
      assert.ok(!JSON.stringify(home.body).includes('Rhodium'), JSON.stringify(home.body));
      for (const has of ['overdue', 'not_started']) {
        const r = await out.request('GET', `/dashboard/home/projects?has=${has}`);
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.ok(!JSON.stringify(r.body).includes('Rhodium'), JSON.stringify(r.body));
      }
    });
    test('the parent Q is read by name only (D144)', async () => {
      const r = await out.request('GET', `/projects/${parentQ}`);
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.deepEqual(Object.keys(r.body.project).sort(), ['id', 'isParent', 'name', 'sharedItems', 'status']);
      assert.equal(r.body.project.name, 'Quasar parent');
      assert.ok(!JSON.stringify(r.body).includes('Pulsar') || r.body.project.sharedItems.length === 0, JSON.stringify(r.body));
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
    // [method, path, status]: 403, or 404 where the route itself answers that to someone without the grant (the leadership dashboard, go-live: its service hides itself from non-administrators).
    const routes: Array<[string, string, number]> = [
      ['GET', '/users', 403], ['GET', '/admin/operations', 403], ['GET', '/admin/updates', 403], ['GET', '/admin/storage/admins', 403],
      ['GET', '/admin/leadership-grants', 403], ['GET', '/admin/analytics', 403], ['GET', '/admin/access-settings', 403], ['GET', '/admin/settings/summary', 403],
      ['GET', '/admin/report-types', 403], ['GET', '/admin/resources/maintainers', 403], ['GET', '/admin/resources/settings', 403],
      ['GET', '/admin/sign-in', 403], ['GET', '/admin/feedback', 403], ['GET', '/go-live', 404], ['GET', '/ai/models', 403], ['GET', '/ai/spend', 403],
      ['GET', '/deliveries', 403], ['GET', '/organisation', 403], ['GET', '/security/admin-cases', 403], ['GET', '/security/cases', 403],
      ['GET', '/security/grants', 403], ['GET', '/security/reviewers', 403], ['GET', '/approval-policy', 403], ['GET', '/notification-settings', 403],
      ['GET', '/settings/analysis', 403], ['GET', '/dashboard/leadership', 404], ['POST', '/resources/catalogue/items', 403],
    ];
    for (const [method, path, status] of routes) {
      test(`${method} ${path} answers ${status}`, async () => {
        const r = await out.request(method, path, method === 'POST' ? {} : undefined);
        assert.equal(r.status, status, `${path}: ${JSON.stringify(r.body).slice(0, 200)}`);
      });
    }
  });
});

describe('assertMayCreate', () => {
  test('refuses an outside user before any lookup, with its own message', async () => {
    const service = new ProjectsService(null as never, null as never, null as never, null as never, null as never, null as never, null as never);
    await assert.rejects(
      service.assertMayCreate({ id: 'u', email: 'out@partnerco.example', role: 'member', outside: true } as never),
      (e: any) => e.getStatus() === 403 && e.message === 'External partners cannot create projects.',
    );
  });
});
