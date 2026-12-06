import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedDepartment, seedProject, seedUser } from '../testing/projects';
import { allowExampleDomain } from '../testing/sub-projects';

describe('project setup state (D172)', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  const ids: Record<string, string> = {};
  const c: Record<string, Client> = {};
  let project: string;
  let dept: string;

  beforeEach(async () => {
    t = await startTestApp();
    const admin = await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    await allowExampleDomain(t.pool, admin);
    for (const p of ['pm', 'ann', 'newbie', 'stranger']) ids[p] = await seedUser(t.pool, `${p}@example.org`);
    dept = await seedDepartment(t.pool, 'Registry');
    project = await seedProject(t.pool, {
      status: 'active',
      name: 'Harbour survey',
      members: [{ userId: ids.pm, role: 'pm' }, { userId: ids.ann, role: 'member' }],
    });
    for (const p of ['pm', 'ann', 'newbie', 'stranger']) c[p] = await t.signIn(`${p}@example.org`);
  });
  afterEach(async () => {
    await t?.close();
  });

  const create = (who: Client, body: object = {}) =>
    who.request('POST', '/projects', { name: 'New works', purpose: 'Build it', owningDepartmentId: dept, ...body });
  const setup = (who: Client, how: unknown, p = project) => who.request('POST', `/projects/${p}/setup`, { how });

  test('a project is guided only when created so', async () => {
    const guided = await create(c.pm, { guided: true });
    assert.equal(guided.status, 201, JSON.stringify(guided.body));
    assert.deepEqual(guided.body.project.setup, { guided: true, closed: null });
    const plain = await create(c.pm, { name: 'Plain works' });
    assert.equal(plain.status, 201, JSON.stringify(plain.body));
    assert.deepEqual(plain.body.project.setup, { guided: false, closed: null });
    const audit = await t.pool.query(`SELECT detail FROM audit_events WHERE action = 'project.created' AND subject_id = $1`, [guided.body.project.id]);
    assert.equal(audit.rows[0].detail.guided, true);
  });

  test('the guided flag is checked', async () => {
    const bad = await create(c.pm, { guided: 'yes' });
    assert.deepEqual([bad.status, bad.body.message], [400, 'Say whether the project is created through the setup guide.']);
    const parent = await create(c.pm, { guided: true, isParent: true });
    assert.deepEqual([parent.status, parent.body.message], [400, 'The setup guide is for projects that are not parents of sub-projects.']);
  });

  test('hasBeenProjectManager stays true after the role is revoked', async () => {
    assert.equal((await c.newbie.request('GET', '/projects')).body.hasBeenProjectManager, false);
    const made = await create(c.newbie);
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.equal((await c.newbie.request('GET', '/projects')).body.hasBeenProjectManager, true);
    await t.pool.query(`UPDATE memberships SET revoked_at = now(), revoked_by = $2 WHERE project_id = $1 AND user_id = $2`, [made.body.project.id, ids.newbie]);
    assert.equal((await c.newbie.request('GET', '/projects')).body.hasBeenProjectManager, true);
  });

  test('only the Project Manager closes the setup, and the first close stands', async () => {
    assert.equal((await setup(c.stranger, 'hidden')).status, 404);
    const no = await setup(c.ann, 'hidden');
    assert.deepEqual([no.status, no.body.message], [403, 'Only the Project Manager can finish or hide the setup.']);
    const bad = await setup(c.pm, 'later');
    assert.deepEqual([bad.status, bad.body.message], [400, 'Say whether the setup is finished or hidden.']);
    const first = await setup(c.pm, 'hidden');
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(first.body.setup.closed, 'hidden');
    const again = await setup(c.pm, 'finished');
    assert.equal(again.status, 200);
    assert.equal(again.body.setup.closed, 'hidden');
    assert.equal((await c.ann.request('GET', `/projects/${project}`)).body.project.setup.closed, 'hidden');
    const rows = await t.pool.query(`SELECT detail FROM audit_events WHERE action = 'project.setup.closed' AND subject_id = $1`, [project]);
    assert.equal(rows.rowCount, 1);
    assert.deepEqual(rows.rows[0].detail, { how: 'hidden' });
  });
});

describe("the organisation's first project is not guided (D172)", { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  beforeEach(async () => {
    t = await startTestApp();
  });
  afterEach(async () => {
    await t?.close();
  });

  test('an Administrator creating the first project through the guide is refused; the plain form works', async () => {
    const admin = await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    await allowExampleDomain(t.pool, admin);
    const dept = await seedDepartment(t.pool, 'Registry');
    const a = await t.signIn('admin@example.org');
    const body = { name: 'First works', purpose: 'Build it', owningDepartmentId: dept };
    const guided = await a.request('POST', '/projects', { ...body, guided: true });
    assert.deepEqual([guided.status, guided.body.message], [400, "The organisation's first project is set up from the plain form."]);
    const plain = await a.request('POST', '/projects', body);
    assert.equal(plain.status, 201, JSON.stringify(plain.body));
  });
});
