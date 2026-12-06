import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from '../common/uuid7';
import { OperationsState } from '../ops/state';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedUser } from '../testing/projects';

const GB = 1024 ** 3;
const line = (body: any, key: string) => body.lines.find((l: any) => l.key === key);

describe('setup guide (D173)', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let admin: Client;
  let adminId: string;

  beforeEach(async () => {
    t = await startTestApp();
    // Registered now on the test clock, so the 14 days count from here.
    await t.pool.query(`UPDATE organisation SET registered_at = $1 WHERE id = 1`, [t.clock.now()]);
    adminId = await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    admin = await t.signIn('admin@example.org');
  });
  afterEach(async () => {
    await t?.close();
  });

  const get = async () => (await admin.request('GET', '/setup-guide')).body;
  const audits = async () => (await t.pool.query(`SELECT action, actor_user_id, subject_type, detail FROM audit_events WHERE subject_type = 'setup_guide' ORDER BY occurred_at, id`)).rows;

  test('only an Active Enterprise Administrator', async () => {
    await seedUser(t.pool, 'member@example.org');
    const member = await t.signIn('member@example.org');
    for (const [method, path] of [['GET', '/setup-guide'], ['POST', '/setup-guide/confirmations/https'], ['POST', '/setup-guide/confirmations/https/withdraw']]) {
      assert.equal((await member.request(method, path, method === 'POST' ? {} : undefined)).status, 404, `${method} ${path}`);
    }
    assert.equal((await t.anonymous('GET', '/setup-guide')).status, 401);
  });

  test('a new installation', async () => {
    const r = await admin.request('GET', '/setup-guide');
    assert.equal(r.status, 200);
    assert.equal(r.body.lines.length, 19);
    assert.equal(r.body.total, 16);
    assert.equal(r.body.closedAt, null);
    assert.equal(line(r.body, 'organisation').done, true);
    assert.equal(line(r.body, 'database_account').done, true, 'tests run as kainow_app');
    assert.equal(line(r.body, 'first_backup').done, false);
    assert.equal(line(r.body, 'schedule').done, false);
    assert.equal(r.body.firstBackup.phase, 'quiet');
    assert.equal(r.body.firstBackup.daysLeft, 14);
    assert.equal(line(r.body, 'https').done, false);
    assert.equal(line(r.body, 'ai').done, false);
  });

  test('confirm and withdraw record who, when, the note, and the audit trail', async () => {
    const c = await admin.request('POST', '/setup-guide/confirmations/https', { note: '  Signed off by the network team ' });
    assert.equal(c.status, 200);
    const l = line(c.body, 'https');
    assert.equal(l.done, true);
    assert.deepEqual(l.confirmedBy, { id: adminId, name: l.confirmedBy.name });
    assert.equal(l.confirmedAt, t.clock.now().toISOString());
    assert.equal(l.note, 'Signed off by the network team');
    let a = await audits();
    assert.equal(a.length, 1);
    assert.equal(a[0].action, 'setup_guide.confirmed');
    assert.equal(a[0].actor_user_id, adminId);
    assert.deepEqual(a[0].detail, { key: 'https', note: 'Signed off by the network team' });

    // A minute later, so the two audit rows sort by time (rows at the same instant have no fixed order).
    t.clock.advanceMinutes(1);
    const w = await admin.request('POST', '/setup-guide/confirmations/https/withdraw');
    assert.equal(w.status, 200);
    assert.equal(line(w.body, 'https').done, false);
    a = await audits();
    assert.equal(a.length, 2);
    assert.equal(a[1].action, 'setup_guide.withdrawn');

    const again = await admin.request('POST', '/setup-guide/confirmations/https/withdraw');
    assert.equal(again.status, 409);
    assert.match(JSON.stringify(again.body), /This is not confirmed\./);
  });

  test('confirm twice is refused', async () => {
    assert.equal((await admin.request('POST', '/setup-guide/confirmations/key_copies', {})).status, 200);
    const r = await admin.request('POST', '/setup-guide/confirmations/key_copies', {});
    assert.equal(r.status, 409);
    assert.match(JSON.stringify(r.body), /This is already confirmed\./);
  });

  test('unknown key', async () => {
    assert.equal((await admin.request('POST', '/setup-guide/confirmations/backups', {})).status, 404);
    assert.equal((await admin.request('POST', '/setup-guide/confirmations/backups/withdraw')).status, 404);
  });

  test('a note that looks like a secret is refused', async () => {
    const r = await admin.request('POST', '/setup-guide/confirmations/key_copies', { note: 'Use key AKIAABCDEFGHIJKLMNOP for access' });
    assert.equal(r.status, 400);
    assert.match(JSON.stringify(r.body), /looks like it contains/);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM setup_guide_confirmations`)).rows[0].n, 0);
    assert.equal((await audits()).length, 0);
  });

  test('a note over 200 characters is refused', async () => {
    const r = await admin.request('POST', '/setup-guide/confirmations/https', { note: 'x'.repeat(201) });
    assert.equal(r.status, 400);
    assert.match(JSON.stringify(r.body), /A note can be at most 200 characters\./);
  });

  test('checklist-confirm lines follow the go-live ticks', async () => {
    assert.equal(line(await get(), 'calendar').done, false);
    assert.equal((await admin.request('POST', '/go-live/steps/calendar/tick', {})).status, 200);
    assert.equal(line(await get(), 'calendar').done, true);
  });

  test('after the checklist closes: confirm refused, the guide shows only the close', async () => {
    await t.pool.query(`UPDATE golive_checklist SET closed_at = $1 WHERE id = 1`, [t.clock.now()]);
    const r = await admin.request('POST', '/setup-guide/confirmations/https', {});
    assert.equal(r.status, 409);
    assert.match(JSON.stringify(r.body), /The go-live checklist is closed\./);
    const g = await get();
    assert.equal(g.closedAt, t.clock.now().toISOString());
    assert.deepEqual(g.lines, []);
    assert.equal(g.firstBackup, null);
  });

  test('protective mode: the guide reads, a confirmation is refused', async () => {
    await t.pool.query(`UPDATE operations_state SET protective = true, reason = 'low_space', since = $1`, [t.clock.now()]);
    t.app.get(OperationsState).invalidate();
    assert.equal((await admin.request('GET', '/setup-guide')).status, 200);
    const r = await admin.request('POST', '/setup-guide/confirmations/https', {});
    assert.equal(r.status, 503);
    assert.equal(r.body.code, 'protective_read_only');
  });

  test('a confirmation by a since-disabled Administrator keeps the name', async () => {
    const otherId = await seedUser(t.pool, 'second@example.org', 'enterprise_administrator');
    const other = await t.signIn('second@example.org');
    assert.equal((await other.request('POST', '/setup-guide/confirmations/key_copies', {})).status, 200);
    await t.pool.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [otherId]);
    const l = line(await get(), 'key_copies');
    assert.equal(l.done, true);
    assert.equal(l.confirmedBy.id, otherId);
    assert.ok(l.confirmedBy.name.length > 0);
  });

  test('the ai line needs an approved model and saved limits', async () => {
    await t.pool.query(
      `INSERT INTO ai_models (id, provider, model_id, display_name, input_usd_per_million_micro, cached_input_usd_per_million_micro,
         cache_write_usd_per_million_micro, output_usd_per_million_micro, data_terms, purposes, restricted_ok, state, updated_at)
       VALUES ($1, 'anthropic', 'm-1', 'M', 3000000, 300000, 3750000, 15000000, 'terms', ARRAY['extraction'], false, 'approved', now())`,
      [uuidv7()],
    );
    assert.equal(line(await get(), 'ai').done, false);
    await t.pool.query(
      `INSERT INTO ai_spend_settings (id, myr_per_usd_micro, monthly_limit_micro_myr, daily_mode, daily_limit_micro_myr, updated_at)
       VALUES (1, 4100000, 100000000, 'not_applied', NULL, now())`,
    );
    assert.equal(line(await get(), 'ai').done, true);
  });

  test('backups: first backup, then the schedule once every disk has a reading', async () => {
    const now = t.clock.now();
    await t.pool.query(
      `INSERT INTO backup_runs (id, kind, started_at, finished_at, outcome, failure_code, set_name, folder_label, key_id, database_bytes, files_total, files_new, source_area)
       VALUES ($1, 'daily', $2, $3, 'succeeded', NULL, 'set-1', 'backup-disk-1', 'key-aa11', 1000000, 3, 1, 'not_in_use')`,
      [uuidv7(), new Date(now.getTime() - 3_600_000), new Date(now.getTime() - 3_000_000)],
    );
    let g = await get();
    assert.equal(line(g, 'first_backup').done, true);
    assert.equal(g.firstBackup, null);
    assert.equal(line(g, 'schedule').done, false, 'no disk reading yet');
    for (const location of ['database_disk', 'backup_disk']) {
      await t.pool.query(
        `INSERT INTO storage_readings (id, at, location, total_bytes, free_bytes, used_bytes, unavailable) VALUES ($1, $2, $3, $4, $5, $6, false)`,
        [uuidv7(), now, location, 100 * GB, 80 * GB, 20 * GB],
      );
    }
    g = await get();
    assert.equal(line(g, 'schedule').done, true);
  });
});
