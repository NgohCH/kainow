/**
 * Reads an uploaded spreadsheet in a worker thread. A small file can be made to need minutes or gigabytes, and the
 * workbook library has no ceiling of its own, so the worker is stopped when it runs too long or grows too much, and the
 * API thread never blocks on it. Only a few run at once.
 */
import { Worker } from 'node:worker_threads';
import { XLSX_UNREADABLE } from './zip-limits';

/**
 * Technical defaults, not product policy. The growth watch is the memory limit that works; the heap limit is only a
 * backstop, kept far above it on purpose. A worker that reaches its heap limit while allocating fast can abort the whole
 * process: at 256 MB, on Node 24, a 286 KB file did so every time. The watch stops it long before that.
 */
export const XLSX_LIMITS = { timeoutMs: 15_000, maxGrowthBytes: 384 * 1024 * 1024, pollMs: 10, heapMb: 1024, concurrent: 2 };

export const XLSX_TOO_HEAVY = 'This file needs more time or memory to read than allowed. Copy your rows into a new template and try again.';

let running = 0;
const waiting: Array<() => void> = [];

async function takeTurn(): Promise<void> {
  if (running < XLSX_LIMITS.concurrent) running += 1;
  else await new Promise<void>((go) => waiting.push(go));
}

/** Hands the turn straight to the next in line, so a newcomer can't slip in between. */
function passTurn(): void {
  const next = waiting.shift();
  if (next) next();
  else running -= 1;
}

/**
 * Runs the compiled worker `script` on `workerData` and gives the one message it posts, or the plain reason it was
 * stopped or failed. Both must be plain data.
 */
export async function runXlsxWorker<T>(script: string, workerData: unknown): Promise<T | { error: string }> {
  await takeTurn();
  let worker: Worker;
  try {
    worker = new Worker(script, { workerData, resourceLimits: { maxOldGenerationSizeMb: XLSX_LIMITS.heapMb } });
  } catch (err) {
    passTurn();
    throw err;
  }
  return new Promise((resolve) => {
    const baseline = process.memoryUsage.rss();
    let settled = false;
    const finish = (reply: T | { error: string }): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearInterval(watch);
      // The turn passes only once the worker and its memory are gone.
      void worker.terminate().finally(passTurn);
      resolve(reply);
    };
    const timer = setTimeout(() => finish({ error: XLSX_TOO_HEAVY }), XLSX_LIMITS.timeoutMs);
    const watch = setInterval(() => {
      if (process.memoryUsage.rss() - baseline > XLSX_LIMITS.maxGrowthBytes) finish({ error: XLSX_TOO_HEAVY });
    }, XLSX_LIMITS.pollMs);
    worker.once('message', (reply: T) => finish(reply));
    // Not `once`: an error after the first would otherwise be thrown on this thread.
    worker.on('error', (err: Error & { code?: string }) => {
      if (err.code === 'ERR_WORKER_OUT_OF_MEMORY') return finish({ error: XLSX_TOO_HEAVY });
      // A fault of the reader: it answers a damaged file with a message. The error's own message can quote the file.
      // Not Nest's logger: the worker loads this module too, and would load all of Nest for each file.
      if (!settled) console.warn(`The spreadsheet reader failed (${[err.name, err.code].filter(Boolean).join(', ') || 'unknown'})`);
      finish({ error: XLSX_UNREADABLE });
    });
    worker.once('exit', () => finish({ error: XLSX_UNREADABLE }));
  });
}
