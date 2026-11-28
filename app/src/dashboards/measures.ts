/**
 * The shared measures (dashboards spec §3): the one source of every figure the project, personal and leadership
 * dashboards, the analytics panels and their CSV export show. Pure functions plus `loadProjectMeasures`, one batched
 * loader with a fixed number of queries however many projects it is given. Days are 'YYYY-MM-DD' in UTC+8.
 */
import type { Pool, PoolClient } from 'pg';
import { liveRecordSql } from '../history/deleted-sql';
import { escalationFlagsFor } from '../notifications/escalation-flags';
import { type Effective, loadEffectiveMany } from '../notifications/settings';
import type { ProjectStatus } from '../projects/matrix';
import { type MembershipRow, requiredRolesCheck, todayUtc8 } from '../projects/membership';
import { type TransitionTime, clipPeriods } from '../projects/stage-periods';
import { type TaskStatus, taskIndicators } from '../records/tasks';
import { dueSoonEnd } from './due-soon';

export const MEASURES_VERSION = '2';

export const COVERAGE_NOTE = 'Counts all authorised records in the project except deleted ones and any under credential review.';

/** One entry per row of the §3 table, word for word: shown in "About these figures" and on the Definitions page. */
export const MEASURE_DEFINITIONS: readonly { key: string; label: string; definition: string }[] = [
  {
    key: 'eligibleLeaf',
    label: 'Eligible leaf task',
    definition:
      'An authorised task (a row in `tasks`) with no live subtasks, not Cancelled, passing the record filter. A parent whose subtasks are all Deleted counts as a leaf.',
  },
  {
    key: 'completion',
    label: 'Task completion',
    definition:
      'Completed eligible leaf tasks ÷ eligible leaf tasks × 100, shown as "62% task completion (31 of 50 tasks)". Cancelled leaf tasks are shown separately ("4 cancelled"). With no eligible leaf tasks: "Progress not yet measurable". An overridden parent completion changes nothing, since only leaves count.',
  },
  {
    key: 'onTime',
    label: 'On-time completion',
    definition:
      'D88. Due so far = eligible leaf tasks with `due_on` before the reference day and no deadline review pending. Done = those Completed. Late = Done whose completion day (UTC+8) is after `due_on`. The reference day is today, or the deferral day for Deferred projects, or the closing day for Closed ones. With nothing due: "Nothing due yet". "Awaiting deadline review: n" is shown beside it when n > 0.',
  },
  {
    key: 'overdue',
    label: 'Overdue',
    definition:
      'The existing `taskIndicators` rule: not Completed or Cancelled, `due_on` before today, no deadline review pending. All tasks (not only leaves) are listed; counts are of tasks.',
  },
  { key: 'blocked', label: 'Blocked', definition: 'Tasks with status Blocked.' },
  { key: 'dueSoon', label: 'Due soon', definition: "Not finished, due from today to seven days ahead by the project's calendar: seven working days (or seven plain days if the project counts those), skipping weekends and holidays. The same rule as Needs you and My tasks. The seven-day reminder email is a separate rule." },
  {
    key: 'stage',
    label: 'Stage and stage duration',
    definition: 'The latest stage (the open `project_stage_periods` row): stage, substage and whole days since `started_at` (UTC+8 days). In a Deferred or Closed project the days stop on the day it was deferred or closed.',
  },
  {
    key: 'plannedEnd',
    label: 'Planned end',
    definition: 'Days from today to the project\'s planned end date, "Ended n days ago" when past, or "No planned end date".',
  },
  { key: 'questions', label: 'Open questions', definition: 'Questions Open or Answered.' },
  {
    key: 'risks',
    label: 'Risks',
    definition: 'Open or Mitigating risks by severity. "Significant" = High or Critical. Overdue review = Open, Mitigating or Accepted with `review_on` before today.',
  },
  { key: 'vacantRole', label: 'Vacant required role', definition: 'The existing missing-role flag (D03).' },
  {
    key: 'escalations',
    label: 'Escalations',
    definition: 'Open escalation flags (`escalation-flags`), and the "No independent escalation recipient" flag.',
  },
  { key: 'pendingInvitations', label: 'Pending invitations', definition: 'Invitations Invited and not expired.' },
  { key: 'refreshTime', label: 'Refresh time', definition: 'The time the server worked the figures out. Every response carries `computedAt`.' },
  {
    key: 'resourceLines',
    label: 'Resource lines',
    definition:
      'Needed, Arranged and In use are lines of the project in that status (Cancelled lines are never counted). Counts only: no line text, notes or quantities appear in analytics.',
  },
  {
    key: 'finishedInPeriod',
    label: 'Resource lines finished in the period',
    definition: 'Lines now Finished whose latest move to Finished (a `status_changed` event) falls inside the selected period (UTC+8 days).',
  },
  {
    key: 'neededByPassed',
    label: 'Resources past needed-by date',
    definition: 'Lines still Needed whose needed-by date is before today (UTC+8).',
  },
  {
    key: 'resourceOverlap',
    label: 'Resource lines with overlaps',
    definition:
      'Non-Cancelled lines of a catalogue item with a start date whose period overlaps a non-Cancelled line of the same item in another project (inclusive dates; no end date runs on). Not a booking.',
  },
  {
    key: 'sharedItems',
    label: 'Shared items in overlap',
    definition:
      'Catalogue items for which at least two projects shown have overlapping non-Cancelled lines that have not ended. Projects = distinct projects in such overlaps. Earliest overlap = the first day two such lines both run (the later of the two start dates of the earliest overlapping pair).',
  },
  {
    key: 'financeSummary',
    label: 'Finance summary',
    definition:
      'Per reporting currency, never mixed: projects tracking, projects with budget Not provided, total approved budget and total spent from recorded entries (counted amounts only; entries not yet converted are Not in totals), and projects at or above the first and at the second warning threshold. Summary figures only, never entries. AI spending is separate.',
  },
  {
    key: 'financeNotRequired',
    label: 'Financial tracking not required',
    definition: 'Projects shown whose financial tracking is Not required, counted apart and never as zero.',
  },
];

/** An eligible-leaf candidate: a live leaf task, Cancelled ones included (they are counted apart). */
export type LeafRow = { status: TaskStatus; dueOn: string; completedOn: string | null; deadlineReviewRequired: boolean };

export type Completion =
  | { state: 'measurable'; done: number; total: number; cancelled: number; percent: number }
  | { state: 'not_measurable'; cancelled: number };

export type OnTime =
  | { state: 'measured'; due: number; done: number; late: number; percent: number; awaitingReview: number }
  | { state: 'nothing_due'; awaitingReview: number };

export type PlannedEnd = { state: 'none' } | { state: 'ahead'; days: number } | { state: 'ended'; daysAgo: number };

export type Severity = 'low' | 'medium' | 'high' | 'critical';

export interface ProjectMeasures {
  projectId: string;
  completion: Completion;
  onTime: OnTime;
  /** Tasks at any level (not only leaves). */
  overdue: number;
  blocked: number;
  dueSoon: number;
  /** The open stage period, its days stopping at a deferral or closure (D138), named in `stopped`; null only for a project without one. */
  stage: { stage: string; substage: string | null; days: number; stopped: 'deferred' | 'closed' | null } | null;
  plannedEnd: PlannedEnd;
  questions: { open: number; answered: number };
  risks: { bySeverity: Record<Severity, number>; significant: number; overdueReviews: number };
  flags: { missingRole: boolean; noIndependentEscalation: boolean; deadlineReview: boolean; escalationsOpen: number };
  pendingInvitations: number;
  nextTaskDue: string | null;
  nextRiskReview: string | null;
}

/** Whole percent, rounded down: 100 only when all are done (1 of 300 is 0). 0 for an empty total. */
export function percent(done: number, total: number): number {
  return total === 0 ? 0 : Math.floor((done * 100) / total);
}

/** Whole days from `from` to `to` (both 'YYYY-MM-DD'). */
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** A deadline review is pending on a task that is not finished (the `taskIndicators` rule). */
const reviewPending = (l: LeafRow): boolean =>
  taskIndicators({ status: l.status, dueOn: l.dueOn, parentDueOn: null, assigneeActive: true, invitationStatus: null, today: l.dueOn, deadlineReviewRequired: l.deadlineReviewRequired })
    .deadlineReviewRequired;

export function taskCompletion(leaves: LeafRow[]): Completion {
  const cancelled = leaves.filter((l) => l.status === 'cancelled').length;
  const eligible = leaves.filter((l) => l.status !== 'cancelled');
  if (eligible.length === 0) return { state: 'not_measurable', cancelled };
  const done = eligible.filter((l) => l.status === 'completed').length;
  return { state: 'measurable', done, total: eligible.length, cancelled, percent: percent(done, eligible.length) };
}

/** D88: of the eligible leaves due before the reference day (no deadline review pending), how many are done. */
export function onTimeCompletion(leaves: LeafRow[], referenceDay: string): OnTime {
  const eligible = leaves.filter((l) => l.status !== 'cancelled');
  const awaitingReview = eligible.filter(reviewPending).length;
  const due = eligible.filter((l) => !reviewPending(l) && l.dueOn < referenceDay);
  if (due.length === 0) return { state: 'nothing_due', awaitingReview };
  const done = due.filter((l) => l.status === 'completed');
  const late = done.filter((l) => l.completedOn !== null && l.completedOn > l.dueOn).length;
  return { state: 'measured', due: due.length, done: done.length, late, percent: percent(done.length, due.length), awaitingReview };
}

/** Today, or the deferral day of a Deferred project, or the closing day of a Closed one. */
export function referenceDay(input: { status: ProjectStatus; today: string; deferredOn: string | null; closedOn: string | null }): string {
  if (input.status === 'deferred') return input.deferredOn ?? input.today;
  if (input.status === 'closed') return input.closedOn ?? input.today;
  return input.today;
}

export function plannedEnd(planned: string | null, today: string): PlannedEnd {
  if (planned === null) return { state: 'none' };
  const days = daysBetween(today, planned);
  return days >= 0 ? { state: 'ahead', days } : { state: 'ended', daysAgo: -days };
}

/** Whole days in the open stage, to today or to the deferral or closure that stopped it, and which of them did. */
function stageDays(startedAt: Date, transitions: TransitionTime[], status: ProjectStatus, today: string): Pick<NonNullable<ProjectMeasures['stage']>, 'days' | 'stopped'> {
  const [period] = clipPeriods([{ startedAt, endedAt: null }], transitions, status);
  return { days: Math.max(0, daysBetween(todayUtc8(startedAt), period.endedOn ?? today)), stopped: period.stopped };
}

/** The UTC+8 calendar day of a timestamptz column, as 'YYYY-MM-DD'. */
const dayUtc8 = (column: string): string => `to_char(${column} AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD')`;

/** One project's task figures as the database counts them (`loadProjectMeasures`). */
interface TaskFigures {
  projectId: string;
  leafCancelled: number;
  leafTotal: number;
  leafDone: number;
  awaitingReview: number;
  due: number;
  dueDone: number;
  late: number;
  overdue: number;
  blocked: number;
  dueSoon: number;
  deadlineReview: boolean;
  nextDue: string | null;
}

/** `taskCompletion`, from the counts. */
function completionOf(t: TaskFigures): Completion {
  if (t.leafTotal === 0) return { state: 'not_measurable', cancelled: t.leafCancelled };
  return { state: 'measurable', done: t.leafDone, total: t.leafTotal, cancelled: t.leafCancelled, percent: percent(t.leafDone, t.leafTotal) };
}

/** `onTimeCompletion`, from the counts. */
function onTimeOf(t: TaskFigures): OnTime {
  if (t.due === 0) return { state: 'nothing_due', awaitingReview: t.awaitingReview };
  return { state: 'measured', due: t.due, done: t.dueDone, late: t.late, percent: percent(t.dueDone, t.due), awaitingReview: t.awaitingReview };
}

/**
 * The measures of each project, keyed by id. A fixed number of queries whatever the number of projects. Pending
 * invitations compare their expiry instant with `now` (the caller's clock; the real time by default).
 */
export async function loadProjectMeasures(
  db: Pool | PoolClient,
  projectIds: string[],
  today: string,
  now: Date = new Date(),
): Promise<Map<string, ProjectMeasures>> {
  const out = new Map<string, ProjectMeasures>();
  if (projectIds.length === 0) return out;
  const ids = [...new Set(projectIds)];

  const projects = (
    await db.query(
      `SELECT p.id, p.status, p.is_parent AS "isParent", to_char(p.planned_end, 'YYYY-MM-DD') AS "plannedEnd",
              (SELECT ${dayUtc8('tr.at')} FROM project_transitions tr WHERE tr.project_id = p.id AND tr.to_status = 'deferred' ORDER BY tr.at DESC, tr.id DESC LIMIT 1) AS "deferredOn",
              (SELECT ${dayUtc8('tr.at')} FROM project_transitions tr WHERE tr.project_id = p.id AND tr.to_status = 'closed' ORDER BY tr.at DESC, tr.id DESC LIMIT 1) AS "closedOn",
              s.stage, s.substage, s.started_at AS "stageStartedAt"
         FROM projects p LEFT JOIN project_stage_periods s ON s.project_id = p.id AND s.ended_at IS NULL
        WHERE p.id = ANY($1::uuid[])`,
      [ids],
    )
  ).rows as Array<{
    id: string; status: ProjectStatus; isParent: boolean; plannedEnd: string | null; deferredOn: string | null; closedOn: string | null;
    stage: string | null; substage: string | null; stageStartedAt: Date | null;
  }>;

  const transitions = (
    await db.query(
      `SELECT project_id AS "projectId", to_status AS "to", at FROM project_transitions WHERE project_id = ANY($1::uuid[]) ORDER BY at, id`,
      [ids],
    )
  ).rows as Array<TransitionTime & { projectId: string }>;

  // The day each project's on-time figure is measured to, and the last day of its "due soon" (its own calendar).
  const calendars = await loadEffectiveMany(db, ids);
  const referenceDays = projects.map((p) => referenceDay({ status: p.status, today, deferredOn: p.deferredOn, closedOn: p.closedOn }));
  const soonEnds = projects.map((p) => dueSoonEnd(today, (calendars.get(p.id) as Effective).cal));

  // The task figures, counted in the database (a parent's leadership may read 150,000 copies; D144): the same rules as
  // `taskCompletion`, `onTimeCompletion` and `taskIndicators`. A leaf has no live subtask (Deleted and uncleaned held
  // subtasks do not count; a subtask is always in its parent's project); a deadline review is pending on a task that is
  // not finished. Written as a join, not a per-row subquery: the planner's estimate for the subquery was high enough to
  // compile the query (JIT), which alone took about 3 s.
  const taskFigures = (
    await db.query(
      `WITH p AS (SELECT * FROM unnest($1::uuid[], $2::date[], $3::date[]) AS p(id, ref, soon)),
            parents AS (SELECT DISTINCT c.parent_id AS id FROM tasks c
                         WHERE c.project_id = ANY($1::uuid[]) AND c.parent_id IS NOT NULL AND ${liveRecordSql('c')}),
            t AS (SELECT t.project_id, t.status, t.due_on, (t.completed_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS done_on,
                         t.status NOT IN ('completed', 'cancelled') AS open,
                         t.status NOT IN ('completed', 'cancelled') AND t.deadline_review_required AS review,
                         parents.id IS NULL AS leaf
                    FROM tasks t LEFT JOIN parents ON parents.id = t.id
                   WHERE t.project_id = ANY($1::uuid[]) AND ${liveRecordSql('t')})
       SELECT p.id AS "projectId",
              count(*) FILTER (WHERE t.leaf AND t.status = 'cancelled')::int AS "leafCancelled",
              count(*) FILTER (WHERE t.leaf AND t.status <> 'cancelled')::int AS "leafTotal",
              count(*) FILTER (WHERE t.leaf AND t.status = 'completed')::int AS "leafDone",
              count(*) FILTER (WHERE t.leaf AND t.review)::int AS "awaitingReview",
              count(*) FILTER (WHERE t.leaf AND t.status <> 'cancelled' AND NOT t.review AND t.due_on < p.ref)::int AS "due",
              count(*) FILTER (WHERE t.leaf AND t.status = 'completed' AND t.due_on < p.ref)::int AS "dueDone",
              count(*) FILTER (WHERE t.leaf AND t.status = 'completed' AND t.due_on < p.ref AND t.done_on > t.due_on)::int AS "late",
              count(*) FILTER (WHERE t.open AND NOT t.review AND t.due_on < $4::date)::int AS overdue,
              count(*) FILTER (WHERE t.status = 'blocked')::int AS blocked,
              count(*) FILTER (WHERE t.open AND t.due_on >= $4::date AND t.due_on <= p.soon)::int AS "dueSoon",
              coalesce(bool_or(t.review), false) AS "deadlineReview",
              to_char(min(t.due_on) FILTER (WHERE t.open AND t.due_on >= $4::date), 'YYYY-MM-DD') AS "nextDue"
         FROM p LEFT JOIN t ON t.project_id = p.id
        GROUP BY p.id`,
      [projects.map((p) => p.id), referenceDays, soonEnds, today],
    )
  ).rows as TaskFigures[];

  const questions = (
    await db.query(
      `SELECT q.project_id AS "projectId", count(*) FILTER (WHERE q.status = 'open')::int AS open,
              count(*) FILTER (WHERE q.status = 'answered')::int AS answered
         FROM questions q WHERE q.project_id = ANY($1::uuid[]) AND ${liveRecordSql('q')} GROUP BY q.project_id`,
      [ids],
    )
  ).rows as Array<{ projectId: string; open: number; answered: number }>;

  const risks = (
    await db.query(
      `SELECT r.project_id AS "projectId",
              count(*) FILTER (WHERE r.status IN ('open', 'mitigating') AND r.severity = 'low')::int AS low,
              count(*) FILTER (WHERE r.status IN ('open', 'mitigating') AND r.severity = 'medium')::int AS medium,
              count(*) FILTER (WHERE r.status IN ('open', 'mitigating') AND r.severity = 'high')::int AS high,
              count(*) FILTER (WHERE r.status IN ('open', 'mitigating') AND r.severity = 'critical')::int AS critical,
              count(*) FILTER (WHERE r.status IN ('open', 'mitigating', 'accepted') AND r.review_on < $2::date)::int AS "overdueReviews",
              to_char(min(r.review_on) FILTER (WHERE r.status IN ('open', 'mitigating', 'accepted') AND r.review_on >= $2::date), 'YYYY-MM-DD') AS "nextReview"
         FROM risks r WHERE r.project_id = ANY($1::uuid[]) AND ${liveRecordSql('r')} GROUP BY r.project_id`,
      [ids, today],
    )
  ).rows as Array<{ projectId: string; overdueReviews: number; nextReview: string | null } & Record<Severity, number>>;

  const memberships = (
    await db.query(
      `SELECT m.project_id AS "projectId", m.user_id AS "userId", m.role, to_char(m.starts_on, 'YYYY-MM-DD') AS "startsOn",
              to_char(m.expires_on, 'YYYY-MM-DD') AS "expiresOn", m.revoked_at AS "revokedAt", m.held_at AS "heldAt", m.restored_at AS "restoredAt"
         FROM memberships m WHERE m.project_id = ANY($1::uuid[])`,
      [ids],
    )
  ).rows as Array<MembershipRow & { projectId: string }>;

  const invitations = (
    await db.query(
      `SELECT project_id AS "projectId", count(*)::int AS n FROM invitations
        WHERE project_id = ANY($1::uuid[]) AND status = 'invited' AND expires_at > $2 GROUP BY project_id`,
      [ids, now],
    )
  ).rows as Array<{ projectId: string; n: number }>;

  const escalations = await escalationFlagsFor(db, ids, today);

  const group = <T extends { projectId: string }>(rows: T[]): Map<string, T[]> => {
    const m = new Map<string, T[]>();
    for (const r of rows) {
      const list = m.get(r.projectId);
      if (list) list.push(r);
      else m.set(r.projectId, [r]);
    }
    return m;
  };
  const figuresBy = new Map(taskFigures.map((f) => [f.projectId, f]));
  const transitionsBy = group(transitions);
  const membersBy = group(memberships);
  const escalationsBy = group(escalations);
  const questionsBy = new Map(questions.map((q) => [q.projectId, q]));
  const risksBy = new Map(risks.map((r) => [r.projectId, r]));
  const invitationsBy = new Map(invitations.map((i) => [i.projectId, i.n]));

  for (const [i, p] of projects.entries()) {
    const t = figuresBy.get(p.id) as TaskFigures;
    const r = risksBy.get(p.id);
    const bySeverity: Record<Severity, number> = { low: r?.low ?? 0, medium: r?.medium ?? 0, high: r?.high ?? 0, critical: r?.critical ?? 0 };
    const escalationsOpen = escalationsBy.get(p.id)?.length ?? 0;
    out.set(p.id, {
      projectId: p.id,
      completion: completionOf(t),
      onTime: onTimeOf(t),
      overdue: t.overdue,
      blocked: t.blocked,
      dueSoon: t.dueSoon,
      stage: p.stage === null ? null : { stage: p.stage, substage: p.substage, ...stageDays(p.stageStartedAt as Date, transitionsBy.get(p.id) ?? [], p.status, today) },
      plannedEnd: plannedEnd(p.plannedEnd, today),
      questions: { open: questionsBy.get(p.id)?.open ?? 0, answered: questionsBy.get(p.id)?.answered ?? 0 },
      risks: { bySeverity, significant: bySeverity.high + bySeverity.critical, overdueReviews: r?.overdueReviews ?? 0 },
      flags: {
        // As the project context decides it: an Active project whose required roles are not all Active today.
        missingRole: p.status === 'active' && !requiredRolesCheck(membersBy.get(p.id) ?? [], today, 'active', { parent: p.isParent }).ok,
        noIndependentEscalation: escalationsOpen > 0,
        deadlineReview: t.deadlineReview,
        escalationsOpen,
      },
      pendingInvitations: invitationsBy.get(p.id) ?? 0,
      nextTaskDue: t.nextDue,
      nextRiskReview: r?.nextReview ?? null,
    });
  }
  return out;
}
