/**
 * The worker's own minute loop (review M6, M8), on a plain timer rather than a queue job, so it shows that the process
 * itself is alive even when the job queue is stuck (a stuck queue shows as the oldest queued job instead):
 *
 *   - every minute: the heartbeat row (ops/monitor.ts), then the monitoring alerts, which also cover the API's signs
 *     while the API is down;
 *   - every 5 minutes: the database disk reading (ops/storage-check.ts checkDatabaseDisk), so protective mode is entered
 *     even when the host's cron is missing. It needs the database volume mounted read-only at KAINOW_DB_DATA_DIR
 *     (compose.yaml does this for worker as for ops); without it nothing is recorded and the cron's check stands alone.
 *     Not paused in protective mode: it is what turns the mode on (it never turns it off).
 *
 * Each step fails on its own with a fixed message, never an error object; the loop never stops the worker.
 */
import type { Pool } from 'pg';
import { beat, runMonitorAlerts, workerKey } from '../ops/monitor';
import { checkDatabaseDisk, type StatFs } from '../ops/storage-check';

export const HEARTBEAT_FAILED = 'The worker heartbeat could not be recorded; it will try again in a minute.';
export const MONITOR_ALERTS_FAILED = 'The monitoring check failed; it will run again in a minute.';
export const DISK_CHECK_FAILED = 'The database disk reading could not be recorded; it will try again in 5 minutes.';
export const DISK_NOT_MOUNTED = 'The database disk is not mounted in the worker (KAINOW_DB_DATA_DIR); only the storage-check cron measures it.';

const MIN = 60_000;
const DISK_EVERY_TICKS = 5;

export interface WorkerLoopDeps {
  pool: Pool;
  clock(): Date;
  version: string;
  /** Where the database volume is mounted read-only (KAINOW_DB_DATA_DIR, default /pgdata). */
  dbDataDir: string;
  statfs?: StatFs;
  log(message: string): void;
}

/** One pass of the loop; `tick` counts from 0 (the disk is read on ticks 0, 5, 10, ...). Exported for tests. */
export async function workerTick(deps: WorkerLoopDeps, tick: number, startedAt: Date, id: string, state: { warnedNoDisk: boolean }): Promise<void> {
  const now = deps.clock();
  try {
    await beat(deps.pool, id, deps.version, startedAt, now);
  } catch {
    deps.log(HEARTBEAT_FAILED);
  }
  if (tick % DISK_EVERY_TICKS === 0) {
    try {
      const recorded = await checkDatabaseDisk(deps.pool, deps.dbDataDir, now, deps.statfs);
      if (!recorded && !state.warnedNoDisk) {
        state.warnedNoDisk = true;
        deps.log(DISK_NOT_MOUNTED);
      }
    } catch {
      deps.log(DISK_CHECK_FAILED);
    }
  }
  try {
    await runMonitorAlerts(deps.pool, now);
  } catch {
    deps.log(MONITOR_ALERTS_FAILED);
  }
}

/** Starts the loop (first pass at once). Returns the stop function. The timer does not keep the process alive. */
export function startWorkerLoop(deps: WorkerLoopDeps, intervalMs = MIN): () => void {
  const startedAt = deps.clock();
  const id = workerKey();
  const state = { warnedNoDisk: false };
  let tick = 0;
  let running = false;
  const pass = () => {
    if (running) return;
    running = true;
    workerTick(deps, tick++, startedAt, id, state).finally(() => (running = false));
  };
  pass();
  const timer = setInterval(pass, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
