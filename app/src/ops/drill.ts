/**
 * The restore drill (spec 8.1, D112): restores a backup set into a temporary database `kainow_drill_<id>` on the same
 * server, checks it, and records the result in the live database's `restore_drills`.
 *
 *   restore-drill [--set <name>|latest] [--keep] [--sample <n>]
 *   restore-drill --drop <kainow_drill_...>
 *
 * Output and stored text are fixed: a failure is a check result or a code plus OPS_FAILURES text, never raw error output.
 * The drill database's connection string is built here and never printed. The last output line of a drill is
 * `run <id> <outcome>`.
 */
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Pool, type PoolClient } from 'pg';
import { writeAudit } from '../audit/audit';
import { uuidv7 } from '../common/uuid7';
import type { ProtectedKey } from '../quarantine/protected-key';
import { exitOf, feed } from './backup';
import { type FailureCode, OPS_FAILURES, TOOL_TIMEOUT_MS, codeMigrationLevel, killAfter, settle, withBackupLock } from './common';
import type { OpsConfig } from './config';
import { type BackupKey, BackupCryptoError, decryptStream, loadBackupKey } from './crypto';
import { type BackupSummary, type Manifest, SET_FILES, readSet } from './manifest';
import { notifyAdmins } from './notify';
import type { PgLogin, PgTools } from './pg-tools';
import { type Check, type CheckName, sealedChecks } from './sealed-checks';
import { loadOpsSettings } from './settings';
import { checkSourceFiles } from './source-files';
import { OperationsState } from './state';
import type { StatFs } from './storage-check';

export type { Check, CheckName } from './sealed-checks';
export { sealedChecks } from './sealed-checks';
export { drillAgainReason, type DrillAgainReason } from './drill-again';

export type SourceFileCheck = (manifest: Manifest, filesDir: string, key: BackupKey, sample?: number) => Promise<Check>;

export interface DrillDeps {
  pool: Pool;
  config: OpsConfig;
  tools: PgTools;
  statfs: StatFs;
  now(): Date;
  out(line: string): void;
  err(line: string): void;
  protectedKey: ProtectedKey | null;
  checkSourceFiles?: SourceFileCheck;
  /** Space poll interval while pg_restore runs (spec: 30 s). */
  pollMs?: number;
  /** pg_restore is killed after this long (R22: 6 hours); the drill then fails drill_database_failed. */
  toolTimeoutMs?: number;
  /** Test seam: called with the drill database just before the row counts are compared. */
  beforeRowCounts?(drill: Pool): Promise<void>;
}

export const DRILL_TEXT = {
  usage: 'Usage: npm run restore-drill -- [--set <name>|latest] [--keep] [--sample <n>] | --drop <kainow_drill_name>',
  busy: 'Another backup or drill is running',
  protective: 'Protective mode is on; run the drill once space is restored',
  noSet: 'There is no successful backup set to drill.',
  setNotFound: 'That backup set was not found, or it is not a successful backup.',
  dropRefused: 'Only a drill database (a name starting kainow_drill_) can be dropped.',
  dropFailed: 'The drill database could not be dropped.',
  checksFailed: 'The restore drill failed; see the Operations page for the checks that failed.',
  overTarget: 'Passed — over the 4-hour target.',
  recordFailed: 'The drill result could not be recorded in the database.',
  unexpected: 'The restore drill stopped unexpectedly.',
  /** M6: shown (and kept in the restore check) when the drill could not make its own role. */
  noDrillRole:
    "The drill restored as the database's own user, because Kainow could not create a separate drill role (the database user needs the CREATEROLE right). A tampered backup set would then run with that user's rights.",
} as const;

const CHECK_ORDER: readonly CheckName[] = [
  'set_checksums',
  'decrypt',
  'migration_level',
  'space',
  'restore',
  'row_counts',
  'source_files',
  'sealed_ai_key',
  'sealed_quarantine',
  'sealed_storage_secret',
  'sealed_signin_secret',
  'duration',
];

const DETAIL = {
  checksumsBad: 'A file does not match the checksum in backup.json.',
  decryptBad: 'The backup could not be decrypted.',
  migrationNewer: 'The set was made by a newer version of Kainow than this one.',
  noSpace: OPS_FAILURES.drill_no_space,
  spaceLow: OPS_FAILURES.drill_space_low,
  restoreBad: OPS_FAILURES.drill_database_failed,
  restoreTimeout: 'The restore into the drill database did not finish within 6 hours and was stopped.',
  sourceNotInUse: 'Source area: not in use for this set.',
  underTarget: 'Under the 4-hour target.',
  overTarget: 'Over the 4-hour target.',
} as const;

const GB = 1024 ** 3;
const TARGET_SECONDS = 4 * 3600;
const POLL_MS = 30_000;
const LINK = '#/admin/operations';
const DRILL_DB = /^kainow_drill_[a-z0-9_]{1,50}$/;
const SET_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Args = { kind: 'drill'; set: string; keep: boolean; sample?: number } | { kind: 'drop'; name: string };

function parseArgs(argv: string[]): Args | null {
  let set = 'latest';
  let keep = false;
  let sample: number | undefined;
  let drop: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--keep') keep = true;
    else if (a === '--set') {
      const v = argv[++i];
      if (!v) return null;
      set = v;
    } else if (a === '--sample') {
      const v = argv[++i];
      if (!v || !/^\d+$/.test(v) || Number(v) < 1) return null;
      sample = Number(v);
    } else if (a === '--drop') {
      const v = argv[++i];
      if (!v) return null;
      drop = v;
    } else return null;
  }
  if (drop !== undefined) return argv.length === 2 ? { kind: 'drop', name: drop } : null;
  return { kind: 'drill', set, keep, sample };
}

/** The drill database's connection string: the live one with another database name (and the drill role). Never printed. */
function drillUrl(databaseUrl: string, name: string, as: PgLogin | null): string {
  const u = new URL(databaseUrl);
  u.pathname = `/${name}`;
  if (as) {
    u.username = encodeURIComponent(as.user);
    u.password = encodeURIComponent(as.password);
  }
  return u.toString();
}

/**
 * M6 (review defect 6): the drill restores, counts and opens sealed values as a login role made for this drill alone,
 * named as its database: no superuser, no CREATEDB or CREATEROLE, owner of the drill database only, with no rights in the
 * live database. A tampered set then runs with that role's rights, not the live superuser's. Null when the role cannot be
 * made (the database user lacks CREATEROLE): the drill then runs as before, as DATABASE_URL's user, and says so.
 */
async function makeDrillRole(pool: Pool, name: string): Promise<PgLogin | null> {
  if (!DRILL_DB.test(name)) return null;
  const password = randomBytes(24).toString('hex'); // hex: safe inside the quoted literal, never printed or stored
  try {
    await pool.query(
      `CREATE ROLE ${quoteIdent(name)} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT CONNECTION LIMIT 4 PASSWORD '${password}'`,
    );
  } catch {
    return null;
  }
  return { user: name, password };
}

/** Drops the drill role of that name if there is one (after its database is gone); best effort. */
async function dropDrillRole(pool: Pool, name: string): Promise<void> {
  if (!DRILL_DB.test(name)) return;
  await pool.query(`DROP ROLE IF EXISTS ${quoteIdent(name)}`).catch(() => undefined);
}

export const quoteIdent = (s: string) => `"${s.replace(/"/g, '""')}"`;

async function dropDatabase(pool: Pool, name: string): Promise<void> {
  if (!DRILL_DB.test(name)) throw new Error('refused');
  await pool.query(`DROP DATABASE IF EXISTS ${quoteIdent(name)} WITH (FORCE)`);
  await dropDrillRole(pool, name);
}

async function fileSha256(path: string): Promise<string | null> {
  try {
    const h = createHash('sha256');
    for await (const chunk of createReadStream(path)) h.update(chunk as Buffer);
    return h.digest('hex');
  } catch {
    return null;
  }
}

/** The default source-file check (step 6): ops/source-files.ts. */
export const checkSourceFilesDefault: SourceFileCheck = checkSourceFiles;

export type ChosenSet = { name: string; dir: string; summary: BackupSummary; runId: string | null; folderLabel: string | null };

/** The live database's run row for a set, when there is one. */
export type RunLookup = (runId: string) => Promise<{ id: string; outcome: string; folder_label: string | null } | undefined>;

/**
 * The set to use: `latest` or a name. R7: a set with backup.json and no run row is a complete, succeeded set; -incomplete
 * sets never count. With a lookup (the drill), a set whose run row did not succeed is skipped; without one (restore, whose
 * target database is empty) the folder alone decides.
 */
export async function chooseSet(setsDir: string, wanted: string, lookup: RunLookup | null): Promise<ChosenSet | null> {
  let names: string[];
  if (wanted === 'latest') {
    try {
      names = readdirSync(setsDir, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name)
        .filter((n) => SET_NAME.test(n) && !n.endsWith('-incomplete'))
        .sort()
        .reverse();
    } catch {
      return null;
    }
  } else {
    if (!SET_NAME.test(wanted) || wanted.endsWith('-incomplete')) return null;
    names = [wanted];
  }
  for (const name of names) {
    const dir = join(setsDir, name);
    let summary: BackupSummary;
    try {
      summary = JSON.parse(readFileSync(join(dir, SET_FILES.summary), 'utf8')) as BackupSummary;
    } catch {
      continue;
    }
    if (summary?.formatVersion !== 1 || typeof summary.runId !== 'string' || typeof summary.keyId !== 'string') continue;
    const row = lookup && UUID.test(summary.runId) ? await lookup(summary.runId) : undefined;
    if (row && row.outcome !== 'succeeded') continue;
    return { name, dir, summary, runId: row ? row.id : null, folderLabel: row ? row.folder_label : null };
  }
  return null;
}

/** The live database's run row, for chooseSet. */
const liveRun =
  (pool: Pool): RunLookup =>
  async (runId) =>
    (await pool.query(`SELECT id, outcome, folder_label FROM backup_runs WHERE id = $1`, [runId])).rows[0] as
      | { id: string; outcome: string; folder_label: string | null }
      | undefined;

/**
 * Step 2, shared with restore: every .enc file's SHA-256 against backup.json, then the manifest decrypted, then the set's
 * migration level not newer than the code's. Nothing here is restored.
 */
export async function checkSet(
  chosen: ChosenSet,
  key: BackupKey,
): Promise<{ ok: true; manifest: Manifest } | { ok: false; check: 'set_checksums' | 'decrypt' | 'migration_level'; detail: string }> {
  const files = chosen.summary.files ?? ({} as BackupSummary['files']);
  const dumpSha = await fileSha256(join(chosen.dir, SET_FILES.dump));
  const manSha = await fileSha256(join(chosen.dir, SET_FILES.manifest));
  if (!dumpSha || !manSha || dumpSha !== files[SET_FILES.dump]?.sha256 || manSha !== files[SET_FILES.manifest]?.sha256) {
    return { ok: false, check: 'set_checksums', detail: DETAIL.checksumsBad };
  }
  let manifest: Manifest;
  try {
    manifest = (await readSet(chosen.dir, key)).manifest;
  } catch {
    return { ok: false, check: 'decrypt', detail: DETAIL.decryptBad };
  }
  if ((chosen.summary.migrationLevel ?? '') > codeMigrationLevel()) {
    return { ok: false, check: 'migration_level', detail: DETAIL.migrationNewer };
  }
  return { ok: true, manifest };
}

class DrillState {
  readonly checks = new Map<CheckName, Check>();
  code: FailureCode | null = null;
  set(c: Check): void {
    this.checks.set(c.name, c);
  }
  failed(name: CheckName, detail: string, code?: FailureCode): void {
    this.set({ name, result: 'failed', detail });
    if (code && !this.code) this.code = code;
  }
  list(): Check[] {
    return CHECK_ORDER.map((n) => this.checks.get(n) ?? { name: n, result: 'not_tested' });
  }
  anyFailed(): boolean {
    return [...this.checks.values()].some((c) => c.result === 'failed' && c.name !== 'duration');
  }
}

export async function runRestoreDrill(argv: string[], deps: DrillDeps): Promise<number> {
  const args = parseArgs(argv);
  if (!args) {
    deps.err(DRILL_TEXT.usage);
    return 2;
  }
  try {
    if (args.kind === 'drop') return await drop(args.name, deps);
    if (await new OperationsState(deps.pool, 0).isProtective()) {
      deps.err(DRILL_TEXT.protective);
      return 1;
    }
    const result = await withBackupLock(deps.pool, () => drillLocked(args, deps));
    if (result === 'busy') {
      deps.err(DRILL_TEXT.busy);
      return 1;
    }
    return result;
  } catch {
    deps.err(OPS_FAILURES.database_unreachable);
    return 1;
  }
}

async function drop(name: string, deps: DrillDeps): Promise<number> {
  if (!DRILL_DB.test(name)) {
    deps.err(DRILL_TEXT.dropRefused);
    return 1;
  }
  try {
    await dropDatabase(deps.pool, name);
    await deps.pool.query(`UPDATE restore_drills SET kept_database = NULL WHERE kept_database = $1`, [name]);
  } catch {
    deps.err(DRILL_TEXT.dropFailed);
    return 1;
  }
  deps.out(`Drill database ${name} dropped.`);
  return 0;
}

async function drillLocked(args: Extract<Args, { kind: 'drill' }>, deps: DrillDeps): Promise<number> {
  const { pool, config } = deps;
  // 1. Refusals: none of these records anything.
  const loaded = loadBackupKey(config.backupKeyFile);
  if ('error' in loaded) {
    deps.err(OPS_FAILURES[loaded.error]);
    return 1;
  }
  const key = loaded;
  const setsDir = join(config.backupDir, 'kainow', 'sets');
  const chosen = await chooseSet(setsDir, args.set, liveRun(pool));
  if (!chosen) {
    deps.err(args.set === 'latest' ? DRILL_TEXT.noSet : DRILL_TEXT.setNotFound);
    return 1;
  }
  if (chosen.summary.keyId !== key.id) {
    deps.err(`This backup was made with key ${chosen.summary.keyId}; mount that key to drill it`);
    return 1;
  }

  const runId = uuidv7();
  const startedAt = deps.now();
  const sampled = args.sample !== undefined;
  await pool.query(
    `INSERT INTO restore_drills (id, backup_run_id, set_name, started_at, outcome, sampled, key_id, folder_label)
     VALUES ($1, $2, $3, $4, 'running', $5, $6, $7)`,
    [runId, chosen.runId, chosen.name, startedAt, sampled, key.id, chosen.folderLabel ?? config.folderLabel],
  );
  deps.out(`Drilling backup set ${chosen.name}.`);

  const st = new DrillState();
  const dbName = `kainow_drill_${runId.replace(/-/g, '').slice(-12)}`;
  let created = false;
  let durationSeconds: number | null = null;
  let kept: string | null = null;
  try {
    await steps(args, deps, chosen, key, st, dbName, () => (created = true), (s) => (durationSeconds = s));
  } catch {
    // Anything unexpected: the stage that was running fails as the drill database's failure, never with raw text.
    if (!st.anyFailed()) st.failed('restore', DETAIL.restoreBad, 'drill_database_failed');
  } finally {
    if (created) {
      if (args.keep) kept = dbName;
      else {
        try {
          await dropDatabase(pool, dbName);
        } catch {
          kept = dbName; // listed until dropped by hand
          deps.err(DRILL_TEXT.dropFailed);
        }
      }
    }
  }
  return record(deps, { runId, setName: chosen.name, sampled, st, durationSeconds, kept });
}

async function steps(
  args: Extract<Args, { kind: 'drill' }>,
  deps: DrillDeps,
  chosen: ChosenSet,
  key: BackupKey,
  st: DrillState,
  dbName: string,
  markCreated: () => void,
  setDuration: (s: number) => void,
): Promise<void> {
  const { pool, config } = deps;
  // 2. Check the set: checksums, then the manifest, then the migration level.
  const dumpFile = join(chosen.dir, SET_FILES.dump);
  const checked = await checkSet(chosen, key);
  if (!checked.ok) {
    if (checked.check !== 'set_checksums') st.set({ name: 'set_checksums', result: 'passed' });
    st.failed(checked.check, checked.detail);
    return;
  }
  const manifest = checked.manifest;
  st.set({ name: 'set_checksums', result: 'passed' });
  st.set({ name: 'migration_level', result: 'passed' });

  // 2a. Space before restoring: the live database's size x 1.2, plus the safe floor, plus 2 GB.
  const floor = (await loadOpsSettings(pool)).safeFloorGb * GB;
  const size = Number((await pool.query('SELECT pg_database_size(current_database())::text AS n')).rows[0].n);
  const stat = safeStat(deps.statfs, config.dbDataDir);
  if (!stat || stat.free < size * 1.2 + floor + 2 * GB) {
    st.failed('space', DETAIL.noSpace, 'drill_no_space');
    return;
  }
  st.set({ name: 'space', result: 'passed' });

  // 3. The temporary database, owned by the drill's own role when one can be made (M6).
  const role = await makeDrillRole(pool, dbName);
  if (!role) deps.err(DRILL_TEXT.noDrillRole);
  try {
    await pool.query(`CREATE DATABASE ${quoteIdent(dbName)}${role ? ` OWNER ${quoteIdent(role.user)}` : ''}`);
  } catch {
    if (role) await dropDrillRole(pool, dbName);
    st.failed('restore', DETAIL.restoreBad, 'drill_database_failed');
    return;
  }
  markCreated();

  // 4. Restore; the clock starts here.
  const clockStart = deps.now();
  const restored = await restoreDump(deps, dbName, dumpFile, key, floor, { as: role ?? undefined });
  if (restored === 'crypto') {
    st.failed('decrypt', DETAIL.decryptBad);
    return;
  }
  st.set({ name: 'decrypt', result: 'passed' });
  if (restored === 'space_low') {
    st.failed('restore', DETAIL.spaceLow, 'drill_space_low');
    return;
  }
  if (restored === 'timeout') {
    st.failed('restore', DETAIL.restoreTimeout, 'drill_database_failed');
    return;
  }
  if (restored === 'failed') {
    st.failed('restore', DETAIL.restoreBad, 'drill_database_failed');
    return;
  }
  st.set({ name: 'restore', result: 'passed', ...(role ? {} : { detail: DRILL_TEXT.noDrillRole }) });

  const drillPool = new Pool({ connectionString: drillUrl(config.databaseUrl, dbName, role), max: 2 });
  drillPool.on('error', () => undefined);
  try {
    // 5. Row counts.
    await deps.beforeRowCounts?.(drillPool);
    const differ: string[] = [];
    for (const t of manifest.tables) {
      let n: number | null = null;
      try {
        n = Number((await drillPool.query(`SELECT count(*) AS n FROM ${quoteIdent(t.schema)}.${quoteIdent(t.table)}`)).rows[0].n);
      } catch {
        n = null;
      }
      if (n !== t.rows) differ.push(`${t.schema}.${t.table}`);
    }
    if (differ.length > 0) st.failed('row_counts', `Row counts differ: ${differ.join(', ')}.`);
    else st.set({ name: 'row_counts', result: 'passed', detail: `${manifest.tables.length} tables match.` });

    // 6. Source files.
    if (manifest.sourceArea !== 'included') {
      st.set({ name: 'source_files', result: 'not_tested', detail: DETAIL.sourceNotInUse });
    } else {
      const checker = deps.checkSourceFiles ?? checkSourceFilesDefault;
      let c: Check;
      try {
        c = await checker(manifest, join(config.backupDir, 'kainow', 'files'), key, args.sample);
      } catch {
        c = { name: 'source_files', result: 'failed', detail: DETAIL.decryptBad };
      }
      st.set({ ...c, name: 'source_files' });
    }

    // 7. Sealed values.
    for (const c of await sealedChecks(drillPool, deps.protectedKey)) st.set(c);
  } finally {
    await drillPool.end().catch(() => undefined);
  }

  // 8. Time.
  const seconds = Math.max(0, Math.round((deps.now().getTime() - clockStart.getTime()) / 1000));
  setDuration(seconds);
  st.set(
    seconds < TARGET_SECONDS
      ? { name: 'duration', result: 'passed', detail: DETAIL.underTarget }
      : { name: 'duration', result: 'failed', detail: DETAIL.overTarget },
  );
}

export function safeStat(statfs: StatFs, path: string): { total: number; free: number } | null {
  try {
    const s = statfs(path);
    return s && Number.isFinite(s.free) ? s : null;
  } catch {
    return null;
  }
}

/**
 * Streams the decrypted dump into pg_restore, checking free space every pollMs. Any BackupCryptoError is 'crypto': what
 * pg_restore read before it is never treated as a restore. Shared with restore (spec 8.2 step 4).
 */
export async function restoreDump(
  deps: Pick<DrillDeps, 'tools' | 'statfs' | 'pollMs' | 'toolTimeoutMs'> & { config: Pick<OpsConfig, 'dbDataDir'> },
  dbName: string,
  dumpFile: string,
  key: BackupKey,
  floor: number,
  options: { singleTransaction?: boolean; as?: PgLogin } = {},
): Promise<'ok' | 'crypto' | 'space_low' | 'timeout' | 'failed'> {
  // A real restore runs as one transaction, so a failure or a killed run leaves the target empty; the drill does not need to.
  // --no-acl: rights are not restored; the migrate step gives kainow_app its own at the next start (D170).
  const args = ['--no-owner', '--no-acl', '--exit-on-error', ...(options.singleTransaction ? ['--single-transaction'] : []), '-d', dbName];
  const child = options.as ? deps.tools.restore(args, options.as) : deps.tools.restore(args);
  const exited = exitOf(child);
  child.stdout?.resume();
  child.stderr?.resume(); // never printed: it can name hosts and databases
  const abort = new AbortController();
  let stop: 'space_low' | 'timeout' | null = null;
  const halt = (why: 'space_low' | 'timeout'): void => {
    if (stop) return;
    stop = why;
    abort.abort();
    child.kill('SIGKILL');
  };
  const timer = setInterval(() => {
    const s = safeStat(deps.statfs, deps.config.dbDataDir);
    // An unreadable poll is not a low reading; the next poll decides.
    if (s && s.free < floor + 2 * GB) halt('space_low');
  }, deps.pollMs ?? POLL_MS);
  // R22: a pg_restore still running after 6 hours is killed (the abort also ends a pipeline stuck on its input).
  const cancelTimeout = killAfter(child, deps.toolTimeoutMs ?? TOOL_TIMEOUT_MS, () => halt('timeout'));
  try {
    try {
      if (!child.stdin) return 'failed';
      await pipeline(createReadStream(dumpFile), decryptStream(key), feed(child.stdin), { signal: abort.signal });
    } catch (err) {
      child.kill('SIGKILL');
      await settle(exited);
      if (err instanceof BackupCryptoError) return 'crypto';
      return stop ?? 'failed';
    }
    const code = await settle(exited);
    if (stop) return stop;
    return code === 0 ? 'ok' : 'failed';
  } finally {
    clearInterval(timer);
    cancelTimeout();
  }
}

async function inTransaction(pool: Pool, fn: (c: PoolClient) => Promise<void>): Promise<void> {
  const c = await pool.connect();
  let broken = false;
  try {
    await c.query('BEGIN');
    try {
      await fn(c);
      await c.query('COMMIT');
    } catch (err) {
      await c.query('ROLLBACK').catch(() => (broken = true));
      throw err;
    }
  } finally {
    c.release(broken);
  }
}

/** 10. Record the result, its audit event and (on failure) the urgent notice together. */
async function record(
  deps: DrillDeps,
  r: { runId: string; setName: string; sampled: boolean; st: DrillState; durationSeconds: number | null; kept: string | null },
): Promise<number> {
  const checks = r.st.list();
  const failed = r.st.anyFailed() || checks.find((c) => c.name === 'restore')?.result !== 'passed' || checks.find((c) => c.name === 'row_counts')?.result !== 'passed';
  const over = !failed && checks.find((c) => c.name === 'duration')?.result === 'failed';
  const outcome = failed ? 'failed' : over ? 'passed_over_target' : 'passed';
  const code = failed ? r.st.code : null;
  const at = deps.now();
  for (const c of checks) deps.out(`${c.name}: ${c.result}${c.detail ? ` (${c.detail})` : ''}`);
  let recorded = true;
  try {
    await inTransaction(deps.pool, async (c) => {
      // Only a drill still `running` is recorded here (as R10 for backups): if the sweep already marked it interrupted
      // (and told the administrators), the late result does not overwrite it or add a second event.
      const done = await c.query(
        `UPDATE restore_drills SET outcome = $2, finished_at = $3, duration_seconds = $4, checks = $5, failure_code = $6, kept_database = $7
          WHERE id = $1 AND outcome = 'running'`,
        [r.runId, outcome, at, r.durationSeconds, JSON.stringify(checks), code, r.kept],
      );
      if ((done.rowCount ?? 0) === 0) {
        // The kept database must still be listed, so it can be dropped.
        if (r.kept) await c.query(`UPDATE restore_drills SET kept_database = $2 WHERE id = $1`, [r.runId, r.kept]);
        return;
      }
      await writeAudit(c, {
        at,
        action: failed ? 'ops.restore_drill_failed' : 'ops.restore_drill_passed',
        subjectType: 'restore_drill',
        subjectId: r.runId,
        detail: {
          setName: r.setName,
          outcome,
          sampled: r.sampled,
          durationSeconds: r.durationSeconds,
          ...(code ? { code } : {}),
          ...(failed ? { failedChecks: checks.filter((x) => x.result === 'failed').map((x) => x.name) } : {}),
        },
      });
      if (failed) {
        await notifyAdmins(c, {
          kind: 'restore_drill_failed',
          summary: `Restore drill failed. ${code ? OPS_FAILURES[code] : DRILL_TEXT.checksFailed}`,
          link: LINK,
          now: at,
          urgent: true,
        });
      }
    });
  } catch {
    recorded = false;
    deps.err(DRILL_TEXT.recordFailed);
  }
  if (r.kept) deps.out(`Drill database ${r.kept} kept; drop it with restore-drill --drop ${r.kept}.`);
  if (failed) deps.err(code ? OPS_FAILURES[code] : DRILL_TEXT.checksFailed);
  else if (over) deps.out(DRILL_TEXT.overTarget);
  deps.out(`run ${r.runId} ${outcome}`);
  // A result Kainow could not record is not a success for cron: the Operations page shows nothing for it.
  return failed || !recorded ? 1 : 0;
}
