import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { ForbiddenException } from '@nestjs/common';
import { Pool } from 'pg';
import { loadDatabaseConfig } from '../config';
import { uuidv7 } from '../common/uuid7';
import { runMigrations } from '../db/migrate';
import { SKIP_NO_DB, resetPublicSchema, testDatabaseUrl } from '../testing/db';
import { seedUser } from '../testing/projects';
import { assertNotOutside, isOrganisationAddress, outsideForNewAccount } from './outside';

const migrationsDir = loadDatabaseConfig({ DATABASE_URL: 'x' }).migrationsDir;

describe('the outside mark', { skip: SKIP_NO_DB }, () => {
  let pool: Pool;
  let adminId: string;

  before(() => {
    pool = new Pool({ connectionString: testDatabaseUrl() });
  });
  after(async () => {
    await pool.end();
  });
  beforeEach(async () => {
    await resetPublicSchema(pool);
    await runMigrations(pool, migrationsDir);
    adminId = await seedUser(pool, 'admin@example.org', 'enterprise_administrator');
    await pool.query(`INSERT INTO eligible_domains (id, domain, added_by, added_at) VALUES ($1, 'example.org', $2, now())`, [uuidv7(), adminId]);
  });

  async function makeAccountFor(email: string): Promise<string> {
    const id = uuidv7();
    await pool.query(`INSERT INTO users (id, email, display_name, role, status, outside) VALUES ($1, $2, 'X', 'member', 'invited', $3)`, [
      id,
      email,
      await outsideForNewAccount(pool, email),
    ]);
    return id;
  }
  const outsideOf = async (id: string): Promise<boolean> => (await pool.query(`SELECT outside FROM users WHERE id = $1`, [id])).rows[0].outside;

  test('an account made for an invitation to partnerco.example is outside', async () => {
    assert.equal(await isOrganisationAddress(pool, 'jane@partnerco.example'), false);
    assert.equal(await outsideOf(await makeAccountFor('jane@partnerco.example')), true);
  });

  test('an account made for an invitation to example.org is not', async () => {
    assert.equal(await isOrganisationAddress(pool, 'sam@example.org'), true);
    assert.equal(await outsideOf(await makeAccountFor('sam@example.org')), false);
  });

  test('adding partnerco.example as a domain later does not change the existing account', async () => {
    const id = await makeAccountFor('jane@partnerco.example');
    await pool.query(`INSERT INTO eligible_domains (id, domain, added_by, added_at) VALUES ($1, 'partnerco.example', $2, now())`, [uuidv7(), adminId]);
    assert.equal(await isOrganisationAddress(pool, 'jane@partnerco.example'), true);
    assert.equal(await outsideOf(id), true);
  });

  test('a removed domain no longer counts', async () => {
    await pool.query(`UPDATE eligible_domains SET removed_at = now(), removed_by = $1 WHERE domain = 'example.org'`, [adminId]);
    assert.equal(await isOrganisationAddress(pool, 'sam@example.org'), false);
  });

  test('assertNotOutside throws the exact message for an outside user', async () => {
    const outside = await makeAccountFor('jane@partnerco.example');
    await assert.rejects(
      () => assertNotOutside(pool, outside),
      (e: unknown) => e instanceof ForbiddenException && e.message === 'External partners can only be Members.',
    );
    await assertNotOutside(pool, adminId);
  });
});
