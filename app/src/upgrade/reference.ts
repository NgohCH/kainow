import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { Client } from 'pg';

/**
 * The upgrade reference database (D154): a plain-SQL `pg_dump --inserts --no-owner --no-acl` of an installation, gzipped,
 * kept at tests/upgrade/reference.sql.gz. Every later version must upgrade it in place (upgrade.db.test.ts).
 */
export const REFERENCE_FILE = join(__dirname, '..', '..', '..', 'tests', 'upgrade', 'reference.sql.gz');

/**
 * The dump as SQL the `pg` client can run. pg_dump writes a few psql meta-commands (`\restrict` and `\unrestrict` since
 * PostgreSQL 16.10); they are psql's own, not SQL, so only those lines are dropped. Any other line starting with a
 * backslash is kept: with `--inserts` it can be a line inside a multi-line text value.
 */
export function referenceSql(gz: Buffer): string {
  return gunzipSync(gz)
    .toString('utf8')
    .split(/\r?\n/)
    .filter((line) => !/^\\(un)?restrict(\s|$)/.test(line))
    .join('\n');
}

/**
 * Runs the dump on its own connection, in one transaction (a multi-statement simple query). Its own connection because
 * the dump empties `search_path` for the session (`SELECT pg_catalog.set_config('search_path', '', false)`); the
 * connection is closed afterwards, so no pooled connection keeps it.
 */
export async function restoreReference(databaseUrl: string, sql: string): Promise<void> {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
}
