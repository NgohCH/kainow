import type { Pool, PoolClient } from 'pg';
import { BOSS_SCHEMA } from '../worker/queues';

/**
 * D170: api and worker connect as this login, never as the PostgreSQL superuser that owns Kainow's tables.
 *
 * - It reads and writes rows. It owns no table in `public`, so it cannot drop, alter or truncate one, or switch off an
 *   append-only trigger.
 * - It is not a superuser, so it cannot set `session_replication_role` to skip triggers either.
 * - On `audit_events` it may only add and read; the trigger refuses changes as well.
 * - It owns the job queue's own schema (`pgboss`), because pg-boss creates and upgrades its tables itself.
 *
 * `migrate`, `ops` and `updater` keep the owning superuser: they change the schema, take and restore backups, make the
 * drill's own role and database, and recover a failed update.
 */
export const APP_ROLE = 'kainow_app';

/** Tables the application may add to and read but never change or remove rows from. */
export const INSERT_ONLY_TABLES: readonly string[] = ['audit_events'];

/** The migration level is the migrate step's alone; the application may read it. */
export const READ_ONLY_TABLES: readonly string[] = ['schema_migrations'];

type Db = Pool | PoolClient;

const ident = (s: string): string => `"${s.replace(/"/g, '""')}"`;
const literal = (s: string): string => `'${s.replace(/'/g, "''")}'`;

/** Letters and digits only, at least 24: the password sits inside a connection address in compose.yaml. */
export function appPasswordProblem(password: string): string | null {
  if (!/^[A-Za-z0-9]+$/.test(password)) return 'KAINOW_APP_DB_PASSWORD must use letters and digits only.';
  if (password.length < 24) return 'KAINOW_APP_DB_PASSWORD must be at least 24 characters.';
  return null;
}

/**
 * Creates the application's login if it is missing, sets its password, and gives it exactly the rights above on every
 * table there is now. Run by the migrate step after migrations (every start), so tables added by a migration are covered,
 * and as the owning superuser. Safe to repeat. Throws on a bad password or when the caller cannot manage roles.
 */
export async function ensureAppRole(pool: Pool, password: string): Promise<void> {
  const problem = appPasswordProblem(password);
  if (problem) throw new Error(problem);
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    // Roles belong to the whole server: serialise with another migrate step making the same role.
    await c.query(`SELECT pg_advisory_xact_lock(hashtext('kainow.app-role'))`);
    const exists = (await c.query(`SELECT 1 FROM pg_roles WHERE rolname = $1`, [APP_ROLE])).rowCount === 1;
    const attributes = 'LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT';
    await c.query(`${exists ? 'ALTER' : 'CREATE'} ROLE ${ident(APP_ROLE)} ${attributes} PASSWORD ${literal(password)}`);
    const db = (await c.query<{ d: string }>(`SELECT current_database() AS d`)).rows[0].d;
    const role = ident(APP_ROLE);
    await c.query(`GRANT CONNECT, TEMPORARY ON DATABASE ${ident(db)} TO ${role}`);
    await c.query(`REVOKE CREATE ON DATABASE ${ident(db)} FROM ${role}`);
    await c.query(`REVOKE CREATE ON SCHEMA public FROM PUBLIC`);
    await c.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
    // Start from nothing on every table, so a right taken away here does not linger from an earlier run.
    await c.query(`REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${role}`);
    await c.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${role}`);
    await c.query(`GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO ${role}`);
    await c.query(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO ${role}`);
    for (const t of INSERT_ONLY_TABLES) await revokeIfTable(c, t, 'UPDATE, DELETE');
    for (const t of READ_ONLY_TABLES) await revokeIfTable(c, t, 'INSERT, UPDATE, DELETE');
    await giveQueueSchema(c);
    await c.query('COMMIT');
  } catch (err) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    c.release();
  }
}

async function revokeIfTable(c: PoolClient, table: string, rights: string): Promise<void> {
  const found = await c.query(`SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = $1`, [table]);
  if (found.rowCount === 1) await c.query(`REVOKE ${rights} ON ${ident(table)} FROM ${ident(APP_ROLE)}`);
}

/**
 * The job queue's schema belongs to the application role. A new installation gets it empty and pg-boss fills it on first
 * start; an existing one (made by the superuser before D170) has the schema and everything in it handed over.
 */
async function giveQueueSchema(c: PoolClient): Promise<void> {
  const role = ident(APP_ROLE);
  const schema = ident(BOSS_SCHEMA);
  await c.query(`CREATE SCHEMA IF NOT EXISTS ${schema} AUTHORIZATION ${role}`);
  await c.query(`ALTER SCHEMA ${schema} OWNER TO ${role}`);
  const relations = await c.query<{ name: string; kind: string }>(
    `SELECT c.relname AS name, c.relkind AS kind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = $1 AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')`,
    [BOSS_SCHEMA],
  );
  const verb: Record<string, string> = { r: 'TABLE', p: 'TABLE', f: 'TABLE', v: 'VIEW', m: 'MATERIALIZED VIEW', S: 'SEQUENCE' };
  for (const r of relations.rows) await c.query(`ALTER ${verb[r.kind]} ${schema}.${ident(r.name)} OWNER TO ${role}`);
  const routines = await c.query<{ sig: string; kind: string }>(
    `SELECT p.oid::regprocedure::text AS sig, p.prokind AS kind FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = $1`,
    [BOSS_SCHEMA],
  );
  for (const r of routines.rows) await c.query(`ALTER ${r.kind === 'p' ? 'PROCEDURE' : 'FUNCTION'} ${r.sig} OWNER TO ${role}`);
  // Standalone types only (enums and the like): a table's row type and array types follow their owner.
  const types = await c.query<{ name: string }>(
    `SELECT t.typname AS name FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
      WHERE n.nspname = $1 AND t.typrelid = 0 AND t.typelem = 0`,
    [BOSS_SCHEMA],
  );
  for (const t of types.rows) await c.query(`ALTER TYPE ${schema}.${ident(t.name)} OWNER TO ${role}`);
}

/**
 * True when the connection's own login is limited as D170 requires: not a superuser, and owner of no table in `public`.
 * The go-live checklist will not close until the application's connection passes.
 */
export const LIMITED_ACCOUNT_SQL = `(
  NOT (SELECT rolsuper FROM pg_roles WHERE rolname = current_user)
  AND NOT EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tableowner = current_user)
)`;

export async function connectionIsLimited(db: Db): Promise<boolean> {
  return (await db.query<{ ok: boolean }>(`SELECT ${LIMITED_ACCOUNT_SQL} AS ok`)).rows[0].ok;
}
