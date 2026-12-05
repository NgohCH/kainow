// Recurring tasks (D163): making a series from an authorised proposal, and its copies. Free functions so the record
// service (which authorises) and SeriesService (which the daily job uses) share them without depending on each other.
import { BadRequestException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import type { AuthUser } from '../auth/tokens';
import { uuidv7 } from '../common/uuid7';
import { loadEffective } from '../notifications/settings';
import { markedNameSql } from '../people/person-sql';
import type { ProjectContext } from '../projects/access.service';
import type { RecordsService } from '../records/records.service';
import { type End, type Recurrence, type Rule, END_BEFORE_FIRST, copiesDue, dueDates } from './rules';

export const SERIES_FINISHED = 'Finished: the last copy was made.';
export const SERIES_FINISHED_NONE_LEFT = 'Finished: no copies are left to make.';
export const FIRST_DUE_PAST = 'Choose a first due date that is not in the past.';

/** One task_series row, camel-cased, with its end read back as an End. */
export interface SeriesRow {
  id: string;
  projectId: string;
  title: string;
  description: string | null;
  assigneeId: string;
  invitationId: string | null;
  effortHours: number | null;
  rule: Rule;
  firstDue: string;
  end: End;
  leadDays: number;
  lastDue: string | null;
  status: 'active' | 'stopped' | 'finished';
  authorisedBy: string;
  authorisedAt: Date;
  authorisedChangeId: string | null;
}

export const SERIES_COLUMNS = `id, project_id AS "projectId", title, description, assignee_id AS "assigneeId", invitation_id AS "invitationId", effort_hours::float8 AS "effortHours", rule,
  to_char(first_due, 'YYYY-MM-DD') AS "firstDue", to_char(until_on, 'YYYY-MM-DD') AS "untilOn", max_count AS "maxCount", lead_days AS "leadDays",
  to_char(last_due, 'YYYY-MM-DD') AS "lastDue", status, authorised_by AS "authorisedBy", authorised_at AS "authorisedAt", authorised_change_id AS "authorisedChangeId"`;

export function seriesFromRow(r: Record<string, any>): SeriesRow {
  const { untilOn, maxCount, ...rest } = r;
  return { ...rest, end: untilOn ? { until: untilOn } : { count: maxCount } } as SeriesRow;
}

export async function loadSeries(c: PoolClient, id: string): Promise<SeriesRow | null> {
  const row = (await c.query(`SELECT ${SERIES_COLUMNS} FROM task_series WHERE id = $1`, [id])).rows[0];
  return row ? seriesFromRow(row) : null;
}

export async function addSeriesEvent(c: PoolClient, seriesId: string, kind: string, note: string, detail: Record<string, unknown>, actorId: string | null, at: Date): Promise<void> {
  await c.query(`INSERT INTO series_events (id, series_id, kind, note, detail, actor_id, at) VALUES ($1, $2, $3, $4, $5, $6, $7)`, [
    uuidv7(at.getTime()), seriesId, kind, note, JSON.stringify(detail), actorId, at,
  ]);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "9 Nov 2026": the calendar day in UTC+8. */
export const formatDay = (at: Date): string => {
  const d = new Date(at.getTime() + 8 * 3600_000);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};

export const listNames = (names: string[]): string => (names.length <= 1 ? (names[0] ?? 'someone') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

/** "Created from the repeating task '<title>', approved by <names> on <date>": every approver of the authorising request. */
export async function seriesHistoryNote(c: PoolClient, series: SeriesRow): Promise<string> {
  let names: string[] = [];
  if (series.authorisedChangeId) {
    names = (
      await c.query<{ name: string }>(
        `SELECT ${markedNameSql('u')} AS name FROM change_requests r
           JOIN approvals a ON a.request_id = r.id AND a.version = r.version JOIN users u ON u.id = a.approver_id
          WHERE r.id = $1 ORDER BY a.at, a.approver_id`,
        [series.authorisedChangeId],
      )
    ).rows.map((r) => r.name);
  }
  if (names.length === 0) {
    names = [(await c.query<{ name: string }>(`SELECT ${markedNameSql('u')} AS name FROM users u WHERE u.id = $1`, [series.authorisedBy])).rows[0]?.name ?? 'someone'];
  }
  return `Created from the repeating task '${series.title}', approved by ${listNames(names)} on ${formatDay(series.authorisedAt)}`;
}

export async function userById(c: PoolClient, id: string): Promise<AuthUser> {
  const { rows } = await c.query(`SELECT id, email, display_name AS "displayName", role, outside FROM users WHERE id = $1`, [id]);
  if (!rows[0]) throw new Error(`The series' authoriser ${id} has no account`);
  return rows[0] as AuthUser;
}

/** What makes tasks: `RecordsService` in the application, `{ insertTask: insertTaskRow }` in the worker. */
export type TaskWriter = Pick<RecordsService, 'insertTask'>;

/**
 * The series' invitation while it is still waiting for an answer, else null. One past its expiry still counts: the task
 * shows it as expired and the Project Manager can send it again (the series then follows the new one).
 */
export async function pendingInvitation(c: PoolClient, series: Pick<SeriesRow, 'invitationId'>): Promise<string | null> {
  if (!series.invitationId) return null;
  const { rowCount } = await c.query(`SELECT 1 FROM invitations WHERE id = $1 AND status = 'invited'`, [series.invitationId]);
  return rowCount ? series.invitationId : null;
}

/** What one pass over a series did: the copies made, the past dates passed over, and the dates held back for the assignee. */
export interface SeriesPass {
  made: string[];
  /** The due dates of `made`, in the same order. */
  madeOn: string[];
  missed: string[];
  blocked: string[];
}

/**
 * Makes the copies of `series` that are due now (within its lead time, after the last one dealt with), each through
 * the one task writer with the series' assignee and estimate and the series' authoriser as the user. A copy carries the
 * series' invitation while it is still pending. Past dates are passed over (`missed`). When `assignable` is false no copy
 * is made and the dates that would have been are returned as `blocked`; they stay to come (`last_due` is not moved over
 * them), so a copy still within its lead time is made once the assignee is changed. Moves `last_due` on and finishes the
 * series when no dates are left.
 */
export async function advanceSeries(
  writer: TaskWriter,
  c: PoolClient,
  series: SeriesRow,
  ctx: ProjectContext,
  at: Date,
  assignable = true,
): Promise<SeriesPass> {
  const { cal } = await loadEffective(c, series.projectId);
  const { make, missed } = copiesDue(series, cal, ctx.today);
  const dates = dueDates(series.rule, series.firstDue, series.end, cal, undefined, false);
  const made: string[] = [];
  const madeOn: string[] = [];
  const blocked: string[] = [];
  // A copy is found by the date the series scheduled it for, so one rescheduled onto a later date never blocks that date's copy.
  const have = new Set(
    make.length === 0
      ? []
      : (await c.query<{ due: string }>(`SELECT to_char(series_on, 'YYYY-MM-DD') AS due FROM tasks WHERE series_id = $1`, [series.id])).rows.map((r) => r.due),
  );
  const toMake = make.filter((d) => !have.has(d));
  if (toMake.length > 0 && !assignable) {
    blocked.push(...toMake);
  } else if (toMake.length > 0) {
    const user = await userById(c, series.authorisedBy);
    const note = await seriesHistoryNote(c, series);
    const invitationId = await pendingInvitation(c, series);
    for (const dueOn of toMake) {
      madeOn.push(dueOn);
      made.push(
        await writer.insertTask(
          c, ctx,
          { parentId: null, depth: 0, title: series.title, description: series.description, assigneeId: series.assigneeId, ownerAsWritten: null, dueOn, invitationId, origin: null, effortHours: series.effortHours, seriesId: series.id, seriesOn: dueOn, authorisedAt: series.authorisedAt },
          user, at, note,
        ),
      );
    }
  }
  // Held-back dates are not dealt with: the last one dealt with is before them.
  const handled = [...missed, ...(blocked.length > 0 ? [] : make)].sort();
  const lastDue = handled.length > 0 && (series.lastDue === null || handled[handled.length - 1] > series.lastDue) ? handled[handled.length - 1] : series.lastDue;
  const finished = lastDue !== null && dates.every((d) => d <= lastDue);
  if (lastDue !== series.lastDue || finished) {
    await c.query(`UPDATE task_series SET last_due = $2, status = CASE WHEN $3 THEN 'finished' ELSE status END WHERE id = $1`, [series.id, lastDue, finished]);
    series.lastDue = lastDue;
    if (finished) {
      series.status = 'finished';
      // Only when its last date has a copy is the last copy said to be made; otherwise it was passed over or held back.
      const last = dates[dates.length - 1];
      const lastMade = last !== undefined && (have.has(last) || toMake.includes(last));
      await addSeriesEvent(c, series.id, 'finished', lastMade ? SERIES_FINISHED : SERIES_FINISHED_NONE_LEFT, {}, null, at);
    }
  }
  return { made, madeOn, missed, blocked };
}

/** `advanceSeries` for an assignee just checked (authorising): the ids made, in due-date order. */
export async function makeCopies(writer: TaskWriter, c: PoolClient, series: SeriesRow, ctx: ProjectContext, at: Date): Promise<string[]> {
  return (await advanceSeries(writer, c, series, ctx, at)).made;
}

/**
 * Authorising a repeating proposal: the series row, then the copies due now. `requestId` is the approving request (the
 * copies' history names its approvers). Refuses a first due date in the past and an end before the first due date.
 */
export async function createSeries(
  records: TaskWriter,
  c: PoolClient,
  ctx: ProjectContext,
  input: {
    proposalId: string;
    title: string;
    description: string | null;
    assigneeId: string;
    invitationId: string | null;
    effortHours: number | null;
    recurrence: Recurrence;
    firstDue: string;
    requestId: string | null;
  },
  by: AuthUser,
  at: Date,
): Promise<{ id: string; firstTaskId?: string }> {
  if (input.firstDue < ctx.today) throw new BadRequestException(FIRST_DUE_PAST);
  const { cal } = await loadEffective(c, ctx.project.id);
  const dates = dueDates(input.recurrence.rule, input.firstDue, input.recurrence.end, cal);
  if (dates.length === 0) throw new BadRequestException(END_BEFORE_FIRST);
  // The first copy is due on the working day before a non-working first due date: that day must not be past either, or
  // the copy would be passed over at once.
  if (dates[0] < ctx.today) throw new BadRequestException(FIRST_DUE_PAST);
  const id = uuidv7(at.getTime());
  const end = input.recurrence.end;
  await c.query(
    `INSERT INTO task_series (id, project_id, origin_proposal_id, title, description, assignee_id, invitation_id, effort_hours, rule, first_due, until_on, max_count, lead_days, authorised_by, authorised_at, authorised_change_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
    [
      id, ctx.project.id, input.proposalId, input.title, input.description, input.assigneeId, input.invitationId, input.effortHours, JSON.stringify(input.recurrence.rule), input.firstDue,
      'until' in end ? end.until : null, 'count' in end ? end.count : null, input.recurrence.leadDays, by.id, at, input.requestId,
    ],
  );
  await addSeriesEvent(c, id, 'created', 'Approved as a repeating task', { copies: dates.length }, by.id, at);
  const series = (await loadSeries(c, id)) as SeriesRow;
  const made = await makeCopies(records, c, series, ctx, at);
  return { id, ...(made.length > 0 ? { firstTaskId: made[0] } : {}) };
}
