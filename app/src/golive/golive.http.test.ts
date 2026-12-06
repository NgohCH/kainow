import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from '../common/uuid7';
import { Sweep } from '../notifications/sweep';
import { refreshChecklist } from './checklist';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { pngHeader } from '../testing/images';
import { seedDepartment, seedProject, seedUser } from '../testing/projects';

const step = (body: any, key: string) => body.steps.find((s: any) => s.key === key);
const events = async (t: TestApp) => (await t.pool.query(`SELECT step_key, action, actor_id, note FROM golive_events ORDER BY at, id`)).rows;

describe('go-live checklist', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let admin: Client;
  let adminId: string;

  beforeEach(async () => {
    t = await startTestApp();
    adminId = await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    admin = await t.signIn('admin@example.org');
  });
  afterEach(async () => {
    await t?.close();
  });

  const get = async () => (await admin.request('GET', '/go-live')).body;
  const queueTestEmail = async (status: string) => {
    await t.pool.query(
      `INSERT INTO email_outbox (id, to_address, subject, text_body, kind, initiated_by, status, created_at)
       VALUES ($1, 'admin@example.org', 'Test', 'Test', 'test', 'person', $2, now())`,
      [uuidv7(), status],
    );
  };

  const recordCustodian = async () => {
    const r = await admin.request('PUT', '/organisation/recovery-custodian', { name: 'Casey Custodian', contact: 'custodian@example.org' });
    assert.equal(r.status, 200);
  };

  test('everyone but an Active Enterprise Administrator gets 404 on every route', async () => {
    await seedUser(t.pool, 'member@example.org');
    const member = await t.signIn('member@example.org');
    const routes: [string, string][] = [['GET', '/go-live'], ['GET', '/go-live/summary'], ['POST', '/go-live/steps/recovery/tick'], ['POST', '/go-live/steps/recovery/untick'], ['POST', '/go-live/steps/logos/skip']];
    for (const [method, path] of routes) {
      assert.equal((await member.request(method, path, method === 'POST' ? {} : undefined)).status, 404, `${method} ${path}`);
    }
    assert.equal((await admin.request('GET', '/go-live/summary')).status, 200);
    assert.equal((await t.anonymous('GET', '/go-live')).status, 401);
  });

  test('the page lists the 14 steps in order with text, explanation and link', async () => {
    const body = await get();
    assert.deepEqual(body.steps.map((s: any) => s.key), ['organisation', 'signin', 'logos', 'second_admin', 'recovery', 'mailbox', 'test_email', 'calendar', 'backups', 'department', 'users', 'project', 'storage', 'updates']);
    assert.deepEqual(body.steps.map((s: any) => s.position), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
    assert.equal(step(body, 'organisation').text, 'Register your organisation: its name and email domains');
    assert.equal(step(body, 'organisation').link, '#/organisation');
    assert.ok(body.steps.every((s: any) => s.explanation.length > 0 && s.explanation.length <= 160));
    assert.deepEqual(body.steps.map((s: any) => s.mode), ['auto', 'auto_or_skip', 'auto_or_skip', 'auto', 'confirm', 'confirm', 'confirm', 'confirm', 'auto', 'auto', 'auto', 'auto', 'auto_or_skip', 'auto']);
    assert.deepEqual([body.closedAt, body.notDoneAtClose], [null, []]);
  });

  test('the signin step is position 2, optional, and ticks itself when Microsoft is set up and everyday codes are Off', async () => {
    let body = await get();
    assert.deepEqual([step(body, 'signin').position, step(body, 'signin').mode, step(body, 'signin').link], [2, 'auto_or_skip', '#/settings/sign-in']);
    assert.equal(step(body, 'signin').text, 'Set up Microsoft sign-in and turn off everyday emailed codes (optional)');
    assert.equal(step(body, 'signin').explanation, "Staff sign in with your organisation's Microsoft account. Skip this if you do not use Microsoft 365: everyone then signs in with an emailed code.");
    assert.equal(step(body, 'signin').done, false);
    await t.pool.query(`UPDATE sign_in_settings SET email_codes_everyday = false`);
    assert.equal(step(await get(), 'signin').done, false, 'codes Off without Microsoft is not enough');
    await t.pool.query(`UPDATE sign_in_settings SET email_codes_everyday = true`);
    await signInSetUp();
    await t.pool.query(`UPDATE sign_in_settings SET email_codes_everyday = true`);
    assert.equal(step(await get(), 'signin').done, false, 'Microsoft without codes Off is not enough');
    await t.pool.query(`UPDATE sign_in_settings SET email_codes_everyday = false`);
    body = await get();
    assert.deepEqual([step(body, 'signin').done, step(body, 'signin').tickedBy], [true, 'kainow']);
    await t.pool.query(`UPDATE sign_in_settings SET email_codes_everyday = true`);
    assert.equal(step(await get(), 'signin').done, false, 'Kainow withdraws its tick when the condition lapses');
  });

  test('the signin step can be skipped, a skip stays when nothing is set up, and Kainow ticks it over a skip once set up', async () => {
    assert.equal(step(await get(), 'signin').canTick, true, 'an Administrator may skip it');
    assert.equal((await admin.request('POST', '/go-live/steps/signin/tick', {})).status, 409, 'it cannot be marked done by hand');
    const skipped = await admin.request('POST', '/go-live/steps/signin/skip', { note: 'No Microsoft 365 here' });
    assert.equal(skipped.status, 200);
    assert.deepEqual([step(skipped.body, 'signin').done, step(skipped.body, 'signin').skipped, step(skipped.body, 'signin').tickedBy.id], [true, true, adminId]);
    assert.equal(step(await get(), 'signin').skipped, true, 'a refresh keeps the skip');
    await signInSetUp();
    const body = await get();
    assert.deepEqual([step(body, 'signin').done, step(body, 'signin').skipped, step(body, 'signin').tickedBy], [true, false, 'kainow']);
  });

  test('the AI item is for information only: shown after the steps, not counted, never blocking', async () => {
    const body = await get();
    assert.deepEqual(body.information.map((i: any) => [i.key, i.text, i.link]), [
      ['ai', 'AI: at least one approved model; projects need their own connection and limits before AI runs', '#/ai'],
    ]);
    assert.equal(body.steps.length, 14);
    assert.ok(!body.steps.some((s: any) => s.key === 'ai'));
  });

  test('the organisation step ticks itself once the organisation is registered', async () => {
    await t.close();
    t = await startTestApp(undefined, { organisation: false });
    adminId = await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    admin = await t.signIn('admin@example.org');
    assert.equal((await admin.request('GET', '/go-live')).status, 409, 'closed until setup is finished');
    await admin.request('POST', '/organisation/name', { name: 'Example Organisation' });
    await admin.request('POST', '/domains', { domain: 'example.org' });
    await admin.request('POST', '/departments', { name: 'Operations' });
    assert.equal((await admin.request('POST', '/organisation/finish', {})).status, 200);
    const body = await get();
    assert.deepEqual([step(body, 'organisation').done, step(body, 'organisation').tickedBy], [true, 'kainow']);
    assert.equal((await get()).steps.filter((s: any) => s.key === 'organisation').length, 1);
    assert.deepEqual((await events(t)).filter((e) => e.step_key === 'organisation'), [{ step_key: 'organisation', action: 'ticked', actor_id: null, note: null }], 'ticked once, by Kainow');
  });

  test('second administrator, department and logo tick themselves', async () => {
    let body = await get();
    assert.deepEqual(['second_admin', 'department', 'logos'].map((k) => step(body, k).done), [false, false, false]);
    await seedUser(t.pool, 'second@example.org', 'enterprise_administrator');
    await seedDepartment(t.pool);
    assert.equal((await admin.upload('PUT', '/organisation/logos/square', pngHeader(64, 64), 'image/png')).status, 200);
    body = await get();
    for (const k of ['second_admin', 'department', 'logos']) assert.deepEqual([k, step(body, k).done, step(body, k).tickedBy], [k, true, 'kainow']);
    assert.equal(body.steps.filter((s: any) => s.done).length, 4, 'with the organisation');
    assert.deepEqual((await admin.request('GET', '/go-live/summary')).body, { open: true, done: 4, total: 14 });
  });

  test('a disabled second Administrator does not count', async () => {
    const id = await seedUser(t.pool, 'second@example.org', 'enterprise_administrator');
    await t.pool.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [id]);
    assert.equal(step(await get(), 'second_admin').done, false);
  });

  test('an Administrator who is also a project Member does not make "users" true', async () => {
    await seedProject(t.pool, { status: 'draft', members: [{ userId: adminId, role: 'pm' }] });
    assert.equal(step(await get(), 'users').done, false);
    const member = await seedUser(t.pool, 'member@example.org');
    await t.pool.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [member]);
    assert.equal(step(await get(), 'users').done, false, 'a disabled account does not count');
    await t.pool.query(`UPDATE users SET status = 'active' WHERE id = $1`, [member]);
    assert.equal(step(await get(), 'users').done, true);
  });

  test('a test email that is queued or failed does not enable the test-email step; a sent one does', async () => {
    assert.equal(step(await get(), 'test_email').canTick, false);
    await queueTestEmail('queued');
    await queueTestEmail('failed');
    assert.equal(step(await get(), 'test_email').canTick, false);
    const refused = await admin.request('POST', '/go-live/steps/test_email/tick', {});
    assert.deepEqual([refused.status, refused.body.message], [409, 'Send a test email first, then check it arrived.']);
    await queueTestEmail('sent');
    assert.equal(step(await get(), 'test_email').canTick, true);
    const ok = await admin.request('POST', '/go-live/steps/test_email/tick', {});
    assert.equal(ok.status, 200);
    assert.equal(step(ok.body, 'test_email').done, true);
  });

  test('a project that was Active and then Deferred still counts', async () => {
    const id = await seedProject(t.pool, { status: 'deferred', members: [{ userId: adminId, role: 'pm' }] });
    assert.equal(step(await get(), 'project').done, false);
    await t.pool.query(
      `INSERT INTO project_transitions (id, project_id, from_status, to_status, actor_id, at) VALUES ($1, $2, 'planned', 'active', $3, now())`,
      [uuidv7(), id, adminId],
    );
    assert.equal(step(await get(), 'project').done, true);
  });

  test('a project still in draft or planned does not count', async () => {
    await seedProject(t.pool, { status: 'planned', members: [{ userId: adminId, role: 'pm' }] });
    assert.equal(step(await get(), 'project').done, false);
  });

  test('tick, note, untick and skip are recorded, and a note is limited to 200 characters', async () => {
    const ticked = await admin.request('POST', '/go-live/steps/calendar/tick', { note: 'Restore tested on 3 Dec' });
    assert.equal(ticked.status, 200);
    const b = step(ticked.body, 'calendar');
    assert.deepEqual([b.done, b.tickedBy, b.note], [true, { id: adminId, name: 'admin' }, 'Restore tested on 3 Dec']);
    assert.equal((await admin.request('POST', '/go-live/steps/recovery/tick', { note: 'x'.repeat(201) })).status, 400);
    const un = await admin.request('POST', '/go-live/steps/calendar/untick');
    assert.deepEqual([step(un.body, 'calendar').done, step(un.body, 'calendar').note], [false, null]);
    const skipped = await admin.request('POST', '/go-live/steps/logos/skip', { note: 'Later' });
    assert.deepEqual([step(skipped.body, 'logos').done, step(skipped.body, 'logos').skipped, step(skipped.body, 'logos').tickedBy.id], [true, true, adminId]);
    assert.equal(step((await admin.request('POST', '/go-live/steps/logos/untick')).body, 'logos').skipped, false);
    assert.equal((await admin.request('POST', '/go-live/steps/nonsense/tick', {})).status, 404);
    const rows = (await events(t)).filter((e) => e.actor_id === adminId);
    assert.deepEqual(rows.map((r) => [r.step_key, r.action, r.note]), [
      ['calendar', 'ticked', 'Restore tested on 3 Dec'], ['calendar', 'unticked', null], ['logos', 'ticked', 'Skipped. Later'], ['logos', 'unticked', null],
    ]);
  });

  test('an automatic logo tick cannot be skipped or unticked; a skip can be undone', async () => {
    assert.equal((await admin.upload('PUT', '/organisation/logos/square', pngHeader(64, 64), 'image/png')).status, 200);
    assert.equal(step(await get(), 'logos').canUntick, false);
    for (const path of ['/go-live/steps/logos/skip', '/go-live/steps/logos/untick']) {
      const r = await admin.request('POST', path, {});
      assert.deepEqual([r.status, r.body.message], [409, 'Kainow ticks this step itself.'], path);
    }
    assert.equal(step(await get(), 'logos').tickedBy, 'kainow');
    await t.pool.query(`DELETE FROM organisation_logos`);
    await t.pool.query(`UPDATE golive_steps SET ticked_by = NULL, ticked_at = NULL WHERE key = 'logos'`);
    const skipped = await admin.request('POST', '/go-live/steps/logos/skip', {});
    assert.deepEqual([step(skipped.body, 'logos').canUntick, step(skipped.body, 'logos').canTick], [true, false]);
    assert.equal(step((await admin.request('POST', '/go-live/steps/logos/untick')).body, 'logos').done, false);
  });

  test('the logos and calendar texts use straight apostrophes', async () => {
    const body = await get();
    assert.equal(step(body, 'logos').text, "Upload your organisation's logos (optional)");
    assert.equal(step(body, 'calendar').text, "Set the working weekdays and this year's holidays");
  });

  test('a done step cannot be ticked again and a step that is not done cannot be unticked', async () => {
    await recordCustodian();
    const first = await admin.request('POST', '/go-live/steps/recovery/tick', { note: 'First' });
    assert.equal(first.status, 200);
    assert.deepEqual([step(first.body, 'recovery').canTick, step(first.body, 'recovery').canUntick], [false, true], 'a done Confirm step');
    const before = (await t.pool.query(`SELECT ticked_by, ticked_at, note FROM golive_steps WHERE key = 'recovery'`)).rows[0];
    const again = await admin.request('POST', '/go-live/steps/recovery/tick', { note: 'Second' });
    assert.deepEqual([again.status, again.body.message], [409, 'This step is already done.']);
    assert.deepEqual((await t.pool.query(`SELECT ticked_by, ticked_at, note FROM golive_steps WHERE key = 'recovery'`)).rows[0], before, 'who and when kept');
    const notDone = await admin.request('POST', '/go-live/steps/calendar/untick');
    assert.deepEqual([notDone.status, notDone.body.message], [409, 'This step is not done.']);
    assert.deepEqual([step(await get(), 'calendar').canTick, step(await get(), 'calendar').canUntick], [true, false], 'a Confirm step not done');
    await admin.request('POST', '/go-live/steps/logos/skip', {});
    const skipAgain = await admin.request('POST', '/go-live/steps/logos/skip', {});
    assert.deepEqual([skipAgain.status, skipAgain.body.message], [409, 'This step is already done.']);
    assert.deepEqual((await events(t)).filter((e) => e.actor_id === adminId).map((e) => [e.step_key, e.action]), [['recovery', 'ticked'], ['logos', 'ticked']], 'no history for refused changes');
  });

  test('a skipped logos step becomes a Kainow tick once a logo is uploaded', async () => {
    await admin.request('POST', '/go-live/steps/logos/skip', { note: 'Later' });
    assert.equal(step(await get(), 'logos').skipped, true);
    assert.equal((await admin.upload('PUT', '/organisation/logos/square', pngHeader(64, 64), 'image/png')).status, 200);
    const logos = step(await get(), 'logos');
    assert.deepEqual([logos.done, logos.skipped, logos.tickedBy, logos.canUntick, logos.note], [true, false, 'kainow', false, null]);
    assert.deepEqual((await events(t)).filter((e) => e.step_key === 'logos').map((e) => [e.action, e.actor_id]), [['ticked', adminId], ['ticked', null]]);
  });

  test('the recovery step points to the Organisation page; the mailbox and backups steps to INSTALL.md sections; the organisation text uses a straight apostrophe', async () => {
    const body = await get();
    assert.equal(step(body, 'recovery').text, 'Nominate the recovery custodian and test the recovery procedure');
    assert.equal(step(body, 'recovery').explanation, 'Record the custodian on the Organisation page, then test recovery on the server with recover-admin --dry-run.');
    assert.equal(step(body, 'recovery').link, '#/organisation');
    assert.equal(step(body, 'mailbox').link, 'INSTALL.md, the section on Microsoft 365 email');
    assert.equal(step(body, 'backups').link, 'INSTALL.md, the section on Backups');
    assert.ok(!body.steps.some((s: any) => /[‘’]/.test(s.text + s.explanation)), 'no curly apostrophes');
    assert.equal(step(body, 'organisation').explanation, "Kainow needs the organisation's name and email domains before anyone can be invited.");
  });

  test('the recovery step is refused until both custodian fields are recorded, then allowed', async () => {
    assert.equal(step(await get(), 'recovery').canTick, false);
    const refused = await admin.request('POST', '/go-live/steps/recovery/tick', {});
    assert.deepEqual([refused.status, refused.body.message], [409, 'Record the recovery custodian on the Organisation page first.']);
    await t.pool.query(`UPDATE organisation SET recovery_custodian_name = 'Casey Custodian'`);
    assert.equal(step(await get(), 'recovery').canTick, false, 'a name alone is not enough');
    assert.equal((await admin.request('POST', '/go-live/steps/recovery/tick', {})).status, 409);
    assert.deepEqual((await events(t)).filter((e) => e.step_key === 'recovery'), [], 'no history for refused ticks');
    await recordCustodian();
    assert.equal(step(await get(), 'recovery').canTick, true);
    const ticked = await admin.request('POST', '/go-live/steps/recovery/tick', { note: 'Dry run passed' });
    assert.deepEqual([ticked.status, step(ticked.body, 'recovery').done], [200, true]);
  });

  test('after closing, no step can be ticked or unticked, Confirm steps included', async () => {
    await reachClose();
    const body = await get();
    assert.ok(body.closedAt);
    assert.deepEqual([step(body, 'recovery').canUntick, step(body, 'recovery').canTick, step(body, 'calendar').canUntick, step(body, 'logos').canUntick], [false, false, false, false]);
  });

  test('Kainow-ticked steps cannot be ticked or unticked by a person', async () => {
    const backups = await admin.request('POST', '/go-live/steps/backups/tick', {});
    assert.deepEqual([backups.status, backups.body.message], [409, 'Kainow ticks this step itself.'], 'the backups step follows the restore drill');
    for (const key of ['organisation', 'department']) {
      const r = await admin.request('POST', `/go-live/steps/${key}/tick`, {});
      assert.deepEqual([r.status, r.body.message], [409, 'Kainow ticks this step itself.']);
      assert.equal((await admin.request('POST', `/go-live/steps/${key}/untick`)).status, 409);
    }
    assert.equal((await admin.request('POST', '/go-live/steps/logos/tick', {})).status, 409);
    assert.equal(step(await get(), 'organisation').done, true, 'still ticked');
  });

  /** Department, users and project: the steps that used to close the checklist on their own. */
  const reachLaunch = async () => {
    await seedUser(t.pool, 'member@example.org');
    await seedProject(t.pool, { status: 'active', members: [{ userId: adminId, role: 'pm' }] });
  };
  /**
   * The backups step the sub-project 10a way: a passed full restore drill is recorded, and Kainow ticks the step itself on the
   * next refresh (a GET of the page). A person cannot tick it.
   */
  const passDrill = async () => {
    await t.pool.query(
      `INSERT INTO restore_drills (id, backup_run_id, set_name, started_at, finished_at, outcome, duration_seconds, sampled, checks)
       VALUES ($1, NULL, 'set-test', now(), now(), 'passed', 60, false, '[]')`,
      [uuidv7()],
    );
    assert.equal(step(await get(), 'backups').done, true, 'Kainow ticks the backups step after a passed drill');
  };
  /** The updates step (10b): the updater ran in the last 24 hours on a release; Kainow ticks it on the next refresh. */
  const updaterRan = () =>
    t.pool.query(`INSERT INTO updater_ticks (id, at, did, running_tag, key_fingerprint) VALUES ($1, now(), 'nothing', 'v1.0.0', NULL)`, [uuidv7()]);
  /** Step 2: Microsoft sign-in is saved and everyday emailed codes are Off; Kainow ticks it on the next refresh. */
  const signInSetUp = () =>
    t.pool.query(
      `UPDATE sign_in_settings SET microsoft_tenant_id = 't', microsoft_client_id = 'c', microsoft_secret_ciphertext = decode('00', 'hex'),
              microsoft_secret_nonce = decode('00', 'hex'), microsoft_secret_tag = decode('00', 'hex'), microsoft_secret_key_id = 'k',
              email_codes_everyday = false`,
    );
  /** The safeguards (steps 4 to 9, and 14): second Administrator, recovery, mailbox, test email, calendar, backups (by a drill) and the updater. */
  const completeSafeguards = async () => {
    await seedUser(t.pool, 'second@example.org', 'enterprise_administrator');
    await recordCustodian();
    await queueTestEmail('sent');
    for (const key of ['recovery', 'mailbox', 'test_email', 'calendar']) {
      assert.equal((await admin.request('POST', `/go-live/steps/${key}/tick`, {})).status, 200, key);
    }
    await passDrill();
    await updaterRan();
    await signInSetUp();
    await keyOn('api', 'key-1');
    await keyOn('worker', 'key-1');
  };
  /** What a service records when it starts: the id of the protected key it holds, or null (second review, G05). */
  const keyOn = async (service: 'api' | 'worker', keyId: string | null) => {
    await t.pool.query(
      `INSERT INTO service_key_status (service, key_id, reported_at) VALUES ($1, $2, now())
       ON CONFLICT (service) DO UPDATE SET key_id = EXCLUDED.key_id`,
      [service, keyId],
    );
  };
  const reachClose = async () => {
    await completeSafeguards();
    await reachLaunch();
  };

  // Second review, G05 option A: every step done is not enough while api or worker lacks the protected key, or they differ.
  test('the checklist stays open until api and worker hold the same protected key, and says why', async () => {
    await completeSafeguards();
    await keyOn('worker', null);
    await reachLaunch();
    let body = await get();
    assert.equal(body.closedAt, null, 'worker without the key');
    assert.deepEqual(body.waitingFor.map((w: any) => w.key), ['protected_key']);
    assert.ok(body.steps.every((s: any) => s.done || s.mode === 'auto_or_skip'), 'every required step is done');
    await keyOn('worker', 'key-2');
    assert.equal((await get()).closedAt, null, 'api and worker hold different keys');
    await keyOn('worker', 'key-1');
    body = await get();
    assert.ok(body.closedAt, 'closes once both hold the same key');
    assert.deepEqual(body.waitingFor, []);
  });

  // Review G01: a launched project does not close the checklist while a safeguard is still open.
  test('department, users and project alone do not close the checklist while safeguards are open', async () => {
    await reachLaunch();
    const body = await get();
    assert.equal(body.closedAt, null);
    assert.deepEqual(['department', 'users', 'project'].map((k) => step(body, k).done), [true, true, true]);
    assert.equal((await admin.request('GET', '/go-live/summary')).body.open, true);
    assert.deepEqual((await events(t)).filter((e) => e.action === 'closed'), []);
  });

  test('every safeguard is needed: with any one of steps 4 to 9 open, the checklist stays open', async () => {
    await reachClose();
    for (const key of ['recovery', 'mailbox', 'test_email', 'calendar']) {
      // Reopen one step behind the service's back, as if it had never been done, and check the close waits for it.
      await t.pool.query(`UPDATE golive_checklist SET closed_at = NULL`);
      await t.pool.query(`UPDATE golive_steps SET ticked_at = NULL, ticked_by = NULL WHERE key = $1`, [key]);
      assert.equal((await get()).closedAt, null, key);
      await t.pool.query(`UPDATE golive_steps SET ticked_at = now(), ticked_by = $2 WHERE key = $1`, [key, adminId]);
    }
    // The backups step follows the drill: without a passed drill Kainow withdraws its tick and the checklist stays open.
    await t.pool.query(`UPDATE golive_checklist SET closed_at = NULL`);
    await t.pool.query(`DELETE FROM restore_drills`);
    const noDrill = await get();
    assert.equal(noDrill.closedAt, null, 'backups');
    assert.equal(step(noDrill, 'backups').done, false, 'backups');
    await passDrill();
    await t.pool.query(`UPDATE users SET status = 'disabled' WHERE email = 'second@example.org'`);
    await t.pool.query(`UPDATE golive_checklist SET closed_at = NULL`);
    await t.pool.query(`UPDATE golive_steps SET ticked_at = NULL WHERE key = 'second_admin'`);
    assert.equal((await get()).closedAt, null, 'second_admin');
  });

  // G01 (review of PR #19): a stale automatic tick must not close the checklist. Real sequence, no hand-edited ticks.
  test('a second Administrator disabled after the automatic tick keeps the checklist open until another is active', async () => {
    const second = await seedUser(t.pool, 'second@example.org', 'enterprise_administrator');
    assert.equal(step(await get(), 'second_admin').done, true, 'ticked by Kainow while two Administrators are active');
    await t.pool.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [second]);
    await recordCustodian();
    await queueTestEmail('sent');
    for (const key of ['recovery', 'mailbox', 'test_email', 'calendar']) {
      assert.equal((await admin.request('POST', `/go-live/steps/${key}/tick`, {})).status, 200, key);
    }
    await passDrill();
    await updaterRan();
    await signInSetUp();
    await keyOn('api', 'key-1');
    await keyOn('worker', 'key-1');
    await reachLaunch();
    let body = await get();
    assert.equal(body.closedAt, null, 'only one active Administrator: stays open');
    assert.equal(step(body, 'second_admin').done, false, 'the stale tick is withdrawn');
    assert.deepEqual((await events(t)).filter((e) => e.step_key === 'second_admin').map((e) => [e.action, e.actor_id]), [['ticked', null], ['unticked', null]]);
    await t.pool.query(`UPDATE users SET status = 'active' WHERE id = $1`, [second]);
    body = await get();
    assert.ok(body.closedAt, 'a second active Administrator again lets it close');
    assert.equal(step(body, 'second_admin').done, true);
  });

  test('an Administrator ticking the last step does not close the checklist on a stale second-Administrator tick', async () => {
    const second = await seedUser(t.pool, 'second@example.org', 'enterprise_administrator');
    await get();
    await reachLaunch();
    await recordCustodian();
    await queueTestEmail('sent');
    for (const key of ['recovery', 'mailbox', 'test_email']) await admin.request('POST', `/go-live/steps/${key}/tick`, {});
    await passDrill();
    await updaterRan();
    await t.pool.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [second]);
    const last = await admin.request('POST', '/go-live/steps/calendar/tick', {});
    assert.equal(last.status, 200);
    assert.equal(last.body.closedAt, null);
    assert.equal(step(last.body, 'second_admin').done, false);
  });

  // G01 race (second review): an Administrator disabled while the closing transaction runs must not leave a closed
  // checklist with one active Administrator. The disable is held open in another transaction while the last step is ticked.
  test('an Administrator disabled during the closing transaction keeps the checklist open', async () => {
    const second = await seedUser(t.pool, 'second@example.org', 'enterprise_administrator');
    await get();
    await reachLaunch();
    await recordCustodian();
    await queueTestEmail('sent');
    for (const key of ['recovery', 'mailbox', 'test_email']) await admin.request('POST', `/go-live/steps/${key}/tick`, {});
    await passDrill();
    await updaterRan();
    const other = await t.pool.connect();
    try {
      await other.query('BEGIN');
      await other.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [second]);
      const closing = admin.request('POST', '/go-live/steps/calendar/tick', {});
      await new Promise((r) => setTimeout(r, 300));
      await other.query('COMMIT');
      const last = await closing;
      assert.equal(last.status, 200);
      assert.equal(last.body.closedAt, null, 'the close saw the committed disable');
      assert.equal(step(last.body, 'second_admin').done, false);
    } finally {
      other.release();
    }
  });

  test('without Microsoft sign-in the checklist still closes, and lists sign-in as not done (optional for v0.1)', async () => {
    await completeSafeguards();
    await t.pool.query(`UPDATE sign_in_settings SET microsoft_tenant_id = NULL, microsoft_client_id = NULL, email_codes_everyday = true`);
    await reachLaunch();
    const body = await get();
    assert.ok(body.closedAt, 'closes with everyday emailed codes still On');
    assert.deepEqual(body.notDoneAtClose, ['signin', 'logos', 'storage']);
  });

  test('the checklist closes once every step but the optional ones (logos, storage) is done, and lists what is open', async () => {
    await reachLaunch();
    assert.equal((await get()).closedAt, null);
    await completeSafeguards();
    const body = await get();
    assert.ok(body.closedAt);
    assert.deepEqual(body.notDoneAtClose, ['logos', 'storage']);
    assert.equal((await admin.request('GET', '/go-live/summary')).body.open, false);
    const closes = (await events(t)).filter((e) => e.action === 'closed');
    assert.deepEqual(closes, [{ step_key: null, action: 'closed', actor_id: null, note: null }]);
    const again = await get();
    assert.equal(again.closedAt, body.closedAt, 'closed once');
    assert.equal((await events(t)).filter((e) => e.action === 'closed').length, 1);
  });

  test('a person ticking the last safeguard closes the checklist at once', async () => {
    await reachLaunch();
    await seedUser(t.pool, 'second@example.org', 'enterprise_administrator');
    await recordCustodian();
    await queueTestEmail('sent');
    for (const key of ['recovery', 'mailbox', 'test_email']) await admin.request('POST', `/go-live/steps/${key}/tick`, {});
    await passDrill();
    await updaterRan();
    await signInSetUp();
    await keyOn('api', 'key-1');
    await keyOn('worker', 'key-1');
    assert.equal((await get()).closedAt, null, 'the backups step alone does not close it');
    const last = await admin.request('POST', '/go-live/steps/calendar/tick', { note: 'Calendar checked' });
    assert.equal(last.status, 200);
    assert.ok(last.body.closedAt);
  });

  // D153 (11b): go live in place. Reminders count from the moment the checklist closes.
  const noticesFrom = async () => (await t.pool.query(`SELECT notices_from FROM notification_settings WHERE id = 1`)).rows[0].notices_from as Date | null;
  const closedAt = async () => (await t.pool.query(`SELECT closed_at FROM golive_checklist WHERE id = 1`)).rows[0].closed_at as Date | null;
  /** Everything done, then the close undone, so the next refresh closes at a time the test chooses. */
  const readyToCloseAt = async (earlierNoticeStart: Date | null) => {
    await reachClose();
    await t.pool.query(`UPDATE golive_checklist SET closed_at = NULL`);
    await t.pool.query(`UPDATE notification_settings SET notices_from = $1 WHERE id = 1`, [earlierNoticeStart]);
  };

  test('closing the checklist on a used installation starts notices at the close time', async () => {
    await readyToCloseAt(null);
    const projects = (await t.pool.query(`SELECT count(*)::int AS n FROM projects`)).rows[0].n;
    const users = (await t.pool.query(`SELECT count(*)::int AS n FROM users`)).rows[0].n;
    const closeAt = new Date(Date.now() + 60_000);
    await refreshChecklist(t.appPool, closeAt);
    assert.equal((await closedAt())?.getTime(), closeAt.getTime());
    assert.equal((await noticesFrom())?.getTime(), closeAt.getTime());
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM projects`)).rows[0].n, projects, 'projects stay');
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM users`)).rows[0].n, users, 'users stay');
  });

  test('a later refresh does not move the notice start', async () => {
    await readyToCloseAt(null);
    const closeAt = new Date(Date.now() + 60_000);
    await refreshChecklist(t.appPool, closeAt);
    await refreshChecklist(t.appPool, new Date(closeAt.getTime() + 3_600_000));
    assert.equal((await noticesFrom())?.getTime(), closeAt.getTime());
  });

  test("golive-init's earlier notice start is replaced by the close time", async () => {
    await readyToCloseAt(new Date('2026-01-01T00:00:00Z'));
    const closeAt = new Date(Date.now() + 60_000);
    await refreshChecklist(t.appPool, closeAt);
    assert.equal((await noticesFrom())?.getTime(), closeAt.getTime());
  });

  test('after closing, tick, untick and skip are refused', async () => {
    await reachClose();
    await get();
    for (const path of ['/go-live/steps/recovery/tick', '/go-live/steps/recovery/untick', '/go-live/steps/logos/skip']) {
      const r = await admin.request('POST', path, {});
      assert.deepEqual([r.status, r.body.message], [409, 'The go-live checklist is closed.'], path);
    }
  });

  test('a sweep run also ticks and closes', async () => {
    await reachClose();
    const warnings: string[] = [];
    const sweep = new Sweep({ pool: t.appPool, clock: t.clock.now, appUrl: 'https://kainow.example.org', nudge: { nudge: async () => undefined }, log: { warn: (m: string) => { warnings.push(m); } } });
    await sweep.run();
    assert.deepEqual(warnings, []);
    const closed = (await t.pool.query(`SELECT closed_at FROM golive_checklist`)).rows[0].closed_at;
    assert.ok(closed);
    const ticked = (await t.pool.query(`SELECT key FROM golive_steps WHERE ticked_at IS NOT NULL AND ticked_by IS NULL ORDER BY position`)).rows.map((r) => r.key);
    assert.deepEqual(ticked, ['organisation', 'signin', 'second_admin', 'backups', 'department', 'users', 'project', 'updates']);
  });

  test('refreshing at the same moment from several places ticks each step once', async () => {
    await reachClose();
    await Promise.all([get(), get(), get()]);
    const rows = (await events(t)).filter((e) => e.action === 'ticked');
    assert.equal(rows.length, new Set(rows.map((r) => r.step_key)).size);
  });
});
