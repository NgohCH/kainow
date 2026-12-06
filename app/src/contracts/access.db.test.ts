import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { NotFoundException } from '@nestjs/common';
import { Pool } from 'pg';
import { loadDatabaseConfig } from '../config';
import { uuidv7 } from '../common/uuid7';
import { runMigrations } from '../db/migrate';
import { SKIP_NO_DB, resetPublicSchema, testDatabaseUrl } from '../testing/db';
import { seedUser } from '../testing/projects';
import { loadViewer } from './access';
import { CONTRACT_DEFAULTS, loadContractSettings, requireRegisterOn } from './settings';

const migrationsDir = loadDatabaseConfig({ DATABASE_URL: 'x' }).migrationsDir;

describe('contract access (database)', { skip: SKIP_NO_DB }, () => {
  let pool: Pool;
  let admin: string;
  let member: string;
  let groupId: string;
  let moa: string;
  let soft: string;

  before(() => {
    pool = new Pool({ connectionString: testDatabaseUrl() });
  });
  after(async () => {
    await pool.end();
  });

  async function category(name: string, financial: boolean): Promise<string> {
    const id = uuidv7();
    await pool.query(`INSERT INTO contract_categories (id, name, financial, created_by, created_at) VALUES ($1, $2, $3, $4, now())`, [id, name, financial, admin]);
    return id;
  }

  async function group(name: string): Promise<string> {
    const id = uuidv7();
    await pool.query(`INSERT INTO contract_groups (id, name, created_by, created_at) VALUES ($1, $2, $3, now())`, [id, name, admin]);
    return id;
  }

  async function addMember(g: string, userId: string): Promise<string> {
    const id = uuidv7();
    await pool.query(`INSERT INTO contract_group_members (id, group_id, user_id, added_by, added_at) VALUES ($1, $2, $3, $4, now())`, [id, g, userId, admin]);
    return id;
  }

  async function addRight(g: string, scope: 'category' | 'financial' | 'all', categoryId: string | null, level: 'read' | 'handle'): Promise<string> {
    const id = uuidv7();
    await pool.query(
      `INSERT INTO contract_group_rights (id, group_id, scope, category_id, level, added_by, added_at) VALUES ($1, $2, $3, $4, $5, $6, now())`,
      [id, g, scope, categoryId, level, admin],
    );
    return id;
  }

  beforeEach(async () => {
    await resetPublicSchema(pool);
    await runMigrations(pool, migrationsDir);
    admin = await seedUser(pool, 'admin@example.org', 'enterprise_administrator');
    member = await seedUser(pool, 'legal@example.org');
    moa = await category('MOA & MOU', false);
    soft = await category('Software licences', true);
    groupId = await group('Legal');
  });

  test('a member of a group with a live right holds that level', async () => {
    await addMember(groupId, member);
    await addRight(groupId, 'category', moa, 'handle');
    const v = await loadViewer(pool, member);
    assert.equal(v.userId, member);
    assert.equal(v.active, true);
    assert.equal(v.outside, false);
    assert.equal(v.levels.get(moa), 'handle');
    assert.equal(v.levels.has(soft), false);
    assert.equal(v.anyRight, true);
  });

  test('the strongest right across two groups wins', async () => {
    const leadership = await group('Leadership');
    await addMember(groupId, member);
    await addMember(leadership, member);
    await addRight(groupId, 'all', null, 'read');
    await addRight(leadership, 'category', soft, 'handle');
    const v = await loadViewer(pool, member);
    assert.equal(v.levels.get(moa), 'read');
    assert.equal(v.levels.get(soft), 'handle');
  });

  test('removed member: once the membership ends, the next load holds nothing', async () => {
    const m = await addMember(groupId, member);
    await addRight(groupId, 'category', moa, 'read');
    assert.equal((await loadViewer(pool, member)).levels.get(moa), 'read');
    await pool.query(`UPDATE contract_group_members SET removed_at = now(), removed_by = $2 WHERE id = $1`, [m, admin]);
    const v = await loadViewer(pool, member);
    assert.equal(v.levels.size, 0);
    assert.equal(v.anyRight, false);
  });

  test('disabled: membership stays listed but the account holds nothing', async () => {
    await addMember(groupId, member);
    await addRight(groupId, 'all', null, 'handle');
    await pool.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [member]);
    const v = await loadViewer(pool, member);
    assert.equal(v.active, false);
    assert.equal(v.levels.size, 0);
    assert.equal(v.anyRight, false);
    const listed = await pool.query(`SELECT 1 FROM contract_group_members WHERE user_id = $1 AND removed_at IS NULL`, [member]);
    assert.equal(listed.rowCount, 1);
  });

  test('an invited (not yet active) account holds nothing', async () => {
    await addMember(groupId, member);
    await addRight(groupId, 'all', null, 'read');
    await pool.query(`UPDATE users SET status = 'invited' WHERE id = $1`, [member]);
    assert.equal((await loadViewer(pool, member)).levels.size, 0);
  });

  test('an external partner in a group holds nothing', async () => {
    const partner = await seedUser(pool, 'pat@partnerco.example');
    await pool.query(`UPDATE users SET outside = true WHERE id = $1`, [partner]);
    await addMember(groupId, partner);
    await addRight(groupId, 'all', null, 'handle');
    const v = await loadViewer(pool, partner);
    assert.equal(v.outside, true);
    assert.equal(v.levels.size, 0);
    assert.equal(v.anyRight, false);
  });

  test('a removed right gives nothing', async () => {
    await addMember(groupId, member);
    const r = await addRight(groupId, 'category', moa, 'handle');
    await pool.query(`UPDATE contract_group_rights SET removed_at = now(), removed_by = $2 WHERE id = $1`, [r, admin]);
    const v = await loadViewer(pool, member);
    assert.equal(v.levels.size, 0);
    assert.equal(v.anyRight, false);
  });

  test('financial unmarked: the Financial mark alone moves a category in and out of scope', async () => {
    await addMember(groupId, member);
    await addRight(groupId, 'financial', null, 'read');
    assert.equal((await loadViewer(pool, member)).levels.get(soft), 'read');
    assert.equal((await loadViewer(pool, member)).levels.has(moa), false);
    await pool.query(`UPDATE contract_categories SET financial = false WHERE id = $1`, [soft]);
    assert.equal((await loadViewer(pool, member)).levels.has(soft), false);
    await pool.query(`UPDATE contract_categories SET financial = true WHERE id = $1`, [moa]);
    assert.equal((await loadViewer(pool, member)).levels.get(moa), 'read');
  });

  test('a Financial-scope holder with no Financial categories holds a right but no levels', async () => {
    await pool.query(`UPDATE contract_categories SET financial = false`);
    await addMember(groupId, member);
    await addRight(groupId, 'financial', null, 'read');
    const v = await loadViewer(pool, member);
    assert.equal(v.anyRight, true);
    assert.equal(v.levels.size, 0);
  });

  test('retired categories stay in scope, so existing contracts are still shown', async () => {
    await addMember(groupId, member);
    await addRight(groupId, 'all', null, 'read');
    await pool.query(`UPDATE contract_categories SET status = 'retired' WHERE id = $1`, [moa]);
    assert.equal((await loadViewer(pool, member)).levels.get(moa), 'read');
  });

  test('an Administrator with no group holds nothing; an unknown user is not active', async () => {
    await addRight(groupId, 'all', null, 'handle');
    const a = await loadViewer(pool, admin);
    assert.equal(a.active, true);
    assert.equal(a.levels.size, 0);
    const nobody = await loadViewer(pool, uuidv7());
    assert.equal(nobody.active, false);
    assert.equal(nobody.levels.size, 0);
  });

  test('settings: the defaults are loaded and the register is Off until enabled', async () => {
    assert.deepEqual(await loadContractSettings(pool), CONTRACT_DEFAULTS);
    await assert.rejects(requireRegisterOn(pool), NotFoundException);
    await pool.query(`UPDATE contract_settings SET enabled = true, obligation_days = '{14,3}', expiring_days = 60 WHERE id`);
    const s = await requireRegisterOn(pool);
    assert.deepEqual(s, { ...CONTRACT_DEFAULTS, enabled: true, obligationDays: [14, 3], expiringDays: 60 });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      assert.equal((await loadContractSettings(client, true)).enabled, true);
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  });
});
