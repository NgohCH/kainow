import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { Pool } from 'pg';
import { loadDatabaseConfig } from '../config';
import { uuidv7 } from '../common/uuid7';
import { runMigrations } from './migrate';
import { SKIP_NO_DB, resetPublicSchema, testDatabaseUrl } from '../testing/db';
import { seedUser } from '../testing/projects';

const migrationsDir = loadDatabaseConfig({ DATABASE_URL: 'x' }).migrationsDir;

async function columns(pool: Pool, table: string): Promise<Map<string, { type: string; nullable: boolean; def: string | null }>> {
  const r = await pool.query(
    `SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`,
    [table],
  );
  return new Map(r.rows.map((x) => [x.column_name, { type: x.data_type, nullable: x.is_nullable === 'YES', def: x.column_default }]));
}

async function sqlState(pool: Pool, sql: string, params: unknown[] = []): Promise<string> {
  try {
    await pool.query(sql, params);
    return 'ok';
  } catch (err) {
    return (err as { code?: string }).code ?? 'unknown';
  }
}

describe('migration 0051 (external partners and provider sign-in)', { skip: SKIP_NO_DB }, () => {
  let pool: Pool;

  before(() => {
    pool = new Pool({ connectionString: testDatabaseUrl() });
  });
  after(async () => {
    await pool.end();
  });
  beforeEach(async () => {
    await resetPublicSchema(pool);
    await runMigrations(pool, migrationsDir);
  });

  test('users.outside and sessions.method exist with their defaults', async () => {
    const u = (await columns(pool, 'users')).get('outside');
    assert.ok(u && !u.nullable && u.type === 'boolean' && /false/.test(u.def ?? ''));
    const m = (await columns(pool, 'sessions')).get('method');
    assert.ok(m && !m.nullable && /email_code/.test(m.def ?? ''));
    const userId = await seedUser(pool, 'ada@example.org');
    assert.equal((await pool.query(`SELECT outside FROM users WHERE id = $1`, [userId])).rows[0].outside, false);
    const bad = await sqlState(
      pool,
      `INSERT INTO sessions (id, user_id, token_hash, expires_at, method) VALUES ($1, $2, 'h', now() + interval '1 day', 'password')`,
      [uuidv7(), userId],
    );
    assert.equal(bad, '23514');
  });

  test('every new table has its columns', async () => {
    const expected: Record<string, string[]> = {
      user_identities: ['id', 'user_id', 'provider', 'issuer', 'subject', 'tenant_id', 'email_at_link', 'linked_at', 'last_used_at', 'unlinked_at', 'unlinked_by', 'unlink_reason'],
      oidc_requests: ['id', 'state_hash', 'browser_hash', 'nonce', 'code_verifier', 'provider', 'purpose', 'return_to', 'user_id', 'created_at', 'used_at'],
      sign_in_settings: [
        'id', 'microsoft_tenant_id', 'microsoft_client_id', 'microsoft_accepts_other_orgs',
        'microsoft_secret_ciphertext', 'microsoft_secret_nonce', 'microsoft_secret_tag', 'microsoft_secret_key_id',
        'google_client_id', 'google_secret_ciphertext', 'google_secret_nonce', 'google_secret_tag', 'google_secret_key_id',
        'email_codes_everyday', 'outside_members_allowed', 'updated_by', 'updated_at',
      ],
      sign_ins: ['id', 'user_id', 'method', 'second_check_reported', 'at'],
      link_codes: ['id', 'user_id', 'provider', 'issuer', 'subject', 'tenant_id', 'code_hash', 'second_check_reported', 'return_to', 'attempts', 'expires_at', 'consumed_at', 'created_at'],
    };
    for (const [table, cols] of Object.entries(expected)) {
      const have = await columns(pool, table);
      for (const c of cols) assert.ok(have.has(c), `${table}.${c} is missing`);
    }
  });

  test('sign_in_settings has exactly one row with the defaults, and cannot get a second', async () => {
    const rows = (await pool.query(`SELECT * FROM sign_in_settings`)).rows;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].email_codes_everyday, true);
    assert.equal(rows[0].outside_members_allowed, false);
    assert.equal(rows[0].microsoft_accepts_other_orgs, false);
    assert.notEqual(await sqlState(pool, `INSERT INTO sign_in_settings (id) VALUES (false)`), 'ok');
    assert.equal(await sqlState(pool, `INSERT INTO sign_in_settings (id) VALUES (true)`), '23505');
  });

  test('two live identities with the same provider, issuer and subject are refused', async () => {
    const a = await seedUser(pool, 'ada@example.org');
    const b = await seedUser(pool, 'bob@example.org');
    const ins = (user: string, subject: string, provider = 'microsoft') =>
      sqlState(
        pool,
        `INSERT INTO user_identities (id, user_id, provider, issuer, subject, email_at_link, linked_at) VALUES ($1, $2, $3, 'https://issuer.example', $4, 'x@example.org', now())`,
        [uuidv7(), user, provider, subject],
      );
    assert.equal(await ins(a, 'sub-1'), 'ok');
    assert.equal(await ins(b, 'sub-1'), '23505');
    // One live identity per user per provider.
    assert.equal(await ins(a, 'sub-2'), '23505');
    assert.equal(await ins(a, 'sub-3', 'google'), 'ok');
    // After unlinking, the subject and the slot are free again.
    await pool.query(`UPDATE user_identities SET unlinked_at = now() WHERE user_id = $1 AND provider = 'microsoft'`, [a]);
    assert.equal(await ins(b, 'sub-1'), 'ok');
    assert.equal(await sqlState(pool, `INSERT INTO user_identities (id, user_id, provider, issuer, subject, email_at_link, linked_at) VALUES ($1, $2, 'github', 'i', 's', 'e', now())`, [uuidv7(), a]), '23514');
  });

  test('oidc_requests purpose and state_hash are enforced', async () => {
    const ins = (state: string, purpose: string) =>
      sqlState(
        pool,
        `INSERT INTO oidc_requests (id, state_hash, browser_hash, nonce, code_verifier, provider, purpose, return_to) VALUES ($1, $2, 'b', 'n', 'v', 'google', $3, '/')`,
        [uuidv7(), state, purpose],
      );
    assert.equal(await ins('s1', 'sign_in'), 'ok');
    assert.equal(await ins('s1', 'link'), '23505');
    assert.equal(await ins('s2', 'other'), '23514');
  });

  test('a bad oidc_requests.provider and a bad sign_ins.method are rejected', async () => {
    assert.equal(
      await sqlState(
        pool,
        `INSERT INTO oidc_requests (id, state_hash, browser_hash, nonce, code_verifier, provider, purpose, return_to) VALUES ($1, 's', 'b', 'n', 'v', 'github', 'sign_in', '/')`,
        [uuidv7()],
      ),
      '23514',
    );
    const userId = await seedUser(pool, 'ada@example.org');
    assert.equal(await sqlState(pool, `INSERT INTO sign_ins (id, user_id, method) VALUES ($1, $2, 'password')`, [uuidv7(), userId]), '23514');
  });
});
