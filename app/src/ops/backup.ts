/**
 * The backup command (spec 5.1-5.6): a consistent pg_dump under an exported snapshot, streamed through the KNBK1
 * encryptor into a new set folder, read back and checked, then recorded in backup_runs.
 *
 * Output and stored text are fixed: a failure is a code plus OPS_FAILURES text, never raw error output, which can carry
 * paths or connection strings. The last output line is `run <id> succeeded` or `run <id> failed <code>`.
 */
import type { ChildProcess } from 'node:child_process';
import { createReadStream, createWriteStream, existsSync, readdirSync, statSync } from 'node:fs';
import { mkdir, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Pool, PoolClient } from 'pg';
import { writeAudit } from '../audit/audit';
import { uuidv7 } from '../common/uuid7';
import { runningVersion } from '../common/version';
import {
  type FailureCode,
  OPS_FAILURES,
  SNAPSHOT_IDLE_TIMEOUT,
  TOOL_TIMEOUT_MS,
  currentMigrationLevel,
  killAfter,
  onSameDisk,
  settle,
  withBackupLock,
} from './common';
import type { OpsConfig } from './config';
import { type BackupKey, decryptStream, encryptStream, loadBackupKey, sha256Stream } from './crypto';
import {
  type BackupKind,
  type BackupSummary,
  type Manifest,
  SET_FILES,
  type SourceCopyResult,
  type SourceFileCopier,
  type SourceListing,
  decryptFile,
} from './manifest';
import { expireBackups } from './expiry';
import { notifyAdmins } from './notify';
import type { PgTools } from './pg-tools';
import { loadOpsSettings } from './settings';
import { COPY_BUDGET_MS, SOURCE_TEXT, SourceReadBackError, notCopiedNotes } from './source-files';
import { type StatFs, defaultStatfs } from './storage-check';

export interface BackupDeps {
  pool: Pool;
  config: OpsConfig;
  tools: PgTools;
  now(): Date;
  out(line: string): void;
  err(line: string): void;
  /** Source-area copier (spec 5.4, ops/source-files.ts). Undefined: the manifest says the source area is not in use. */
  sourceFiles?: SourceFileCopier;
  /** R27: the source copy stops this long after the run started (default 4 hours); tests shorten it. */
  copyBudgetMs?: number;
  /** Test seam: called with each encrypted file's final path once it is in place, before it is read back. */
  afterWrite?(file: string): void | Promise<void>;
  /** Free-space reader for the backup folder's disk (default: the real one). */
  statfs?: StatFs;
  /** Whether the backup folder is on the database disk (default: the two paths share a device). */
  sameDisk?(backupDir: string, dbDataDir: string): boolean;
  /** Space poll interval while pg_dump writes (spec: 30 s, as the drill). */
  pollMs?: number;
  /** pg_dump and the read-back's pg_restore --list are killed after this long (R22: 6 hours). */
  toolTimeoutMs?: number;
  /** Server-side backstop on the snapshot connection (SNAPSHOT_IDLE_TIMEOUT); tests shorten it. */
  snapshotIdleTimeout?: string;
}

export const BACKUP_TEXT = {
  usage: 'Usage: npm run backup -- [--kind daily|manual|pre_update] [--new-key]',
  busy: 'Another backup or drill is running',
} as const;

const KINDS: readonly BackupKind[] = ['daily', 'manual', 'pre_update'];
const OPERATIONS_LINK = '#/admin/operations';
const GB = 1024 ** 3;
const POLL_MS = 30_000;

/** A failure with a known code, raised by the steps below; `detail` replaces the stored text (fixed text plus counts). */
class OpsFailure extends Error {
  constructor(
    readonly code: FailureCode,
    readonly detail?: string,
    readonly notCopied?: number,
  ) {
    super(OPS_FAILURES[code]);
  }
}

/** Where the run is, which decides the code of an unexpected error there. */
type Stage = 'folder' | 'key' | 'snapshot' | 'dump' | 'sources' | 'manifest' | 'verify' | 'summary' | 'record';
const STAGE_DEFAULT: Record<Stage, FailureCode> = {
  folder: 'folder_not_writable',
  key: 'key_invalid',
  snapshot: 'database_unreachable',
  dump: 'dump_failed',
  sources: 'source_files_failed',
  manifest: 'folder_not_writable',
  verify: 'verify_failed',
  summary: 'folder_not_writable',
  record: 'database_unreachable',
};
const WRITING: ReadonlySet<Stage> = new Set(['folder', 'dump', 'sources', 'manifest', 'summary']);

function folderPresent(dir: string): boolean {
  try {
    return statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

function classify(err: unknown, stage: Stage, backupDir: string): FailureCode {
  if (err instanceof OpsFailure) return err.code;
  const code = (err as NodeJS.ErrnoException | null)?.code;
  if (code === 'ENOSPC' || code === 'EDQUOT') return 'no_space';
  // A share that drops mid-run shows up as some write error; name it for what it is.
  if (WRITING.has(stage) && !folderPresent(backupDir)) return 'folder_missing';
  return STAGE_DEFAULT[stage];
}

/** `2026-11-21T0200Z`: sorts by time. */
export function setStamp(d: Date): string {
  const iso = d.toISOString();
  return `${iso.slice(0, 13)}${iso.slice(14, 16)}Z`;
}

function parseArgs(argv: string[]): { kind: BackupKind; newKey: boolean } | null {
  let kind: BackupKind = 'manual';
  let newKey = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--new-key') newKey = true;
    else if (argv[i] === '--kind') {
      const v = argv[++i];
      if (!KINDS.includes(v as BackupKind)) return null;
      kind = v as BackupKind;
    } else return null;
  }
  return { kind, newKey };
}

/** Resolves with the exit code, or null when the process could not be started. Never rejects. */
export function exitOf(child: ChildProcess): Promise<number | null> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (c: number | null) => {
      if (!done) {
        done = true;
        resolve(c);
      }
    };
    child.on('error', () => finish(null));
    child.on('close', (c) => finish(c));
  });
}

/**
 * A sink that feeds a child's stdin but keeps consuming after the child stops reading (pg_restore --list may exit
 * once it has the table of contents), so the whole stream is still hashed. The child's exit code is the judge.
 */
export function feed(stdin: Writable): Writable {
  let open = true;
  stdin.on('error', () => (open = false));
  stdin.on('close', () => (open = false));
  return new Writable({
    write(chunk: Buffer, _e, cb) {
      if (!open) return cb();
      if (stdin.write(chunk)) return cb();
      const done = () => {
        stdin.off('drain', done);
        stdin.off('close', done);
        cb();
      };
      stdin.once('drain', done);
      stdin.once('close', done);
    },
    final(cb) {
      if (open) stdin.end();
      cb();
    },
  });
}

async function countTables(client: PoolClient): Promise<Manifest['tables']> {
  const { rows } = await client.query(
    `SELECT schemaname, tablename FROM pg_tables WHERE schemaname IN ('public', 'pgboss') ORDER BY schemaname, tablename`,
  );
  const quote = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const tables: Manifest['tables'] = [];
  for (const r of rows as Array<{ schemaname: string; tablename: string }>) {
    const n = await client.query(`SELECT count(*) AS n FROM ${quote(r.schemaname)}.${quote(r.tablename)}`);
    tables.push({ schema: r.schemaname, table: r.tablename, rows: Number(n.rows[0].n) });
  }
  return tables;
}

type Written = { sha256: string; bytes: number; plainSha256: string };

/** True when free space is too low to go on writing (I5); null when the backup folder is on its own disk. */
type SpaceGuard = (() => boolean) | null;

async function writeDump(deps: BackupDeps, snapshot: string, key: BackupKey, tmp: string, low: SpaceGuard): Promise<Written> {
  // The backup folder is on the database disk and already below the floor + 2 GB: nothing is written at all.
  if (low?.()) throw new OpsFailure('no_space');
  const child = deps.tools.dump(['--format=custom', `--snapshot=${snapshot}`, '--no-owner']);
  const exited = exitOf(child);
  child.stderr?.resume(); // never printed: it can name hosts and databases
  const plain = sha256Stream();
  const enc = sha256Stream();
  const abort = new AbortController();
  let stop: FailureCode | null = null;
  const halt = (code: FailureCode): void => {
    if (stop) return;
    stop = code;
    abort.abort();
    child.kill('SIGKILL');
  };
  // R22: a pg_dump still running after 6 hours is killed and the run fails dump_failed (a stalled share included:
  // the abort ends the pipeline even when the write stream itself is stuck).
  const cancelTimeout = killAfter(child, deps.toolTimeoutMs ?? TOOL_TIMEOUT_MS, () => halt('dump_failed'));
  // I5: while the dump is written onto the database disk, stop before it eats the space protective mode keeps free.
  const poll = low
    ? setInterval(() => {
        if (low()) halt('no_space');
      }, deps.pollMs ?? POLL_MS)
    : null;
  try {
    try {
      if (!child.stdout) throw new OpsFailure('dump_failed');
      await pipeline(child.stdout, plain, encryptStream(key), enc, createWriteStream(tmp, { flags: 'wx' }), { signal: abort.signal });
    } catch (err) {
      child.kill('SIGKILL');
      await settle(exited);
      if (stop) throw new OpsFailure(stop);
      throw err;
    }
    const code = await settle(exited);
    if (stop) throw new OpsFailure(stop);
    if (code !== 0) throw new OpsFailure('dump_failed');
  } finally {
    cancelTimeout();
    if (poll) clearInterval(poll);
  }
  return { sha256: enc.digest(), plainSha256: plain.digest(), bytes: statSync(tmp).size };
}

async function writeEncrypted(plain: Buffer, key: BackupKey, tmp: string): Promise<{ sha256: string; bytes: number }> {
  const enc = sha256Stream();
  await pipeline(Readable.from([plain]), encryptStream(key), enc, createWriteStream(tmp, { flags: 'wx' }));
  return { sha256: enc.digest(), bytes: statSync(tmp).size };
}

/** Decrypts the dump in full, checks both hashes, and has pg_restore --list read it. Any mismatch is verify_failed. */
async function verifyDump(tools: PgTools, file: string, key: BackupKey, expected: Written, timeoutMs: number): Promise<void> {
  const list = tools.list();
  const exited = exitOf(list);
  list.stdout?.resume();
  list.stderr?.resume();
  const enc = sha256Stream();
  const plain = sha256Stream();
  const abort = new AbortController();
  let timedOut = false;
  // R22: the read-back's pg_restore --list has the same 6-hour limit as pg_dump.
  const cancelTimeout = killAfter(list, timeoutMs, () => {
    timedOut = true;
    abort.abort();
  });
  try {
    try {
      if (!list.stdin) throw new OpsFailure('verify_failed');
      await pipeline(createReadStream(file), enc, decryptStream(key), plain, feed(list.stdin), { signal: abort.signal });
    } catch {
      list.kill('SIGKILL');
      await settle(exited);
      throw new OpsFailure('verify_failed');
    }
    const code = await settle(exited);
    if (timedOut || code !== 0 || enc.digest() !== expected.sha256 || plain.digest() !== expected.plainSha256) {
      throw new OpsFailure('verify_failed');
    }
  } finally {
    cancelTimeout();
  }
}

export async function runBackup(argv: string[], deps: BackupDeps): Promise<number> {
  const args = parseArgs(argv);
  if (!args) {
    deps.err(BACKUP_TEXT.usage);
    return 2;
  }
  try {
    const result = await withBackupLock(deps.pool, () => backupLocked(args.kind, args.newKey, deps));
    if (result === 'busy') {
      // A distinct code: the updater waits and retries on it (10b spec 5.5 step 3).
      deps.err(BACKUP_TEXT.busy);
      return 3;
    }
    return result;
  } catch {
    // Only reaching the database (connect, lock, the first row) can end up here; nothing could be recorded.
    deps.err(OPS_FAILURES.database_unreachable);
    return 1;
  }
}

async function backupLocked(kind: BackupKind, newKey: boolean, deps: BackupDeps): Promise<number> {
  const { pool, config } = deps;
  const runId = uuidv7();
  const startedAt = deps.now();
  const setName = `${setStamp(startedAt)}-${kind}-${runId}`;
  await pool.query(
    `INSERT INTO backup_runs (id, kind, started_at, outcome, set_name, folder_label) VALUES ($1, $2, $3, 'running', $4, $5)`,
    [runId, kind, startedAt, setName, config.folderLabel],
  );

  const setsDir = join(config.backupDir, 'kainow', 'sets');
  const setDir = join(setsDir, setName);
  let setCreated = false;
  let stage: Stage = 'folder';
  try {
    // 3. The folder (present and writable, via a probe file) and the key.
    if (!folderPresent(config.backupDir)) throw new OpsFailure('folder_missing');
    await mkdir(setsDir, { recursive: true });
    const probe = join(config.backupDir, 'kainow', `.probe-${runId}`);
    await writeFile(probe, 'kainow');
    await unlink(probe);

    stage = 'key';
    const loaded = loadBackupKey(config.backupKeyFile);
    if ('error' in loaded) throw new OpsFailure(loaded.error);
    const key = loaded;
    let previous: string | undefined;
    try {
      previous = (
        await pool.query(
          `SELECT key_id FROM backup_runs WHERE outcome = 'succeeded' AND key_id IS NOT NULL ORDER BY finished_at DESC, id DESC LIMIT 1`,
        )
      ).rows[0]?.key_id as string | undefined;
    } catch {
      throw new OpsFailure('database_unreachable');
    }
    const keyChanged = previous !== undefined && previous !== key.id;
    if (keyChanged && !newKey) throw new OpsFailure('key_changed');

    // I5: when the backup folder is on the database disk, the dump must not eat the safe floor (+ 2 GB, as the drill).
    let low: SpaceGuard = null;
    if ((deps.sameDisk ?? onSameDisk)(config.backupDir, config.dbDataDir)) {
      let floor: number;
      try {
        floor = (await loadOpsSettings(pool)).safeFloorGb * GB;
      } catch {
        throw new OpsFailure('database_unreachable');
      }
      const statfs = deps.statfs ?? defaultStatfs;
      low = () => {
        let s: ReturnType<StatFs> = null;
        try {
          s = statfs(config.backupDir);
        } catch {
          s = null;
        }
        // An unreadable poll is not a low reading; the next poll decides.
        return !!s && Number.isFinite(s.free) && s.free < floor + 2 * GB;
      };
    }

    stage = 'folder';
    await mkdir(setDir);
    setCreated = true;

    // 4-5. Count rows and dump under one exported snapshot; the transaction stays open until pg_dump is done.
    stage = 'snapshot';
    const dumpTmp = join(setDir, `${SET_FILES.dump}.tmp`);
    const dumpFile = join(setDir, SET_FILES.dump);
    let tables: Manifest['tables'];
    let migrationLevel: string;
    let liveDatabaseBytes: number;
    let dump: Written;
    let sources: SourceListing = { inUse: false, files: [] };
    const snap = await pool.connect();
    let broken = false;
    // The idle-in-transaction backstop ends the session from the server side; unheard, that error would end the process.
    const onSnapError = () => (broken = true);
    snap.on('error', onSnapError);
    try {
      await snap.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const snapshot = (await snap.query('SELECT pg_export_snapshot() AS id')).rows[0].id as string;
      // Local to this transaction, so the pooled connection goes back without it.
      await snap.query(`SELECT set_config('idle_in_transaction_session_timeout', $1, true)`, [deps.snapshotIdleTimeout ?? SNAPSHOT_IDLE_TIMEOUT]);
      tables = await countTables(snap);
      migrationLevel = await currentMigrationLevel(snap);
      // The live size, which a restore needs free (M6): the encrypted dump is compressed and far smaller.
      liveDatabaseBytes = Number((await snap.query('SELECT pg_database_size(current_database())::text AS n')).rows[0].n);
      // R26: the source files are read in the same snapshot, so the manifest lists exactly what the dump refers to.
      if (deps.sourceFiles) sources = await deps.sourceFiles.list(snap);
      // The connector's secret is sealed with the protected key: without it no source file can be read (design call).
      if (sources.inUse && !deps.sourceFiles?.protectedKeyPresent) throw new OpsFailure('protected_key_missing');
      stage = 'dump';
      dump = await writeDump(deps, snapshot, key, dumpTmp, low);
    } finally {
      await snap.query('ROLLBACK').catch(() => (broken = true));
      snap.off('error', onSnapError);
      snap.release(broken);
    }
    await rename(dumpTmp, dumpFile);
    await deps.afterWrite?.(dumpFile);

    // 5a. Source files (spec 5.4): each SHA-256 not yet in the store under this key is downloaded, checked, encrypted,
    // read back and renamed into files/. R27: files not reached within the copy time are listed not copied.
    stage = 'sources';
    let copy: SourceCopyResult = { files: [], newFiles: 0, newBytes: 0, failed: 0, failedIds: [], flagged: 0, moving: 0, notReached: 0 };
    if (sources.inUse && deps.sourceFiles) {
      try {
        copy = await deps.sourceFiles.copyAll(sources, key, join(config.backupDir, 'kainow', 'files'), {
          runId,
          now: deps.now,
          deadline: new Date(startedAt.getTime() + (deps.copyBudgetMs ?? COPY_BUDGET_MS)),
          beforeWrite: () => {
            if (low?.()) throw new OpsFailure('no_space');
          },
        });
      } catch (err) {
        if (err instanceof SourceReadBackError) throw new OpsFailure('verify_failed');
        throw err;
      }
    }
    const notCopied = copy.files.filter((f) => !f.copied).length;
    // M6: source files that could not be copied no longer fail the run. The database part is whole, so the set is kept,
    // recorded succeeded with files_failed (degraded) and stays restorable and drillable; the manifest lists those files
    // as not copied (reason `failed`), the next run tries them again, and the Administrators are told which ones.
    if (copy.failed > 0) {
      // R29: the stored files that failed are named by id (never a name, path or content), so the operator can act.
      for (const id of copy.failedIds) deps.err(SOURCE_TEXT.failedFile(id));
    }

    // 6. The encrypted manifest.
    stage = 'manifest';
    const manifest: Manifest = {
      formatVersion: 1,
      runId,
      tables,
      sourceFiles: copy.files,
      sourceArea: sources.inUse ? 'included' : 'not_in_use',
      liveDatabaseBytes,
    };
    const manifestPlain = Buffer.from(JSON.stringify(manifest), 'utf8');
    const manifestTmp = join(setDir, `${SET_FILES.manifest}.tmp`);
    const manifestFile = join(setDir, SET_FILES.manifest);
    const man = await writeEncrypted(manifestPlain, key, manifestTmp);
    await rename(manifestTmp, manifestFile);
    await deps.afterWrite?.(manifestFile);

    // 7. Read everything back.
    stage = 'verify';
    await verifyDump(deps.tools, dumpFile, key, dump, deps.toolTimeoutMs ?? TOOL_TIMEOUT_MS);
    const back = await decryptFile(manifestFile, key).catch(() => {
      throw new OpsFailure('verify_failed');
    });
    if (back.sha256 !== man.sha256 || !back.plain.equals(manifestPlain)) throw new OpsFailure('verify_failed');

    // 8. backup.json last: a set without it is incomplete.
    stage = 'summary';
    const finishedAt = deps.now();
    const summary: BackupSummary = {
      formatVersion: 1,
      runId,
      kind,
      startedAt: startedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      keyId: key.id,
      kainowVersion: runningVersion(),
      migrationLevel,
      databaseBytes: dump.bytes,
      liveDatabaseBytes,
      fileCount: manifest.sourceFiles.length,
      ...(copy.failed > 0 ? { filesFailed: copy.failed } : {}),
      sourceArea: manifest.sourceArea,
      files: {
        [SET_FILES.dump]: { sha256: dump.sha256, bytes: dump.bytes, plainSha256: dump.plainSha256 },
        [SET_FILES.manifest]: { sha256: man.sha256, bytes: man.bytes },
      },
    };
    const summaryTmp = join(setDir, `${SET_FILES.summary}.tmp`);
    await writeFile(summaryTmp, `${JSON.stringify(summary, null, 2)}\n`, { flag: 'wx' });
    await rename(summaryTmp, join(setDir, SET_FILES.summary));

    // 9. Record the success.
    stage = 'record';
    await inTransaction(pool, async (c) => {
      await c.query(
        `UPDATE backup_runs SET outcome = 'succeeded', finished_at = $2, key_id = $3, kainow_version = $4,
           migration_level = $5, database_bytes = $6, files_total = $9, files_new = $10, files_new_bytes = $11,
           files_not_copied = $12, source_area = $7, manifest_sha256 = $8, files_failed = $13, live_database_bytes = $14
         WHERE id = $1`,
        [
          runId, finishedAt, key.id, summary.kainowVersion, migrationLevel, dump.bytes, manifest.sourceArea, man.sha256,
          manifest.sourceFiles.length, copy.newFiles, copy.newBytes, notCopied, sources.inUse ? copy.failed : null, liveDatabaseBytes,
        ],
      );
      await writeAudit(c, {
        at: finishedAt,
        action: 'ops.backup_succeeded',
        subjectType: 'backup_run',
        subjectId: runId,
        detail: {
          kind, setName, keyId: key.id, databaseBytes: dump.bytes, sourceArea: manifest.sourceArea,
          filesTotal: manifest.sourceFiles.length, filesNew: copy.newFiles, filesNotCopied: notCopied,
          ...(copy.failed > 0 ? { filesFailed: copy.failed } : {}),
        },
      });
      if (copy.failed > 0) {
        // Degraded: the database part is safe, the files named here are not in this set (one notice per such run).
        await notifyAdmins(c, {
          kind: 'backup_degraded',
          summary: `Backup made, but not complete. ${SOURCE_TEXT.failed(copy.failedIds)} The database part is safe; the next backup tries these files again.`,
          link: OPERATIONS_LINK,
          now: finishedAt,
          urgent: true,
        });
      }
      if (keyChanged) {
        await writeAudit(c, {
          at: finishedAt,
          action: 'ops.backup_key_changed',
          subjectType: 'backup_run',
          subjectId: runId,
          detail: { previousKeyId: previous, keyId: key.id },
        });
      }
    });

    deps.out(`Backup set ${setName} written.`);
    if (copy.failed > 0) deps.err(SOURCE_TEXT.degraded(copy.failedIds));
    if (sources.inUse) deps.out(`Source files: ${manifest.sourceFiles.length} listed, ${copy.newFiles} copied this time.`);
    for (const line of notCopiedNotes(copy)) deps.out(line);
    // Expiry runs here, after a success only: a run of failures can never remove the last good copy. It never turns
    // a good backup into a failed one.
    try {
      const expired = await expireBackups(pool, config, key, deps.now());
      if (expired.sets > 0 || expired.files > 0) deps.out(`Expired ${expired.sets} old sets and ${expired.files} unused files.`);
      if (expired.recordingFailed) deps.err('Expired backups could not all be recorded in the database.');
      if (expired.filesSkipped) deps.out('Unused files were not removed this time: a backup set could not be read.');
    } catch {
      deps.err('Old backups could not be expired this time.');
    }
    deps.out(`run ${runId} succeeded`);
    return 0;
  } catch (err) {
    const code = classify(err, stage, config.backupDir);
    const failure = err instanceof OpsFailure ? err : null;
    await recordFailure(deps, {
      runId, kind, code, setDir: setCreated ? setDir : null, setName, detail: failure?.detail, notCopied: failure?.notCopied,
    });
    return 1;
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

/**
 * The failure path: the set is renamed -incomplete, the row is set failed with the code, and the audit event and one
 * backup_failed notice per Administrator are written in one transaction. If the database is gone by now, the row stays
 * running and the sweep marks it interrupted; the output still says what happened.
 */
async function recordFailure(
  deps: BackupDeps,
  f: { runId: string; kind: BackupKind; code: FailureCode; setDir: string | null; setName: string; detail?: string; notCopied?: number },
): Promise<void> {
  let setName = f.setName;
  if (f.setDir && existsSync(f.setDir)) {
    try {
      // A set with backup.json is complete by definition, so it goes first (a failure while recording the success).
      await rm(join(f.setDir, SET_FILES.summary), { force: true });
      // A partly written file (a dump cut off by no_space or the time limit) is of no use and may hold space the
      // database disk needs: it goes before the rename.
      for (const name of readdirSync(f.setDir)) if (name.endsWith('.tmp')) await rm(join(f.setDir, name), { force: true });
      await rename(f.setDir, `${f.setDir}-incomplete`);
      setName = `${f.setName}-incomplete`;
    } catch {
      // Left under its own name; it has no backup.json, so it is still incomplete.
    }
  }
  const text = f.detail ?? OPS_FAILURES[f.code];
  const at = deps.now();
  try {
    await inTransaction(deps.pool, async (c) => {
      // Only a run still `running` is failed here; if the sweep already marked it interrupted (and notified), stop.
      const done = await c.query(
        `UPDATE backup_runs SET outcome = 'failed', finished_at = $2, failure_code = $3, failure_detail = $4, set_name = $5,
                files_not_copied = $6
         WHERE id = $1 AND outcome = 'running'`,
        [f.runId, at, f.code, text, setName, f.notCopied ?? null],
      );
      if ((done.rowCount ?? 0) === 0) return;
      await writeAudit(c, {
        at,
        action: 'ops.backup_failed',
        subjectType: 'backup_run',
        subjectId: f.runId,
        detail: { kind: f.kind, code: f.code, ...(f.notCopied !== undefined ? { filesNotCopied: f.notCopied } : {}) },
      });
      await notifyAdmins(c, { kind: 'backup_failed', summary: `Backup failed. ${text}`, link: OPERATIONS_LINK, now: at, urgent: true });
    });
  } catch {
    deps.err(OPS_FAILURES.database_unreachable);
    // The combined transaction failed as a whole; still try to leave the row failed rather than running.
    try {
      await deps.pool.query(
        `UPDATE backup_runs SET outcome = 'failed', failure_code = $2, failure_detail = $3, finished_at = $4, set_name = $5
         WHERE id = $1 AND outcome = 'running'`,
        [f.runId, f.code, text, at, setName],
      );
    } catch {
      // The database is gone; the sweep marks the row interrupted.
    }
  }
  deps.err(text);
  deps.out(`run ${f.runId} failed ${f.code}`);
}

