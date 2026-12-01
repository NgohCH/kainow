/**
 * The update gate (review K-07, M7): `migrate-cli` applies pending migrations to an existing database only after a fresh,
 * successful pre-update backup and an explicit approval. `runMigrations` itself stays ungated (tests and fresh databases
 * call it directly); migrate-cli goes through `runGatedMigrations`.
 *
 *   - First install (no schema_migrations table, or no migration applied yet): exempt, nothing to lose.
 *   - Nothing pending: no gate; the run is the same as before.
 *   - Otherwise both are needed:
 *       (i)  a backup: a `pre_update` backup run that succeeded (a run is recorded succeeded only after its set was read
 *            back and checked, ops/backup.ts step 7) and finished less than 6 hours ago, taken at the database's current
 *            migration level; or a database still read-only since it was restored from a backup set (nothing can have
 *            changed since, so that set is its backup);
 *       (ii) an approval: KAINOW_APPROVE_UPDATE equal to the target level (the highest pending migration, for example
 *            0052_monitoring), or the 10b updater's own approved install in progress (an `installing` update whose
 *            pre-update backup run is recorded and whose `migrate` step has started: the updater writes that step row
 *            before it runs `docker compose run --rm --no-deps migrate`).
 *
 * Each refusal names what is missing and the exact commands, exits non-zero (so api and worker, which depend on migrate
 * completing successfully, do not start) and is recorded in the audit when the audit table exists.
 */
import { readdirSync } from 'node:fs';
import type { Pool } from 'pg';
import { writeAudit } from '../audit/audit';
import { runMigrations } from './migrate';

/** A pre-update backup counts for this long (M7: less than 6 hours old). */
export const GATE_BACKUP_MAX_AGE_MS = 6 * 3_600_000;

type Db = Pick<Pool, 'query'>;

export type GatePass =
  | { kind: 'first_install'; pending: string[] }
  | { kind: 'nothing_pending' }
  | { kind: 'approved'; pending: string[]; target: string; via: 'approval' | 'updater'; backup: 'pre_update' | 'restored'; backupRunId: string | null };

export type GateMissing = 'pre_update_backup' | 'approval';

export type GateRefusal = { kind: 'refused'; pending: string[]; target: string; current: string; missing: GateMissing[]; approvalGiven: string | null };

export type GateDecision = GatePass | GateRefusal;

/** The migration files, in order (the same filter as runMigrations). */
export function migrationFiles(dir: string): string[] {
  return readdirSync(dir)
    .filter((f) => /^\d{4}_.+\.sql$/.test(f))
    .sort();
}

/** `0052_monitoring.sql` → `0052_monitoring`: what the administrator types in KAINOW_APPROVE_UPDATE. */
export const levelName = (file: string): string => file.replace(/\.sql$/, '');

const exists = async (db: Db, table: string): Promise<boolean> =>
  (await db.query(`SELECT to_regclass($1) IS NOT NULL AS ok`, [`public.${table}`])).rows[0].ok === true;

/** Whether KAINOW_APPROVE_UPDATE names the target exactly (with or without `.sql`, surrounding spaces ignored). */
export function approves(value: string | undefined, target: string): boolean {
  const v = value?.trim();
  return !!v && (v === target || v === `${target}.sql`);
}

/** Decides whether migrate-cli may apply what is pending. Reads only; never changes the database. */
export async function decideGate(db: Db, dir: string, env: NodeJS.ProcessEnv, now: Date): Promise<GateDecision> {
  const files = migrationFiles(dir);
  if (!(await exists(db, 'schema_migrations'))) return { kind: 'first_install', pending: files };
  const applied = new Set((await db.query<{ name: string }>('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
  if (applied.size === 0) return { kind: 'first_install', pending: files };
  const pending = files.filter((f) => !applied.has(f));
  if (pending.length === 0) return { kind: 'nothing_pending' };
  const target = levelName(pending[pending.length - 1]);
  const current = [...applied].sort().pop() as string;

  // (i) The backup.
  let backup: 'pre_update' | 'restored' | null = null;
  let backupRunId: string | null = null;
  if (await exists(db, 'backup_runs')) {
    const r = (
      await db.query(
        `SELECT id FROM backup_runs
          WHERE kind = 'pre_update' AND outcome = 'succeeded' AND finished_at >= $1 AND finished_at <= $2 AND migration_level = $3
          ORDER BY finished_at DESC, id DESC LIMIT 1`,
        [new Date(now.getTime() - GATE_BACKUP_MAX_AGE_MS), now, current],
      )
    ).rows[0] as { id: string } | undefined;
    if (r) {
      backup = 'pre_update';
      backupRunId = r.id;
    }
  }
  if (!backup && (await exists(db, 'operations_state'))) {
    const s = (await db.query(`SELECT protective, reason FROM operations_state WHERE id`)).rows[0] as { protective: boolean; reason: string | null } | undefined;
    if (s?.protective && s.reason === 'restored_from_backup') backup = 'restored';
  }

  // (ii) The approval: the variable, or the updater's own install (its migrate step has started, its backup is recorded).
  let via: 'approval' | 'updater' | null = approves(env.KAINOW_APPROVE_UPDATE, target) ? 'approval' : null;
  if (!via && (await exists(db, 'updates')) && (await exists(db, 'update_steps'))) {
    const u = (
      await db.query(
        `SELECT u.pre_update_backup_run_id AS run FROM updates u
          WHERE u.state = 'installing' AND u.pre_update_backup_run_id IS NOT NULL
            AND EXISTS (SELECT 1 FROM update_steps s WHERE s.update_id = u.id AND s.step = 'migrate' AND s.outcome = 'running')
          LIMIT 1`,
      )
    ).rows[0] as { run: string } | undefined;
    if (u) {
      via = 'updater';
      // The updater's own pre-update run is the backup that counts for its install (it is the one recover restores).
      if (await exists(db, 'backup_runs')) {
        const ok = (
          await db.query(
            `SELECT 1 FROM backup_runs WHERE id = $1 AND kind = 'pre_update' AND outcome = 'succeeded' AND finished_at >= $2`,
            [u.run, new Date(now.getTime() - GATE_BACKUP_MAX_AGE_MS)],
          )
        ).rowCount;
        if (ok) {
          backup = 'pre_update';
          backupRunId = u.run;
        }
      }
    }
  }

  const missing: GateMissing[] = [];
  if (!backup) missing.push('pre_update_backup');
  if (!via) missing.push('approval');
  if (missing.length > 0 || !backup || !via) {
    return { kind: 'refused', pending, target, current, missing, approvalGiven: env.KAINOW_APPROVE_UPDATE?.trim() || null };
  }
  return { kind: 'approved', pending, target, via, backup, backupRunId };
}

const BACKUP_CMD = 'docker compose --profile ops run --rm ops node dist/ops/backup-cli.js --kind pre_update';

/** The refusal, in plain words with the exact commands. Never a password, path or connection string. */
export function refusalText(r: GateRefusal): string[] {
  const lines = [
    `The database was not changed: ${r.pending.length} new migration${r.pending.length === 1 ? '' : 's'} (up to ${r.target}) ${r.pending.length === 1 ? 'waits' : 'wait'} for an update to be approved.`,
    `The database is at ${levelName(r.current)}; this version of Kainow needs ${r.target}.`,
  ];
  if (r.missing.includes('pre_update_backup')) {
    lines.push('Missing: a successful pre-update backup from the last 6 hours, taken at the database as it is now. Take one with:');
    lines.push(`  ${BACKUP_CMD}`);
    lines.push('It must end with "run <id> succeeded".');
  }
  if (r.missing.includes('approval')) {
    lines.push(
      r.approvalGiven
        ? `Missing: the approval. KAINOW_APPROVE_UPDATE is set, but not to this update's level. Set it to exactly ${r.target}.`
        : `Missing: the approval. Add this line to .env: KAINOW_APPROVE_UPDATE=${r.target}`,
    );
  }
  lines.push('Then run: docker compose up -d');
  lines.push('Once Kainow is up, remove the KAINOW_APPROVE_UPDATE line from .env again. See INSTALL.md, "Updating by hand".');
  return lines;
}

/** Best effort: the audit row is written when the audit table exists (it does on every database past its first migration). */
async function bestEffort(db: Db, write: () => Promise<void>): Promise<void> {
  try {
    if (await exists(db, 'audit_events')) await write();
  } catch {
    // The refusal still stops the run; the output says why.
  }
}

/**
 * migrate-cli's run: decide, then apply or refuse. Exit 0 applied (or nothing to do), 1 refused; a failing migration throws.
 */
export async function runGatedMigrations(
  pool: Pool,
  dir: string,
  env: NodeJS.ProcessEnv,
  io: { now(): Date; out(line: string): void; err(line: string): void },
): Promise<number> {
  const now = io.now();
  const decision = await decideGate(pool, dir, env, now);
  if (decision.kind === 'refused') {
    for (const line of refusalText(decision)) io.err(line);
    await bestEffort(pool, () =>
      writeAudit(pool, {
        at: now,
        action: 'ops.update_gate_refused',
        subjectType: 'migration',
        detail: { target: decision.target, current: levelName(decision.current), pending: decision.pending.length, missing: decision.missing },
      }),
    );
    return 1;
  }
  if (decision.kind === 'approved') {
    io.out(
      `Update to ${decision.target} approved (${decision.via === 'updater' ? "the updater's approved install" : 'KAINOW_APPROVE_UPDATE'}; ${
        decision.backup === 'pre_update' ? 'pre-update backup' : 'restored from a backup set'
      }).`,
    );
    await bestEffort(pool, () =>
      writeAudit(pool, {
        at: now,
        action: 'ops.update_gate_passed',
        subjectType: 'migration',
        detail: {
          target: decision.target,
          pending: decision.pending.length,
          via: decision.via,
          backup: decision.backup,
          ...(decision.backupRunId ? { backupRunId: decision.backupRunId } : {}),
        },
      }),
    );
  }
  const result = await runMigrations(pool, dir);
  io.out(`applied: ${result.applied.join(', ') || 'none'}`);
  io.out(`already applied: ${result.skipped.length}`);
  if (decision.kind === 'approved' && decision.via === 'approval') {
    io.out('Remove the KAINOW_APPROVE_UPDATE line from .env now: the next update needs its own approval.');
  }
  return 0;
}
