import { Client } from 'pg';
import { PgBoss } from 'pg-boss';

/** Separate durable queues for AI, email and document work (architecture decision A11). */
export const QUEUES = {
  ai: 'ai',
  email: 'email',
  document: 'document',
  sweep: 'sweep',
  analysis: 'analysis',
  /** Cleans quarantine cases reported while the protected key was missing (history spec 7.3). */
  quarantine: 'quarantine.clean-waiting',
  /** Storage side effects: filing, source files, sharing, checks, relocation, holds (external outputs spec 5.6). */
  storage: 'storage',
  /** The one-minute tick that sends storage outbox rows. */
  storageOutbox: 'storage.outbox',
  /** The daily storage tick at 02:30 UTC+8 (checks and sharing reconciliation). */
  storageDaily: 'storage.daily',
  /** The daily release check (10b spec 6.2), at a minute fixed per installation. */
  releaseCheck: 'release_check',
  /** Applying a shared item's change in each sub-project (D144), one job per item. */
  sharedItems: 'shared_items',
  /** The one-minute tick that sends shared-item fan-out rows as jobs. */
  sharedItemsOutbox: 'shared_items.outbox',
  /** The daily repeating-task run at 02:45 UTC+8 (D163): makes the copies due, and notes closed import windows. */
  seriesDaily: 'series.daily',
  /** The daily contract run at 08:45 UTC+8 (D167): status changes, reminders and the "Contracts" emails. */
  contractsDaily: 'contracts.daily',
} as const;

export const BOSS_SCHEMA = 'pgboss';

/**
 * Starts pg-boss and makes sure every queue exists. Retry limits, the global two-request AI
 * limit (A05) and pre-execution permission/allowance rechecks (A11) are added with the
 * features that use these queues; the library's defaults are not product policy.
 */
async function schemaExists(connectionString: string, schema: string): Promise<boolean> {
  const c = new Client({ connectionString });
  c.on('error', () => undefined);
  await c.connect();
  try {
    return (await c.query('SELECT 1 FROM pg_namespace WHERE nspname = $1', [schema])).rowCount === 1;
  } finally {
    await c.end().catch(() => undefined);
  }
}

/**
 * How long a worker waits between fetches while LISTEN/NOTIFY wakes it (docs/performance/2026-12-review.md, finding 4).
 * Every queue notifies when a job is ready, so this is only the backstop for a job that becomes ready later (a delayed
 * start or retry): an AI or storage job that was sent to start later starts at most this long after its time.
 */
export const NOTIFY_BACKSTOP_SECONDS = 5;

export async function startQueues(
  connectionString: string,
  schema: string = BOSS_SCHEMA,
  options: { supervise?: boolean; schedule?: boolean; listen?: boolean; max?: number } = {},
): Promise<PgBoss> {
  // D170: in production the migrate step makes this schema for kainow_app, which may not create schemas itself (pg-boss's
  // CREATE SCHEMA IF NOT EXISTS is refused even when the schema is there). So pg-boss creates it only when it is missing.
  const createSchema = !(await schemaExists(connectionString, schema));
  const { listen, ...bossOptions } = options;
  // `listen` (the worker only): one extra connection LISTENs for new jobs, and workers wake at once instead of polling
  // every half second or two. Without it (the API, which only sends), nothing listens; if the listener is lost, pg-boss
  // polls at each worker's own interval until it is back.
  const boss = new PgBoss({ connectionString, schema, createSchema, useListenNotify: listen === true, ...bossOptions });
  boss.on('error', (err: Error) => console.error('pg-boss error:', err.message));
  await boss.start();
  for (const name of Object.values(QUEUES)) {
    // 'stately' (one queued and one active job per key) keeps duplicate ticks from piling up on a new queue. It is
    // only applied when the queue is first created: pg-boss cannot change the policy of an existing queue, so this
    // is not what prevents overlapping runs (see registerSchedules).
    // The storage queue is 'stately' too: one queued and one running job per kind and subject, never two at once. So is
    // the shared-items queue: one queued and one running job per shared item.
    if (
      name === QUEUES.sweep || name === QUEUES.email || name === QUEUES.quarantine ||
      name === QUEUES.storage || name === QUEUES.storageOutbox || name === QUEUES.storageDaily || name === QUEUES.releaseCheck ||
      name === QUEUES.sharedItems || name === QUEUES.sharedItemsOutbox || name === QUEUES.seriesDaily || name === QUEUES.contractsDaily
    ) await boss.createQueue(name, { policy: 'stately', notify: true });
    else await boss.createQueue(name, { notify: true });
    // A queue made before notify existed keeps its settings at createQueue: turn it on (a NOTIFY is only a wake-up
    // hint; a job sent without one is still fetched by the next poll).
    if ((await boss.getQueue(name))?.notify !== true) await boss.updateQueue(name, { notify: true });
  }
  return boss;
}
