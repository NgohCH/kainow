import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { Pool } from 'pg';
import { loadDatabaseConfig } from '../config';
import { uuidv7 } from '../common/uuid7';
import { runMigrations } from '../db/migrate';
import { SKIP_NO_DB, resetPublicSchema, testDatabaseUrl } from '../testing/db';
import { seedUser } from '../testing/projects';
import { disableAccount } from '../users/disable';

const migrationsDir = loadDatabaseConfig({ DATABASE_URL: 'x' }).migrationsDir;
const NOW = new Date('2026-12-02T01:00:00Z');

describe('contracts when a person leaves (database)', { skip: SKIP_NO_DB }, () => {
  let pool: Pool;
  let admin: string;
  let owner: string;
  let pic: string;
  let obPic: string;
  let handler: string;
  let software: string;
  let legal: string;

  before(() => {
    pool = new Pool({ connectionString: testDatabaseUrl() });
  });
  after(async () => {
    await pool.end();
  });

  async function addCategory(name: string): Promise<string> {
    const id = uuidv7();
    await pool.query(`INSERT INTO contract_categories (id, name, created_by, created_at) VALUES ($1, $2, $3, now())`, [id, name, admin]);
    return id;
  }

  async function addContract(categoryId: string, status = 'active', people: { ownerId?: string; picId?: string } = {}): Promise<{ id: string; no: string }> {
    const id = uuidv7();
    const n = (
      await pool.query<{ number: number }>(
        `INSERT INTO contracts (id, number, title, category_id, counterparty, owner_id, pic_id, term_kind, start_on, status, created_by, created_at, updated_at)
         VALUES ($1, nextval('contract_number_seq'), 'Cloud ERP licence', $2, 'Vendor A', $3, $4, 'open', '2026-01-01', $5, $6, now(), now()) RETURNING number`,
        [id, categoryId, people.ownerId ?? owner, people.picId ?? pic, status, admin],
      )
    ).rows[0].number;
    return { id, no: `C-${String(n).padStart(4, '0')}` };
  }

  async function addObligation(contractId: string, picId: string, status = 'open'): Promise<void> {
    const id = uuidv7();
    await pool.query(
      `INSERT INTO contract_obligations (id, contract_id, type, title, due_on, pic_id, series_id, status, created_by, created_at)
       VALUES ($1, $2, 'deliverable', 'Report', '2026-12-20', $3, $1, $4, $5, now())`,
      [id, contractId, picId, status, admin],
    );
  }

  async function disable(userId: string): Promise<void> {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await disableAccount(c, userId, admin, NOW, 'https://kainow.example.org');
      await c.query('COMMIT');
    } catch (err) {
      await c.query('ROLLBACK');
      throw err;
    } finally {
      c.release();
    }
  }

  const noticesOf = async (kind: string) =>
    (await pool.query<{ user_id: string; summary: string; link: string }>(`SELECT user_id, summary, link FROM notifications WHERE kind = $1 ORDER BY created_at, id`, [kind])).rows;

  beforeEach(async () => {
    await resetPublicSchema(pool);
    await runMigrations(pool, migrationsDir);
    admin = await seedUser(pool, 'admin@example.org', 'enterprise_administrator');
    owner = await seedUser(pool, 'owner@example.org');
    pic = await seedUser(pool, 'pic@example.org');
    obPic = await seedUser(pool, 'obpic@example.org');
    handler = await seedUser(pool, 'handler@example.org');
    software = await addCategory('Software');
    legal = await addCategory('Legal');
    const g = uuidv7();
    await pool.query(`INSERT INTO contract_groups (id, name, created_by, created_at) VALUES ($1, 'Software handlers', $2, now())`, [g, admin]);
    await pool.query(
      `INSERT INTO contract_group_rights (id, group_id, scope, category_id, level, added_by, added_at) VALUES ($1, $2, 'category', $3, 'handle', $4, now())`,
      [uuidv7(), g, software, admin],
    );
    await pool.query(`INSERT INTO contract_group_members (id, group_id, user_id, added_by, added_at) VALUES ($1, $2, $3, $4, now())`, [uuidv7(), g, handler, admin]);
    await pool.query(`UPDATE contract_settings SET enabled = true`);
  });

  test('a disabled PIC: the handlers of the category are told the contract needs a new PIC', async () => {
    const c = await addContract(software);
    await addContract(software, 'closed');
    await disable(pic);
    assert.deepEqual(await noticesOf('contract_reminder'), [{ user_id: handler, summary: `${c.no} needs a new PIC`, link: `#/contracts/${c.id}` }]);
    assert.deepEqual(await noticesOf('contract_needs_person'), []);
    const mails = (await pool.query(`SELECT to_user_id, subject, text_body, relevance FROM email_outbox WHERE kind = 'contract_needs_person'`)).rows;
    assert.equal(mails.length, 1, 'one email per handler');
    assert.equal(mails[0].to_user_id, handler);
    assert.equal(mails[0].subject, `${c.no} needs a new PIC`);
    assert.ok(mails[0].text_body.includes(`https://kainow.example.org/#/contracts/${c.id}`));
    assert.deepEqual(mails[0].relevance, { kind: 'none', scope: 'account' });
  });

  test('a disabled owner: "needs a new owner"; an obligation PIC: "needs a new PIC"', async () => {
    const a = await addContract(software);
    const b = await addContract(software, 'active', { ownerId: pic, picId: pic });
    await addObligation(b.id, obPic);
    await addObligation(a.id, obPic, 'done');
    await disable(owner);
    await disable(obPic);
    assert.deepEqual((await noticesOf('contract_reminder')).map((n) => n.summary), [`${a.no} needs a new owner`, `${b.no} needs a new PIC`]);
  });

  test('no active handler of the category: the Administrators are told instead', async () => {
    const c = await addContract(legal);
    await disable(pic);
    assert.deepEqual(await noticesOf('contract_reminder'), []);
    assert.deepEqual(await noticesOf('contract_needs_person'), [{ user_id: admin, summary: `${c.no} needs a new PIC`, link: `#/contracts/${c.id}` }]);
  });

  test('the disabled handler is not told about their own contract; with no handler left, the Administrators are', async () => {
    const c = await addContract(software, 'active', { picId: handler });
    await disable(handler);
    assert.deepEqual(await noticesOf('contract_reminder'), []);
    assert.deepEqual((await noticesOf('contract_needs_person')).map((n) => n.summary), [`${c.no} needs a new PIC`]);
  });

  test('register Off: nobody is told', async () => {
    await pool.query(`UPDATE contract_settings SET enabled = false`);
    await addContract(software);
    await addContract(legal);
    await disable(pic);
    assert.deepEqual(await noticesOf('contract_reminder'), []);
    assert.deepEqual(await noticesOf('contract_needs_person'), []);
  });
});
