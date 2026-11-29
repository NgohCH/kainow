// The schedule reply (11a.4, D145, spec §5, §6, §8 and §10): forecasts, slack and critical marks for one project, worked
// out on request and cached per project, schedule version and day (UTC+8). Forecasts are never stored as dates and never
// replace approved dates: nothing here writes.
import { ConflictException, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import type { AuthUser } from '../auth/tokens';
import { shown } from '../dashboards/shown';
import { type StagePeriod, loadStagePeriods } from '../dashboards/timeline.service';
import { PG_POOL } from '../db/database.module';
import { liveRecordSql } from '../history/deleted-sql';
import { loadEffective } from '../notifications/settings';
import { ProjectAccess, canReadContent } from '../projects/access.service';
import type { ProjectStatus } from '../projects/matrix';
import type { TaskStatus } from '../records/tasks';
import { type ProjectForecast, type ScheduleLink, type ScheduleTask, forecastProject } from './forecast';

/** At most this many calculations are kept, in one process-wide Map; the oldest goes first. */
export const SCHEDULE_CACHE_SIZE = 200;
export const PARENT_USES_SUMMARY = 'A parent project shows one summary row per sub-project, not a schedule of tasks.';
export const SCHEDULE_NEEDS_CONTENT = "Only people with a role in this project, or an Audit or Oversight grant on it, can see its schedule.";

/** Who is offered Reschedule (spec §7), on an Active project only. */
export const RESCHEDULERS: readonly string[] = ['pm', 'deputy_pm', 'owner', 'sponsor'];

/**
 * Whether an open task's forecast differs from its approved dates: the finish from the due date, or, for a task with a
 * planned start, the start from it. The one rule for the schedule's `rescheduleCount` and the Reschedule preview.
 */
export const differsFromApproved = (
  task: { status: TaskStatus; plannedStart: string | null; dueOn: string },
  f: { forecastStart: string; forecastFinish: string },
): boolean =>
  task.status !== 'completed' && task.status !== 'cancelled' &&
  (f.forecastFinish !== task.dueOn || (task.plannedStart !== null && f.forecastStart !== task.plannedStart));

export type StartLinkState = 'open' | 'completed' | 'cancelled' | 'deleted';

/** A task the reader may see, read fresh on every request (titles, assignees and masking are never cached). */
export interface ScheduleRowFacts {
  id: string;
  /** Null when the parent is not a row (Cancelled, or held for review and not yet cleaned). */
  parentId: string | null;
  depth: number;
  title: string;
  assignee: { id: string; name: string } | null;
  status: TaskStatus;
  plannedStart: string | null;
  dueOn: string;
  completedOn: string | null;
  ownDates: boolean;
  sharedItemId: string | null;
  /** What it starts after, as every reader may see it: a task held and not yet cleaned is never listed. */
  startsAfter: { id: string; state: StartLinkState }[];
}

export interface ScheduleRow extends ScheduleRowFacts {
  noStartDate: boolean;
  forecastStart: string;
  forecastFinish: string;
  lateDays: number;
  slack: number | null;
  critical: boolean;
  warnings: { kind: 'starts_before'; afterId: string }[];
  pushedBy: string | null;
}

export interface ScheduleReply {
  today: string;
  plannedEnd: string | null;
  forecastFinish: string | null;
  /** False while the project holds a task under review and not yet cleaned (plan call 8): no slack, no critical marks. */
  criticalShown: boolean;
  stagePeriods: StagePeriod[];
  rows: ScheduleRow[];
  summary: { lateCount: number; criticalCount: number; warningCount: number };
  mayReschedule: boolean;
  /** Open tasks whose forecast differs from their approved dates. */
  rescheduleCount: number;
}

interface StoredLink extends ScheduleLink {
  /** The task it starts after is Deleted. */
  deleted: boolean;
  /** The task it starts after is not held in a case that is not yet cleaned. */
  unheld: boolean;
}

/** What is cached: the calculation only. */
interface Calculation {
  /** Some non-deleted task is held and not yet cleaned. */
  hidden: boolean;
  /** Per task over the tasks the reader may see; forecastFinish over every task (plan call 8). */
  forecast: ProjectForecast;
  links: StoredLink[];
}

interface TaskRow {
  id: string;
  parentId: string | null;
  depth: number;
  title: string;
  assigneeId: string | null;
  assigneeName: string | null;
  status: TaskStatus;
  plannedStart: string | null;
  dueOn: string;
  completedOn: string | null;
  ownDates: boolean;
  sharedItemId: string | null;
  live: boolean;
}

const CACHE = new Map<string, Calculation>();
let calculations = 0;
/** How many calculations this process has made (for tests: a cached reply makes none). */
export const scheduleCalculations = (): number => calculations;

function remember(key: string, value: Calculation): void {
  CACHE.delete(key);
  while (CACHE.size >= SCHEDULE_CACHE_SIZE) CACHE.delete(CACHE.keys().next().value as string);
  CACHE.set(key, value);
}

const VERSION_SQL = `SELECT schedule_version::text AS version, to_char(planned_end, 'YYYY-MM-DD') AS "plannedEnd", status FROM projects WHERE id = $1`;

/** Every non-deleted task of the project (Cancelled and held ones included, each marked); titles through `shown()`. */
const TASKS_SQL = `SELECT t.id, t.parent_id AS "parentId", t.depth, ${shown('t', 'task', 'title')} AS title,
        t.assignee_id AS "assigneeId", u.display_name AS "assigneeName", t.status,
        to_char(t.planned_start, 'YYYY-MM-DD') AS "plannedStart", to_char(t.due_on, 'YYYY-MM-DD') AS "dueOn",
        to_char((t.completed_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date, 'YYYY-MM-DD') AS "completedOn",
        t.own_dates AS "ownDates", t.shared_item_id AS "sharedItemId", ${liveRecordSql('t')} AS live
   FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id
  WHERE t.project_id = $1 AND t.deleted_at IS NULL
  ORDER BY t.due_on, t.authorised_at, t.id`;

/** The links of the project's non-deleted tasks, in the order the task page lists them. */
const LINKS_SQL = `SELECT l.task_id AS "taskId", l.after_task_id AS "afterId", a.deleted_at IS NOT NULL AS deleted,
        (a.held_case_id IS NULL OR EXISTS (SELECT 1 FROM quarantine_cases q WHERE q.id = a.held_case_id AND q.state = 'cleaned')) AS unheld
   FROM task_start_links l JOIN tasks a ON a.id = l.after_task_id JOIN tasks x ON x.id = l.task_id
  WHERE l.project_id = $1 AND x.deleted_at IS NULL
  ORDER BY l.added_at, a.due_on, a.id`;

const scheduleTask = (t: TaskRow): ScheduleTask => ({
  id: t.id,
  status: t.status,
  plannedStart: t.plannedStart,
  dueOn: t.dueOn,
  completedOn: t.status === 'completed' ? t.completedOn : null,
});

/** Parents first, each followed by its subtasks (in the given order), so the List reads as the task tree. */
function treeOrder<T extends { id: string; parentId: string | null }>(rows: T[]): T[] {
  const children = new Map<string, T[]>();
  for (const r of rows) if (r.parentId !== null) children.set(r.parentId, [...(children.get(r.parentId) ?? []), r]);
  const out: T[] = [];
  const visit = (r: T): void => {
    out.push(r);
    for (const c of children.get(r.id) ?? []) visit(c);
  };
  for (const r of rows) if (r.parentId === null) visit(r);
  return out;
}

@Injectable()
export class ForecastService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly access: ProjectAccess,
  ) {}

  /** In one snapshot, so the version, the rows and the calculation always agree. */
  private async snapshot<T>(work: (c: PoolClient) => Promise<T>): Promise<T> {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const out = await work(c);
      await c.query('COMMIT');
      return out;
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
  }

  private async calculate(c: PoolClient, projectId: string, today: string, tasks: TaskRow[]): Promise<Calculation> {
    const links = (await c.query<StoredLink>(LINKS_SQL, [projectId])).rows;
    const calendar = (await loadEffective(c, projectId)).cal;
    calculations += 1;
    const kept = links.filter((l) => !l.deleted);
    const visible = tasks.filter((t) => t.live);
    const hidden = visible.length !== tasks.length;
    const forecast = forecastProject({ tasks: visible.map(scheduleTask), links: kept, calendar, today });
    if (hidden) forecast.forecastFinish = forecastProject({ tasks: tasks.map(scheduleTask), links: kept, calendar, today }).forecastFinish;
    return { hidden, forecast, links };
  }

  private async load(c: PoolClient, projectId: string, today: string, version: string): Promise<{ calc: Calculation; tasks: TaskRow[] }> {
    const tasks = (await c.query<TaskRow>(TASKS_SQL, [projectId])).rows;
    const key = `${projectId}:${version}:${today}`;
    let calc = CACHE.get(key);
    if (!calc) {
      calc = await this.calculate(c, projectId, today, tasks);
      remember(key, calc);
    }
    return { calc, tasks };
  }

  /** The visible rows with their links, from the fresh task list and the cached links. */
  private facts(tasks: TaskRow[], links: StoredLink[]): ScheduleRowFacts[] {
    const live = new Map(tasks.filter((t) => t.live).map((t) => [t.id, t]));
    const rows = tasks.filter((t) => t.live && t.status !== 'cancelled');
    const isRow = new Set(rows.map((t) => t.id));
    const after = new Map<string, { id: string; state: StartLinkState }[]>();
    for (const l of links) {
      if (!isRow.has(l.taskId)) continue;
      let state: StartLinkState;
      if (l.deleted) {
        if (!l.unheld) continue;
        state = 'deleted';
      } else {
        const target = live.get(l.afterId);
        if (!target) continue; // held and not yet cleaned
        state = target.status === 'completed' || target.status === 'cancelled' ? target.status : 'open';
      }
      after.set(l.taskId, [...(after.get(l.taskId) ?? []), { id: l.afterId, state }]);
    }
    return treeOrder(
      rows.map((t) => ({
        id: t.id,
        parentId: t.parentId !== null && isRow.has(t.parentId) ? t.parentId : null,
        depth: t.depth,
        title: t.title,
        assignee: t.assigneeId === null ? null : { id: t.assigneeId, name: t.assigneeName ?? '' },
        status: t.status,
        plannedStart: t.plannedStart,
        dueOn: t.dueOn,
        completedOn: t.status === 'completed' ? t.completedOn : null,
        ownDates: t.ownDates,
        sharedItemId: t.sharedItemId,
        startsAfter: after.get(t.id) ?? [],
      })),
    );
  }

  /**
   * The project's forecast (cached by `${id}:${version}:${today}`), whether it holds a task the reader may not see, and
   * the rows the reader may see, read fresh.
   */
  async forProject(projectId: string, today: string): Promise<{ forecast: ProjectForecast; hidden: boolean; rows: ScheduleRowFacts[] }> {
    return this.snapshot(async (c) => {
      const { version } = (await c.query(VERSION_SQL, [projectId])).rows[0];
      const { calc, tasks } = await this.load(c, projectId, today, version);
      return { forecast: calc.forecast, hidden: calc.hidden, rows: this.facts(tasks, calc.links) };
    });
  }

  /** The project's forecast finish only (the Overview): one query when the calculation is cached. */
  async finishFor(projectId: string, today: string): Promise<string | null> {
    const { version } = (await this.pool.query(VERSION_SQL, [projectId])).rows[0];
    const cached = CACHE.get(`${projectId}:${version}:${today}`);
    if (cached) return cached.forecast.forecastFinish;
    return (await this.forProject(projectId, today)).forecast.forecastFinish;
  }

  /** `GET /projects/:id/schedule`. */
  async schedule(user: AuthUser, projectId: string): Promise<ScheduleReply> {
    const ctx = await this.access.context(user, projectId);
    if (!canReadContent(ctx)) throw new ForbiddenException(SCHEDULE_NEEDS_CONTENT);
    this.access.allow(ctx, 'project.view');
    if (ctx.project.isParent === true) throw new ConflictException(PARENT_USES_SUMMARY);
    const today = ctx.today;
    const { project, calc, rows, stagePeriods } = await this.snapshot(async (c) => {
      const p = (await c.query<{ version: string; plannedEnd: string | null; status: ProjectStatus }>(VERSION_SQL, [projectId])).rows[0];
      const { calc: k, tasks } = await this.load(c, projectId, today, p.version);
      return { project: p, calc: k, rows: this.facts(tasks, k.links), stagePeriods: await loadStagePeriods(c, projectId, p.status) };
    });
    const criticalShown = !calc.hidden;
    const out: ScheduleRow[] = [];
    let lateCount = 0;
    let criticalCount = 0;
    let warningCount = 0;
    let rescheduleCount = 0;
    for (const r of rows) {
      const f = calc.forecast.tasks.get(r.id);
      if (!f) continue; // not in the calculation (cannot happen within one snapshot)
      const open = r.status !== 'completed';
      const critical = criticalShown && f.critical;
      const warnings = f.startsBeforeWarnings.map((afterId) => ({ kind: 'starts_before' as const, afterId }));
      if (open && f.lateDays > 0) lateCount += 1;
      if (critical) criticalCount += 1;
      warningCount += warnings.length;
      if (differsFromApproved(r, f)) rescheduleCount += 1;
      out.push({
        ...r,
        noStartDate: f.noStartDate,
        forecastStart: f.forecastStart,
        forecastFinish: f.forecastFinish,
        lateDays: f.lateDays,
        slack: criticalShown ? f.slack : null,
        critical,
        warnings,
        pushedBy: f.pushedBy,
      });
    }
    return {
      today,
      plannedEnd: project.plannedEnd,
      forecastFinish: calc.forecast.forecastFinish,
      criticalShown,
      stagePeriods,
      rows: out,
      summary: { lateCount, criticalCount, warningCount },
      mayReschedule: ctx.project.status === 'active' && ctx.roles.some((role) => RESCHEDULERS.includes(role)),
      rescheduleCount,
    };
  }
}
