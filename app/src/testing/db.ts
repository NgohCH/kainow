import { Pool } from 'pg';
import { APP_ROLE, ensureAppRole } from '../db/app-role';

/**
 * Database tests run only against a throwaway database named in KAINOW_TEST_DATABASE_URL.
 * Without it they skip cleanly and test nothing.
 */
export function testDatabaseUrl(): string | undefined {
  return process.env.KAINOW_TEST_DATABASE_URL || undefined;
}

export const SKIP_NO_DB = testDatabaseUrl() ? false : 'KAINOW_TEST_DATABASE_URL is not set';

/** Gives a test a clean public schema. Destroys everything in it, so test databases only. */
export async function resetPublicSchema(pool: Pool): Promise<void> {
  await pool.query('DROP SCHEMA public CASCADE');
  await pool.query('CREATE SCHEMA public');
}

/** The password tests give kainow_app (D170); a test database only. */
export const TEST_APP_PASSWORD = 'kainowAppTestOnly0000000000000';

/** The test database's address, logging in as the application's limited account instead. */
export function asAppRole(url: string): string {
  const u = new URL(url);
  u.username = APP_ROLE;
  u.password = TEST_APP_PASSWORD;
  return u.toString();
}

/**
 * Sets up kainow_app on the test database as the migrate step does, after migrations, and returns a pool that logs in as
 * it: what api and worker use in production. The caller ends it.
 */
export async function appRolePool(pool: Pool): Promise<Pool> {
  await ensureAppRole(pool, TEST_APP_PASSWORD);
  return new Pool({ connectionString: asAppRole(testDatabaseUrl() as string) });
}
