/**
 * Monitoring (review K-11, M8): the worker's heartbeat, and the signs that work is not getting out. Read by the
 * Operations page and the authenticated `/admin/health`; turned into one urgent notice per episode for the Enterprise
 * Administrators (ops_alerts, as the storage and backup alerts), closed silently once the sign is gone.
 *
 *   worker_stale     no worker heartbeat for over 5 minutes (none at all: once the organisation was registered 10 minutes ago)
 *   email_late       the oldest unsent email (queued, sending or waiting to retry) has waited over 30 minutes
 *   email_uncertain  emails in the last 24 hours that may or may not have been sent (`uncertain`)
 *   graph_failures   10 or more failed storage (Microsoft Graph) calls in the last 24 hours
 *   revoke_failures  storage access removals still not confirmed 15 minutes after they were last tried
 *   jobs_late        the oldest queued background job (pg-boss) has been due for over 30 minutes
 *
 * Who notices a dead worker: the API. A dead worker cannot report itself, and host cron may be missing (the reason for
 * M6's own disk reading in the worker), so the API process runs `runMonitorAlerts` every minute (startMonitorTicker,
 * started by main.ts only, never by tests). The worker runs it too after each heartbeat, so the other signs are still
 * watched while the API is down. Both are harmless together: one ops advisory lock and one open episode per kind.
 *
 * Nothing here carries an address, subject, name or error text: counts, times and fixed text only.
 */
import { hostname } from 'node:os';
import type { Pool, PoolClient } from 'pg';
import { BOSS_SCHEMA } from '../worker/queues';
import { closeEpisode, openEpisode } from './alerts';
import { notifyAdmins } from './notify';

type Db = Pick<Pool | PoolClient, 'query'>;

const MIN = 60_000;
export const WORKER_STALE_MS = 5 * MIN;
/** A fresh installation whose worker never beat: quiet until the organisation has been registered this long. */
export const WORKER_NEVER_GRACE_MS = 10 * MIN;
export const EMAIL_LATE_MS = 30 * MIN;
export const JOBS_LATE_MS = 30 * MIN;
export const REVOKE_UNCONFIRMED_MS = 15 * MIN;
export const GRAPH_FAILURES_ALERT = 10;
const DAY_MS = 24 * 60 * MIN;
const LINK = '#/admin/operations';

export const MONITOR_KEYS = ['worker_stale', 'email_late', 'email_uncertain', 'graph_failures', 'revoke_failures', 'jobs_late'] as const;
export type MonitorKey = (typeof MONITOR_KEYS)[number];

export interface MonitorView {
  at: Date;
  worker: { lastBeatAt: Date | null; stale: boolean; workersBeating: number };
  email: { unsent: number; oldestUnsentAt: Date | null; late: boolean; uncertain24h: number };
  storage: { graphFailures24h: number; revokeUnconfirmed: number; oldestRevokeSince: Date | null };
  jobs: { queued: number; oldestDueAt: Date | null; late: boolean };
  /** The signs that are on now, in MONITOR_KEYS order. */
  problems: MonitorKey[];
}

/** The texts of the notices (one per episode), plain and fixed. */
export const MONITOR_TEXT: Record<MonitorKey, (v: MonitorView) => string> = {
  worker_stale: () =>
    "Kainow's background worker has stopped: no heartbeat for over 5 minutes. Emails, reminders and AI work are waiting. On the server, check docker compose ps and docker compose logs worker.",
  email_late: () => 'Emails are not going out: the oldest unsent email has waited over 30 minutes. See the Operations page.',
  email_uncertain: (v) =>
    `${v.email.uncertain24h} email${v.email.uncertain24h === 1 ? '' : 's'} in the last 24 hours may or may not have been sent. Check the delivery history before sending again.`,
  graph_failures: (v) => `Storage calls to Microsoft 365 failed ${v.storage.graphFailures24h} times in the last 24 hours. See Settings › Storage.`,
  revoke_failures: (v) =>
    `${v.storage.revokeUnconfirmed} removal${v.storage.revokeUnconfirmed === 1 ? '' : 's'} of access to storage folders ${v.storage.revokeUnconfirmed === 1 ? 'is' : 'are'} not confirmed: people may still have access. See Settings › Storage.`,
  jobs_late: () => 'Background jobs are waiting: the oldest queued job has been due for over 30 minutes. See the Operations page.',
};

const exists = async (db: Db, name: string): Promise<boolean> =>
  (await db.query(`SELECT to_regclass($1) IS NOT NULL AS ok`, [name])).rows[0].ok === true;

const ago = (now: Date, ms: number): Date => new Date(now.getTime() - ms);

/** What the Operations page and /admin/health show. Read-only. */
export async function monitorView(db: Db, now: Date): Promise<MonitorView> {
  const beat = (
    await db.query(
      `SELECT max(beat_at) AS last, count(*) FILTER (WHERE beat_at > $1)::int AS beating FROM worker_heartbeats`,
      [ago(now, WORKER_STALE_MS)],
    )
  ).rows[0] as { last: Date | null; beating: number };
  let stale = beat.last ? now.getTime() - beat.last.getTime() > WORKER_STALE_MS : false;
  if (!beat.last) {
    const reg = (await db.query(`SELECT registered_at FROM organisation WHERE id = 1`)).rows[0]?.registered_at as Date | null | undefined;
    stale = !!reg && now.getTime() - reg.getTime() > WORKER_NEVER_GRACE_MS;
  }

  const email = (
    await db.query(
      `SELECT count(*) FILTER (WHERE status IN ('queued', 'sending', 'retry_wait'))::int AS unsent,
              min(created_at) FILTER (WHERE status IN ('queued', 'sending', 'retry_wait')) AS oldest,
              count(*) FILTER (WHERE status = 'uncertain' AND created_at > $1)::int AS uncertain
         FROM email_outbox`,
      [ago(now, DAY_MS)],
    )
  ).rows[0] as { unsent: number; oldest: Date | null; uncertain: number };

  const graph = (
    await db.query(`SELECT count(*)::int AS n FROM storage_attempts WHERE outcome <> 'ok' AND at > $1`, [ago(now, DAY_MS)])
  ).rows[0] as { n: number };
  const revoke = (
    await db.query(
      `SELECT count(*)::int AS n, min(updated_at) AS oldest FROM storage_grants WHERE state = 'revoking' AND updated_at <= $1`,
      [ago(now, REVOKE_UNCONFIRMED_MS)],
    )
  ).rows[0] as { n: number; oldest: Date | null };

  let jobs: MonitorView['jobs'] = { queued: 0, oldestDueAt: null, late: false };
  if (await exists(db, `${BOSS_SCHEMA}.job`)) {
    const j = (
      await db.query(
        `SELECT count(*)::int AS n, min(start_after) AS oldest FROM ${BOSS_SCHEMA}.job WHERE state IN ('created', 'retry') AND start_after <= $1`,
        [now],
      )
    ).rows[0] as { n: number; oldest: Date | null };
    jobs = { queued: j.n, oldestDueAt: j.oldest, late: !!j.oldest && now.getTime() - j.oldest.getTime() > JOBS_LATE_MS };
  }

  const view: MonitorView = {
    at: now,
    worker: { lastBeatAt: beat.last, stale, workersBeating: beat.beating },
    email: {
      unsent: email.unsent,
      oldestUnsentAt: email.oldest,
      late: !!email.oldest && now.getTime() - email.oldest.getTime() > EMAIL_LATE_MS,
      uncertain24h: email.uncertain,
    },
    storage: { graphFailures24h: graph.n, revokeUnconfirmed: revoke.n, oldestRevokeSince: revoke.oldest },
    jobs,
    problems: [],
  };
  const on: Record<MonitorKey, boolean> = {
    worker_stale: view.worker.stale,
    email_late: view.email.late,
    email_uncertain: view.email.uncertain24h > 0,
    graph_failures: view.storage.graphFailures24h >= GRAPH_FAILURES_ALERT,
    revoke_failures: view.storage.revokeUnconfirmed > 0,
    jobs_late: view.jobs.late,
  };
  view.problems = MONITOR_KEYS.filter((k) => on[k]);
  return view;
}

/** The ops_alerts kind of a sign (location NULL: one episode per sign). */
export const alertKind = (k: MonitorKey): string => `monitor_${k}`;

/**
 * Opens an episode (with one urgent notice to every Active Enterprise Administrator) for each sign that is on, and closes
 * the episode of each sign that is gone, silently. One transaction under the ops lock shared with the sweep and the
 * storage check. Returns the signs whose notice was sent by this call.
 */
export async function runMonitorAlerts(pool: Pool, now: Date): Promise<MonitorKey[]> {
  const client = await pool.connect();
  let broken = false;
  const sent: MonitorKey[] = [];
  try {
    await client.query('BEGIN');
    try {
      await client.query(`SELECT pg_advisory_xact_lock(hashtext('kainow.ops-sweep'))`);
      const view = await monitorView(client, now);
      for (const k of MONITOR_KEYS) {
        if (view.problems.includes(k)) {
          if (await openEpisode(client, alertKind(k), null, now)) {
            await notifyAdmins(client, { kind: alertKind(k), summary: MONITOR_TEXT[k](view), link: LINK, now, urgent: true });
            sent.push(k);
          }
        } else await closeEpisode(client, alertKind(k), null, now);
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => (broken = true));
      throw err;
    }
  } finally {
    client.release(broken);
  }
  return sent;
}

/** This process's heartbeat key: host name and process id (never a secret). */
export const workerKey = (): string => `${hostname()}:${process.pid}`.slice(0, 200);

/** Records a heartbeat for this worker process (upsert). Old rows of dead processes are removed after a day. */
export async function beat(db: Db, id: string, version: string, startedAt: Date, now: Date): Promise<void> {
  await db.query(
    `INSERT INTO worker_heartbeats (id, version, started_at, beat_at) VALUES ($1, $2, $3, $4)
     ON CONFLICT (id) DO UPDATE SET version = EXCLUDED.version, beat_at = EXCLUDED.beat_at`,
    [id, version.slice(0, 100) || 'unknown', startedAt, now],
  );
  await db.query(`DELETE FROM worker_heartbeats WHERE beat_at < $1 AND id <> $2`, [ago(now, DAY_MS), id]);
}

/**
 * The API's watcher (started by main.ts): runMonitorAlerts every minute, never overlapping, failures logged as fixed
 * text. The timer does not keep the process alive. Returns the stop function.
 */
export function startMonitorTicker(pool: Pool, opts: { now?: () => Date; intervalMs?: number; log?: (m: string) => void } = {}): () => void {
  const now = opts.now ?? (() => new Date());
  const log = opts.log ?? ((m: string) => console.warn(m));
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    runMonitorAlerts(pool, now())
      .catch(() => log(MONITOR_FAILED))
      .finally(() => (running = false));
  }, opts.intervalMs ?? MIN);
  timer.unref();
  return () => clearInterval(timer);
}

export const MONITOR_FAILED = 'The monitoring check failed; it will run again in a minute.';
