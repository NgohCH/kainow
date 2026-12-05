// Recurring tasks (D163): the daily job. For each active series of an Active or Planned project it makes the copies now
// within their lead time, passes over the dates already past (never made up for), and holds back a copy whose assignee
// can no longer be assigned tasks here. It also writes the import window's closing to new projects' history (D161).
import type { Pool, PoolClient } from 'pg';
import type { AuthUser } from '../auth/tokens';
import { uuidv7 } from '../common/uuid7';
import { IMPORT_WINDOW_MS, noteWindowClosed } from '../imports/window';
import { loadHolders } from '../notifications/recipients';
import { markedNameSql } from '../people/person-sql';
import { outsideMembersAllowed } from '../people/outside';
import type { ProjectAccess, ProjectContext } from '../projects/access.service';
import { todayUtc8 } from '../projects/membership';
import { isActiveIn } from '../records/records.service';
import { dayWords } from './rules';
import { type SeriesRow, type TaskWriter, SERIES_COLUMNS, addSeriesEvent, advanceSeries, pendingInvitation, seriesFromRow, userById } from './series-handlers';

export interface SeriesDailyDeps {
  pool: Pool;
  access: Pick<ProjectAccess, 'load'>;
  writer: TaskWriter;
  /** Fixed messages only (a series id at most); never an error's text. */
  log?: (message: string) => void;
}

const DAY_MS = 86_400_000;
/** The import window's closing is written for projects made in the last 8 days (a missed run or two is caught up). */
const WINDOW_LOOKBACK_MS = 8 * DAY_MS;

const copies = (n: number) => `${n} ${n === 1 ? 'copy' : 'copies'}`;
export const skippedWhile = (n: number, status: 'deferred' | 'closed') => `Skipped ${copies(n)} while the project was ${status === 'deferred' ? 'Deferred' : 'Closed'}`;
export const skippedPast = (n: number) => `Skipped ${copies(n)} that were already past due`;
export const madeLate = (dueOn: string) => `Made the copy due ${dayWords(dueOn)}, held back earlier, now that its assignee can be assigned tasks here`;
export const skippedAssignee = (dueOn: string, name: string) => `Skipped the copy due ${dayWords(dueOn)}: ${name} can no longer be assigned tasks here`;

/**
 * Whether the series' assignee can still be given tasks here: an Active membership today, or the series' own invitation
 * still waiting for an answer (an invited Member who has not accepted yet); and, for an external partner, only while the
 * organisation allows external partners (C123).
 */
export async function assigneeAssignable(c: PoolClient, ctx: ProjectContext, series: SeriesRow): Promise<boolean> {
  if (!isActiveIn(ctx, series.assigneeId) && (await pendingInvitation(c, series)) === null) return false;
  const outside = (await c.query<{ outside: boolean }>(`SELECT outside FROM users WHERE id = $1`, [series.assigneeId])).rows[0]?.outside === true;
  return !outside || (await outsideMembersAllowed(c));
}

/** Why past dates were passed over: the project was Deferred or Closed over them, or (protective mode, a missed run) they were just past. */
async function missedNote(c: PoolClient, projectId: string, dates: string[]): Promise<string> {
  const first = dates[0];
  const last = dates[dates.length - 1];
  const pause = (
    await c.query<{ status: 'deferred' | 'closed'; at: Date }>(
      `SELECT to_status AS status, at FROM project_transitions
        WHERE project_id = $1 AND to_status IN ('deferred', 'closed') AND (at AT TIME ZONE 'Asia/Kuala_Lumpur')::date <= $2::date
        ORDER BY at DESC, id DESC LIMIT 1`,
      [projectId, last],
    )
  ).rows[0];
  if (pause) {
    const resumed = (await c.query<{ at: Date }>(`SELECT at FROM project_transitions WHERE project_id = $1 AND at > $2 ORDER BY at, id LIMIT 1`, [projectId, pause.at])).rows[0];
    if (!resumed || todayUtc8(resumed.at) >= first) return skippedWhile(dates.length, pause.status);
  }
  return skippedPast(dates.length);
}

/** One bell notification per series per day to each Project Manager and Deputy: a copy was held back for its assignee. */
async function notifySkipped(c: PoolClient, series: SeriesRow, name: string, today: string, at: Date): Promise<void> {
  const link = `#/projects/${series.projectId}/work/${series.id}`;
  const project = (await c.query<{ name: string }>(`SELECT name FROM projects WHERE id = $1`, [series.projectId])).rows[0];
  const summary = `${project.name}: a copy of the repeating task '${series.title}' was not made. ${name} can no longer be assigned tasks here; change the assignee.`;
  const managers = (await loadHolders(c, series.projectId, today)).filter((h) => h.roles.some((r) => r === 'pm' || r === 'deputy_pm')).map((h) => h.userId);
  for (const userId of managers) {
    const sent = await c.query(
      `SELECT 1 FROM notifications WHERE user_id = $1 AND kind = 'series_copy_skipped' AND link = $2
          AND (created_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date = $3::date LIMIT 1`,
      [userId, link, today],
    );
    if (sent.rowCount) continue;
    await c.query(
      `INSERT INTO notifications (id, user_id, project_id, kind, urgent, summary, link, created_at, email_off) VALUES ($1, $2, $3, 'series_copy_skipped', false, $4, $5, $6, true)`,
      [uuidv7(at.getTime()), userId, series.projectId, summary, link, at],
    );
  }
}

async function tx<T>(pool: Pool, work: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const out = await work(c);
    await c.query('COMMIT');
    return out;
  } catch (err) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    c.release();
  }
}

/** One series, in its own transaction: what was made and what was skipped (and recorded) today. */
async function runOne(deps: SeriesDailyDeps, id: string, now: Date): Promise<{ made: number; skipped: number }> {
  return tx(deps.pool, async (c) => {
    const row = (await c.query(`SELECT ${SERIES_COLUMNS} FROM task_series WHERE id = $1 FOR UPDATE`, [id])).rows[0];
    if (!row) return { made: 0, skipped: 0 };
    const series = seriesFromRow(row);
    if (series.status !== 'active') return { made: 0, skipped: 0 };
    const authoriser: AuthUser = await userById(c, series.authorisedBy);
    const loaded = await deps.access.load(series.projectId, authoriser, c);
    if (!loaded || !['active', 'planned'].includes(loaded.project.status) || loaded.project.isParent) return { made: 0, skipped: 0 };
    const today = todayUtc8(now);
    const ctx: ProjectContext = { ...loaded, today };
    const assignable = await assigneeAssignable(c, ctx, series);
    const pass = await advanceSeries(deps.writer, c, series, ctx, now, assignable);
    // A date held back for the assignee is recorded once; when it later passes it is not counted again as missed.
    const recorded = new Set(
      (await c.query<{ due: string }>(`SELECT detail->>'dueOn' AS due FROM series_events WHERE series_id = $1 AND kind = 'copy_skipped'`, [series.id])).rows.map((r) => r.due),
    );
    let skipped = 0;
    const missed = pass.missed.filter((d) => !recorded.has(d));
    if (missed.length > 0) {
      await addSeriesEvent(c, series.id, 'missed', await missedNote(c, series.projectId, missed), { dates: missed }, null, now);
      skipped += missed.length;
    }
    // A copy held back earlier and made now (the assignee changed, or may be assigned again): the history says so.
    for (const dueOn of pass.madeOn.filter((d) => recorded.has(d))) {
      await addSeriesEvent(c, series.id, 'copy_made_late', madeLate(dueOn), { dueOn }, null, now);
    }
    if (pass.blocked.length > 0) {
      const name = (await c.query<{ name: string }>(`SELECT ${markedNameSql('u')} AS name FROM users u WHERE u.id = $1`, [series.assigneeId])).rows[0]?.name ?? 'The assignee';
      for (const dueOn of pass.blocked.filter((d) => !recorded.has(d))) {
        await addSeriesEvent(c, series.id, 'copy_skipped', skippedAssignee(dueOn, name), { dueOn }, null, now);
        skipped += 1;
      }
      await notifySkipped(c, series, name, today, now);
    }
    return { made: pass.made.length, skipped };
  });
}

/**
 * The daily run (02:45 UTC+8; the worker skips it in protective mode): every active series of an Active or Planned
 * project that is not a parent. Each series is its own transaction, so one failure never stops the others; the run
 * still fails (and is logged by the worker) when any series failed.
 */
export async function runSeriesDaily(deps: SeriesDailyDeps, now: Date): Promise<{ made: number; skipped: number }> {
  // The import window (D161): its closing goes into the history of projects made in the last 8 days, once.
  const fresh = (
    await deps.pool.query<{ id: string }>(`SELECT id FROM projects WHERE created_at > $1 AND created_at <= $2 ORDER BY id`, [
      new Date(now.getTime() - WINDOW_LOOKBACK_MS), new Date(now.getTime() - IMPORT_WINDOW_MS),
    ])
  ).rows;
  let failed = 0;
  for (const p of fresh) {
    try {
      await noteWindowClosed(deps.pool, p.id, now);
    } catch {
      failed += 1;
      deps.log?.(`The import window note for project ${p.id} could not be written; it is tried again tomorrow.`);
    }
  }

  const ids = (
    await deps.pool.query<{ id: string }>(
      `SELECT s.id FROM task_series s JOIN projects p ON p.id = s.project_id
        WHERE s.status = 'active' AND p.status IN ('active', 'planned') AND NOT p.is_parent ORDER BY s.id`,
    )
  ).rows.map((r) => r.id);
  let made = 0;
  let skipped = 0;
  for (const id of ids) {
    try {
      const one = await runOne(deps, id, now);
      made += one.made;
      skipped += one.skipped;
    } catch {
      failed += 1;
      deps.log?.(`The repeating task ${id} could not be brought up to date; it is tried again tomorrow.`);
    }
  }
  if (failed > 0) throw new Error(`${failed} repeating tasks or import notes failed`);
  return { made, skipped };
}
