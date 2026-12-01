import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { Pool } from 'pg';
import { sealSignInSecret } from '../auth/sign-in-secret';
import { loadDatabaseConfig } from '../config';
import { runMigrations } from '../db/migrate';
import { testProtectedKey } from '../testing/ai-runners';
import { SKIP_NO_DB, resetPublicSchema, testDatabaseUrl } from '../testing/db';
import { SEALED_TEXT, sealedChecks } from './sealed-checks';

const migrationsDir = loadDatabaseConfig({ DATABASE_URL: 'x' }).migrationsDir;

// Review M2: the restore drill opens a sealed Microsoft or Google sign-in secret too.
describe('sealed checks: the sign-in secret', { skip: SKIP_NO_DB }, () => {
  let pool: Pool;
  before(async () => {
    pool = new Pool({ connectionString: testDatabaseUrl() });
    await resetPublicSchema(pool);
    await runMigrations(pool, migrationsDir);
  });
  after(async () => {
    await pool?.end();
  });

  const signIn = async (key = testProtectedKey()) => (await sealedChecks(pool, key)).find((c) => c.name === 'sealed_signin_secret');

  test('not tested with none saved; opened with the key; failed without it or after tampering', async () => {
    assert.deepEqual(await signIn(), { name: 'sealed_signin_secret', result: 'not_tested', detail: SEALED_TEXT.none });
    const sealed = sealSignInSecret(testProtectedKey(), 'google-client-secret-value', 'google');
    await pool.query(`UPDATE sign_in_settings SET google_secret_ciphertext = $1, google_secret_nonce = $2, google_secret_tag = $3, google_secret_key_id = $4`, [
      sealed.ciphertext, sealed.nonce, sealed.tag, sealed.keyId,
    ]);
    assert.deepEqual(await signIn(), { name: 'sealed_signin_secret', result: 'passed', detail: SEALED_TEXT.opened });
    assert.equal((await sealedChecks(pool, null)).find((c) => c.name === 'sealed_signin_secret')?.detail, SEALED_TEXT.noKey);
    // Sealed as Google's, it does not open as Microsoft's: the binding is checked.
    await pool.query(`UPDATE sign_in_settings SET microsoft_secret_ciphertext = google_secret_ciphertext, microsoft_secret_nonce = google_secret_nonce,
                        microsoft_secret_tag = google_secret_tag, microsoft_secret_key_id = google_secret_key_id`);
    assert.deepEqual(await signIn(), { name: 'sealed_signin_secret', result: 'failed', detail: SEALED_TEXT.unreadable });
    const text = JSON.stringify(await sealedChecks(pool, testProtectedKey()));
    assert.ok(!text.includes('google-client-secret-value'));
  });
});
