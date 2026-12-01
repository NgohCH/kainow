import { Pool } from 'pg';
import { loadDatabaseConfig } from '../config';
import { runGatedMigrations } from './update-gate';

/**
 * The `migrate` service's command (compose.yaml). A first install is migrated at once; on an existing database pending
 * migrations wait for the update gate (db/update-gate.ts): a fresh pre-update backup and an approval. Exit 0 done
 * (or nothing to do), 1 refused or failed, so api and worker do not start.
 */
async function main(): Promise<number> {
  const config = loadDatabaseConfig();
  const pool = new Pool({ connectionString: config.databaseUrl });
  pool.on('error', () => undefined);
  try {
    return await runGatedMigrations(pool, config.migrationsDir, process.env, {
      now: () => new Date(),
      out: (line) => console.log(line),
      err: (line) => console.error(line),
    });
  } finally {
    await pool.end().catch(() => undefined);
  }
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error('Migration failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  },
);
