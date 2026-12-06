import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedProject, seedUser } from '../testing/projects';
import { allowExampleDomain } from '../testing/sub-projects';

const PARENT_TEXT = "A sub-project's Project Manager, Owner and Sponsors are the parent project's. Appoint them on the parent project.";

describe('role requests (D172)', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  const ids: Record<string, string> = {};
  const c: Record<string, Client> = {};
  let project: string;

  beforeEach(async () => {
    t = await startTestApp();
    ids.admin = await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    await allowExampleDomain(t.pool, ids.admin);
    for (const p of ['pm', 'deputy', 'ann']) ids[p] = await seedUser(t.pool, `${p}@example.org`);
    project = await seedProject(t.pool, {
      name: 'Harbour survey',
      members: [{ userId: ids.pm, role: 'pm' }, { userId: ids.deputy, role: 'deputy_pm' }, { userId: ids.ann, role: 'member' }],
    });
    for (const p of ['admin', 'pm', 'deputy', 'ann']) c[p] = await t.signIn(`${p}@example.org`);
  });
  afterEach(async () => {
    await t?.close();
  });

  const ask = (who: string, b: object, id = project) => c[who].request('POST', `/projects/${id}/role-requests`, b);
  const open = async (who: string, id = project) => (await c[who].request('GET', `/projects/${id}`)).body.project.roleRequests as Array<Record<string, any>> | undefined;
  const invite = (b: object) => c.admin.request('POST', `/projects/${project}/invitations`, { startsOn: '2026-11-09', ...b });
  const tokenFor = async (email: string) => {
    const link = await t.lastInvitationLink(email);
    return link.slice(link.lastIndexOf('/') + 1);
  };

  test('a Deputy raises an Owner request: the project team sees it, a Member does not, a second is refused', async () => {
    const r = await ask('deputy', { role: 'owner', suggestedName: ' Jane Tan ', suggestedEmail: ' Jane@Example.org ', note: 'She sponsors the budget' });
    assert.equal(r.status, 201);
    assert.deepEqual([r.body.request.role, r.body.request.state, r.body.request.suggestedEmail, r.body.request.suggestedName, r.body.request.requestedBy.displayName], ['owner', 'waiting', 'jane@example.org', 'Jane Tan', 'deputy']);
    assert.equal(r.body.request.requestedBy.id, ids.deputy);
    const seen = await open('pm');
    assert.equal(seen?.length, 1);
    assert.deepEqual([seen?.[0].state, seen?.[0].suggestedEmail], ['waiting', 'jane@example.org']);
    assert.equal((await open('admin'))?.length, 1);
    assert.equal(await open('ann'), undefined, 'a Member does not see requests');
    const again = await ask('pm', { role: 'owner' });
    assert.equal(again.status, 409);
    assert.equal(again.body.message, 'An Owner has already been asked for.');
    const audit = (await t.pool.query(`SELECT detail FROM audit_events WHERE action = 'project.role_request.raised'`)).rows;
    assert.deepEqual(audit.map((a) => a.detail), [{ role: 'owner' }]);
  });

  test('who may ask, and what is checked', async () => {
    const ann = await ask('ann', { role: 'owner' });
    assert.equal(ann.status, 403);
    assert.equal(ann.body.message, 'Only the Project Manager or a Deputy can ask for an Owner or Sponsor.');
    assert.equal((await ask('pm', { role: 'member' })).body.message, 'Choose Owner or Sponsor.');
    assert.equal((await ask('pm', { role: 'sponsor', suggestedEmail: 'not an address' })).body.message, 'Enter a work email address, or leave it empty.');
    assert.equal((await ask('pm', { role: 'sponsor', suggestedName: 'x'.repeat(201) })).body.message, 'Keep the name under 200 characters.');
    assert.equal((await ask('pm', { role: 'sponsor', note: 'x'.repeat(1001) })).body.message, 'Keep the note under 1000 characters.');
    const blank = await ask('pm', { role: 'sponsor', suggestedEmail: '  ', suggestedName: '', note: '   ' });
    assert.equal(blank.status, 201);
    assert.deepEqual(
      (await t.pool.query(`SELECT suggested_email, suggested_name, note FROM project_role_requests`)).rows,
      [{ suggested_email: null, suggested_name: null, note: null }],
    );
    await t.pool.query(`UPDATE projects SET status = 'deferred'`);
    const deferred = await ask('pm', { role: 'owner' });
    assert.equal(deferred.status, 409);
    assert.equal(deferred.body.message, 'Ask for an Owner or Sponsor while the project is Draft, Planned or Active.');
    await seedUser(t.pool, 'stranger@example.org');
    c.stranger = await t.signIn('stranger@example.org');
    assert.equal((await ask('stranger', { role: 'owner' })).status, 404);
  });

  test('an invitation moves the request to invited; a decline puts it back; an accepted one closes it', async () => {
    await seedUser(t.pool, 'jane@example.org');
    assert.equal((await ask('pm', { role: 'owner', suggestedEmail: 'jane@example.org' })).status, 201);
    t.clock.advanceSeconds(60);
    const sent = await invite({ role: 'owner', email: 'jane@example.org' });
    assert.equal(sent.status, 201);
    assert.equal((await open('pm'))?.[0].state, 'invited');
    const jane = await t.signIn('jane@example.org');
    assert.equal((await jane.request('POST', `/invitations/by-token/${await tokenFor('jane@example.org')}/decline`)).status, 200);
    assert.equal((await open('pm'))?.[0].state, 'waiting');
    t.clock.advanceSeconds(60);
    assert.equal((await invite({ role: 'owner', email: 'jane@example.org' })).status, 201);
    assert.equal((await open('pm'))?.[0].state, 'invited');
    assert.equal((await jane.request('POST', `/invitations/by-token/${await tokenFor('jane@example.org')}/accept`)).status, 200);
    assert.deepEqual(await open('pm'), [], 'met: the request is closed');
    const owner = await ask('pm', { role: 'owner' });
    assert.equal(owner.status, 409);
    assert.equal(owner.body.message, 'This project already has an Owner.');
  });

  test('a direct appointment after the request closes it; one before it does not', async () => {
    const sue = await seedUser(t.pool, 'sue@example.org');
    const appoint = () => c.admin.request('POST', `/projects/${project}/members`, { role: 'sponsor', userId: sue, startsOn: '2026-11-09' });
    assert.equal((await appoint()).status, 201);
    t.clock.advanceSeconds(60);
    assert.equal((await ask('pm', { role: 'sponsor' })).status, 201);
    assert.equal((await open('pm'))?.[0].state, 'waiting', 'a Sponsor appointed before the request does not meet it');
    t.clock.advanceSeconds(60);
    const ben = await seedUser(t.pool, 'ben@example.org');
    assert.equal((await c.admin.request('POST', `/projects/${project}/members`, { role: 'sponsor', userId: ben, startsOn: '2026-11-09' })).status, 201);
    assert.deepEqual(await open('pm'), [], 'a Sponsor appointed after it does');
  });

  test('a Sponsor invitation issued before the request leaves it waiting', async () => {
    await seedUser(t.pool, 'sam@example.org');
    assert.equal((await invite({ role: 'sponsor', email: 'sam@example.org' })).status, 201);
    t.clock.advanceSeconds(60);
    assert.equal((await ask('pm', { role: 'sponsor' })).status, 201);
    assert.equal((await open('pm'))?.[0].state, 'waiting');
    const second = await ask('deputy', { role: 'sponsor' });
    assert.equal(second.status, 409);
    assert.equal(second.body.message, 'A Sponsor has already been asked for.');
  });

  test('withdrawing', async () => {
    const id = (await ask('deputy', { role: 'sponsor' })).body.request.id as string;
    const ann = await c.ann.request('POST', `/role-requests/${id}/withdraw`);
    assert.equal(ann.status, 403);
    assert.equal(ann.body.message, 'Only the person who asked, or the Project Manager, can withdraw this request.');
    assert.equal((await c.pm.request('POST', `/role-requests/${id}/withdraw`)).status, 200);
    assert.deepEqual(await open('pm'), []);
    const again = await c.pm.request('POST', `/role-requests/${id}/withdraw`);
    assert.equal(again.status, 409);
    assert.equal(again.body.message, 'This request is already closed.');
    assert.equal((await c.pm.request('POST', `/role-requests/not-an-id/withdraw`)).status, 404);
    assert.equal((await ask('pm', { role: 'sponsor' })).status, 201, 'a withdrawn request no longer blocks a new one');
    const mine = (await ask('deputy', { role: 'owner' })).body.request.id as string;
    assert.equal((await c.deputy.request('POST', `/role-requests/${mine}/withdraw`)).status, 200, 'the requester may withdraw');
    await seedUser(t.pool, 'stranger@example.org');
    c.stranger = await t.signIn('stranger@example.org');
    const other = (await ask('pm', { role: 'owner' })).body.request.id as string;
    assert.equal((await c.stranger.request('POST', `/role-requests/${other}/withdraw`)).status, 404);
  });

  test('an Active project with an Owner, and a sub-project, refuse', async () => {
    const owner = await seedUser(t.pool, 'owner@example.org');
    const active = await seedProject(t.pool, { status: 'active', members: [{ userId: ids.pm, role: 'pm' }, { userId: owner, role: 'owner' }] });
    const r = await ask('pm', { role: 'owner' }, active);
    assert.equal(r.status, 409);
    assert.equal(r.body.message, 'This project already has an Owner.');
    assert.equal((await ask('pm', { role: 'sponsor' }, active)).status, 201, 'a Sponsor may still be asked for');
    const sub = await seedProject(t.pool, { members: [{ userId: ids.pm, role: 'pm' }] });
    await t.pool.query(`UPDATE projects SET parent_id = $2 WHERE id = $1`, [sub, project]);
    const s = await ask('pm', { role: 'sponsor' }, sub);
    assert.equal(s.status, 409);
    assert.equal(s.body.message, PARENT_TEXT);
  });
});
