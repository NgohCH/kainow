import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { Pool } from 'pg';
import { loadConfig } from '../config';
import { runMigrations } from '../db/migrate';
import { seedReference } from './reference-seed';

/**
 * npm run make-upgrade-reference -- <out.sql.gz>   (D153, tests/upgrade/README.md)
 *
 * On an EMPTY database named by DATABASE_URL (it refuses one with an organisation or people): applies the migrations, seeds
 * the small reference organisation, then writes `pg_dump --inserts --no-owner --no-acl` of it, gzipped, to <out.sql.gz>.
 *
 * pg_dump is taken from PATH, or KAINOW_PG_DUMP when set: a command and its leading arguments separated by spaces, for
 * example `docker exec kainow-db pg_dump`. When pg_dump reaches the database by another address than this process does
 * (inside a container), KAINOW_PG_DUMP_DATABASE_URL gives that address; it defaults to DATABASE_URL.
 */
async function main(): Promise<number> {
  const out = process.argv[2];
  const databaseUrl = process.env.DATABASE_URL;
  if (!out || !databaseUrl) {
    console.error('Usage: DATABASE_URL=<an empty database> npm run make-upgrade-reference -- <out.sql.gz>');
    return 2;
  }
  const config = loadConfig({ DATABASE_URL: databaseUrl, AUTH_SECRET: 'upgrade-reference-only-'.padEnd(48, 'x'), LOG_SIGN_IN_CODES: 'true', COOKIE_SECURE: 'false' });
  const pool = new Pool({ connectionString: databaseUrl, max: 4 });
  pool.on('error', () => undefined);
  try {
    const migrated = await runMigrations(pool, config.migrationsDir);
    console.log(`migrations applied: ${migrated.applied.length}, already applied: ${migrated.skipped.length}`);
    console.log(JSON.stringify(await seedReference(pool, databaseUrl)));
  } finally {
    await pool.end().catch(() => undefined);
  }

  const [cmd, ...lead] = (process.env.KAINOW_PG_DUMP?.trim() || 'pg_dump').split(/\s+/);
  const dumpUrl = process.env.KAINOW_PG_DUMP_DATABASE_URL?.trim() || databaseUrl;
  // The queue's own schemas are the worker's working state, not the installation's data.
  const args = [...lead, '--inserts', '--no-owner', '--no-acl', '--exclude-schema=pgboss*', `--dbname=${dumpUrl}`];
  const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'inherit'] });
  const exited = new Promise<number>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => resolve(code ?? 1));
  });
  await pipeline(child.stdout, createGzip({ level: 9 }), createWriteStream(out));
  const code = await exited;
  if (code !== 0) {
    console.error(`pg_dump ended with code ${code}; ${out} is not a usable reference.`);
    return 1;
  }
  console.log(`written ${out}`);
  return 0;
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error('Making the upgrade reference failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  },
);
