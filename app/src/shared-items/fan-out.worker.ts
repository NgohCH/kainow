import type { Job, PgBoss } from 'pg-boss';
import type { ProtectiveCheck } from '../ops/protective';
import { QUEUES } from '../worker/queues';
import { type FanOutDeps, type FanOutJobData, retryRefusedByDate, runFanOuts, sendFanOutOutbox } from './fan-out';

export const FAN_OUT_RETRY_FAILED = 'Retrying shared-item changes refused for a missing role failed; they are retried on the next tick.';
export const FAN_OUT_OUTBOX_FAILED = 'Sending shared-item changes to the queue failed; they are sent on the next tick.';
export const FAN_OUT_JOB_FAILED = 'Applying a shared item to its sub-projects failed; the job is tried again.';
const EVERY_MINUTE = '* * * * *';

/**
 * The worker's side of shared items (D144): a one-minute tick retries what was refused for a role that has since become
 * Active by date, then sends the unsent fan-out rows as jobs (the outbox), and each job applies one item's pending
 * rows, one sub-project per transaction. Paused in protective read-only mode (ops spec 7.3) like the storage work: the
 * rows wait, pending, for Resume.
 */
export async function registerFanOutWorker(boss: PgBoss, deps: FanOutDeps, operations?: ProtectiveCheck): Promise<void> {
  const log = deps.log ?? ((m: string) => console.error(m));
  const protective = async (): Promise<boolean> => (operations ? operations.isProtective() : false);
  await boss.schedule(QUEUES.sharedItemsOutbox, EVERY_MINUTE, null, { key: 'tick', singletonKey: 'tick' });
  await boss.work(QUEUES.sharedItemsOutbox, { localConcurrency: 1 }, async () => {
    if (await protective()) return;
    // A role that became Active by date: what its sub-project refused for want of it goes out in this same tick.
    try {
      await retryRefusedByDate(deps.pool, deps.clock());
    } catch {
      log(FAN_OUT_RETRY_FAILED);
    }
    try {
      await sendFanOutOutbox(deps.pool, boss);
    } catch {
      log(FAN_OUT_OUTBOX_FAILED);
    }
  });
  await boss.work(QUEUES.sharedItems, { localConcurrency: 1 }, async (jobs: Job<FanOutJobData>[]) => {
    for (const job of jobs) {
      // Left pending and unsent again, so the outbox tick sends it once Resume is pressed.
      if (await protective()) {
        await deps.pool.query(`UPDATE shared_item_fanouts SET sent_at = NULL WHERE shared_item_id = $1 AND state = 'pending'`, [job.data.sharedItemId]);
        continue;
      }
      try {
        await runFanOuts(deps, job.data.sharedItemId);
      } catch {
        // pg-boss keeps a thrown error's message with the job: never the database's text.
        log(FAN_OUT_JOB_FAILED);
        throw new Error(FAN_OUT_JOB_FAILED);
      }
    }
  });
}
