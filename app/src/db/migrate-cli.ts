import { Pool } from 'pg';
import { loadDatabaseConfig } from '../config';
import { runGatedMigrations } from './update-gate';
import { APP_ROLE, ensureAppRole } from './app-role';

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
    const code = await runGatedMigrations(pool, config.migrationsDir, process.env, {
      now: () => new Date(),
      out: (line) => console.log(line),
      err: (line) => console.error(line),
    });
    if (code !== 0) return code;
    // D170: api and worker connect as their own limited login. Set it up, and bring its rights up to date with any new
    // tables, at every start. compose.yaml always passes the password; outside Docker it is optional.
    const appPassword = process.env.KAINOW_APP_DB_PASSWORD;
    if (!appPassword) {
      console.log(`KAINOW_APP_DB_PASSWORD is not set: the ${APP_ROLE} login was not set up (INSTALL.md, "What you need").`);
      return 0;
    }
    await ensureAppRole(pool, appPassword);
    console.log(`The ${APP_ROLE} login is ready for api and worker.`);
    return 0;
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
