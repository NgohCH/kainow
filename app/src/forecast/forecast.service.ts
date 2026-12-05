// The schedule reply (11a.4, D145, spec §5, §6, §8 and §10): forecasts, slack and critical marks for one project, worked
// out on request and cached per project, schedule version and day (UTC+8). Forecasts are never stored as dates and never
// replace approved dates: nothing here writes.
import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { CLOCK, type AuthUser, type Clock } from '../auth/tokens';
import { shown } from '../dashboards/shown';
import { type StagePeriod, loadStagePeriods } from '../dashboards/timeline.service';
import { PG_POOL } from '../db/database.module';
import { liveRecordSql } from '../history/deleted-sql';
import { type Calendar, workingDaysBetween } from '../notifications/calendar';
import { type Effective, loadEffective, loadEffectiveMany } from '../notifications/settings';
import { NOT_FOUND, ProjectAccess, canReadContent } from '../projects/access.service';
import type { ProjectStatus } from '../projects/matrix';
import { pageOf, parseViewQuery, sortSubProjects } from '../projects/parent-views';
import { loadSubProjectFacts, parentReader } from '../projects/parent-views.service';
import type { TaskStatus } from '../records/tasks';
import { HELD_TEXT, SHARED_ITEM_ORDER, textHeldSql } from '../shared-items/fan-out';
import { type ProjectForecast, type ScheduleLink, type ScheduleTask, forecastProject } from './forecast';
import { type PersonMark, personSql, rowMark } from '../people/person-sql';

/** At most this many calculations are kept, in one process-wide Map; the oldest goes first. */
export const SCHEDULE_CACHE_SIZE = 1000;
export const SCHEDULE_NEEDS_CONTENT = "Only people with a role in this project, or an Audit or Oversight grant on it, can see its schedule.";

/** The sub-projects whose forecasts are worked out (plan call 10): a Draft, Deferred or Closed one has none. */
export const FORECAST_STATES: readonly ProjectStatus[] = ['planned', 'active'];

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
  assignee: ({ id: string; name: string } & PersonMark) | null;
  status: TaskStatus;
  plannedStart: string | null;
  dueOn: string;
  completedOn: string | null;
  ownDates: boolean;
  sharedItemId: string | null;
  /** A milestone marks a moment, not a stretch of work (D159). */
  isMilestone: boolean;
  /** Hours estimated for the task, as a number; null when it has no estimate (D160). */
  effortHours: number | null;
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
  /** Working days past the due date (by the project's calendar) for an open task due before today; 0 otherwise. */
  overdueDays: number;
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

/** One sub-project's summary row on its parent's schedule (spec §9). */
export interface ParentScheduleRow {
  id: string;
  name: string;
  status: ProjectStatus;
  /** The earliest of each live, non-Cancelled task's planned start, or its due date when it has none. */
  earliestStart: string | null;
  /** The latest due date of its live tasks not Cancelled. */
  latestDue: string | null;
  /** The grid's progress (shared copies Completed among those not Cancelled); 0 when there are none to count. */
  percentDone: number;
  /** Null for a sub-project that is not Planned or Active, or that has no open task. */
  forecastFinish: string | null;
  /** Working days the forecast finish is past the parent's planned end, by the parent's calendar (0 if not, or no end). */
  lateDays: number;
  /** Its forecast finish is the parent's (every tie is marked). */
  finishesLast: boolean;
}

export interface ParentScheduleReply {
  today: string;
  plannedEnd: string | null;
  /** The latest forecast finish of its Planned and Active sub-projects. */
  forecastFinish: string | null;
  page: number;
  pages: number;
  /** Sub-projects in the chosen states. */
  total: number;
  rows: ParentScheduleRow[];
}

/** A row expanded (spec §9): the sub-project's shared copies with their forecasts; its local items counted only. */
export interface SubProjectScheduleReply {
  sharedItems: { sharedItemId: string; title: string; plannedStart: string | null; dueOn: string; forecastFinish: string | null; lateDays: number; ownDates: boolean }[];
  localCount: number;
  localLate: number;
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

/** A task as the calculation reads it (`live`: it passes `liveRecordSql`). */
export interface TaskRow {
  id: string;
  parentId: string | null;
  depth: number;
  title: string;
  assigneeId: string | null;
  assigneeName: string | null;
  assigneeOutside: boolean | null;
  assigneeOutsideDomain: string | null;
  status: TaskStatus;
  plannedStart: string | null;
  dueOn: string;
  completedOn: string | null;
  ownDates: boolean;
  sharedItemId: string | null;
  isMilestone: boolean;
  effortHours: number | null;
  live: boolean;
}

const CACHE = new Map<string, Calculation>();
let calculations = 0;
/** How many calculations this process has made (for tests: a cached reply makes none). */
export const scheduleCalculations = (): number => calculations;

let cacheSize = SCHEDULE_CACHE_SIZE;
/** For tests: how many calculations the cache keeps (oldest dropped first); returns the previous size. */
export function setScheduleCacheSize(n: number): number {
  const was = cacheSize;
  cacheSize = n;
  while (CACHE.size > cacheSize) CACHE.delete(CACHE.keys().next().value as string);
  return was;
}

function remember(key: string, value: Calculation): void {
  CACHE.delete(key);
  while (CACHE.size >= cacheSize) CACHE.delete(CACHE.keys().next().value as string);
  CACHE.set(key, value);
}

const VERSION_SQL = `SELECT schedule_version::text AS version, to_char(planned_end, 'YYYY-MM-DD') AS "plannedEnd", status FROM projects WHERE id = $1`;

/** Every non-deleted task of the project (Cancelled and held ones included, each marked); titles through `shown()`. */
const tasksSql = (where: string): string => `SELECT t.project_id AS "projectId", t.id, t.parent_id AS "parentId", t.depth, ${shown('t', 'task', 'title')} AS title,
        t.assignee_id AS "assigneeId", u.display_name AS "assigneeName", ${personSql('u', 'assignee')}, t.status,
        to_char(t.planned_start, 'YYYY-MM-DD') AS "plannedStart", to_char(t.due_on, 'YYYY-MM-DD') AS "dueOn",
        to_char((t.completed_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date, 'YYYY-MM-DD') AS "completedOn",
        t.own_dates AS "ownDates", t.shared_item_id AS "sharedItemId", t.is_milestone AS "isMilestone", t.effort_hours::float8 AS "effortHours", ${liveRecordSql('t')} AS live
   FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id
  WHERE ${where} AND t.deleted_at IS NULL
  ORDER BY t.due_on, t.authorised_at, t.id`;
const TASKS_SQL = tasksSql('t.project_id = $1');
/** The same for many projects in one query (a parent's sub-projects). */
const TASKS_MANY_SQL = tasksSql('t.project_id = ANY($1::uuid[])');

/** The links of the project's non-deleted tasks, in the order the task page lists them. */
const linksSql = (where: string): string => `SELECT l.project_id AS "projectId", l.task_id AS "taskId", l.after_task_id AS "afterId", a.deleted_at IS NOT NULL AS deleted,
        (a.held_case_id IS NULL OR EXISTS (SELECT 1 FROM quarantine_cases q WHERE q.id = a.held_case_id AND q.state = 'cleaned')) AS unheld
   FROM task_start_links l JOIN tasks a ON a.id = l.after_task_id JOIN tasks x ON x.id = l.task_id
  WHERE ${where} AND x.deleted_at IS NULL
  ORDER BY l.added_at, a.due_on, a.id`;
const LINKS_SQL = linksSql('l.project_id = $1');
const LINKS_MANY_SQL = linksSql('l.project_id = ANY($1::uuid[])');
const VERSIONS_SQL = `SELECT id, schedule_version::text AS version FROM projects WHERE id = ANY($1::uuid[])`;

const later = (a: string | null, b: string | null): string | null => (a === null ? b : b === null ? a : a >= b ? a : b);
const earlier = (a: string | null, b: string | null): string | null => (a === null ? b : b === null ? a : a <= b ? a : b);

/** What one sub-project's tasks give its summary row (live tasks not Cancelled only). */
function datesOf(tasks: TaskRow[]): { earliestStart: string | null; latestDue: string | null } {
  let earliestStart: string | null = null;
  let latestDue: string | null = null;
  for (const t of tasks) {
    if (!t.live || t.status === 'cancelled') continue;
    earliestStart = earlier(earliestStart, t.plannedStart ?? t.dueOn);
    latestDue = later(latestDue, t.dueOn);
  }
  return { earliestStart, latestDue };
}

/** One project's tasks and, when worked out, its calculation. */
export interface ProjectSchedule {
  tasks: TaskRow[];
  /** Null for a project not calculated (a sub-project that is not Planned or Active). */
  forecast: ProjectForecast | null;
  hidden: boolean;
}

const scheduleTask = (t: TaskRow): ScheduleTask => ({
  id: t.id,
  status: t.status,
  plannedStart: t.plannedStart,
  dueOn: t.dueOn,
  completedOn: t.status === 'completed' ? t.completedOn : null,
  isMilestone: t.isMilestone,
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
    @Inject(CLOCK) private readonly now: Clock,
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
    return this.compute(tasks, links, (await loadEffective(c, projectId)).cal, today);
  }

  /** The calculation itself, from rows already read. */
  private compute(tasks: TaskRow[], links: StoredLink[], calendar: Calendar, today: string): Calculation {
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

  /**
   * Many projects at once in a fixed number of queries, whatever their number (a parent's sub-projects): their versions,
   * every task, and for those not cached, every link and calendar. Only `calculate` ids are worked out, each through the
   * cache as `load` does.
   */
  private async loadMany(c: PoolClient, ids: string[], calculate: ReadonlySet<string>, today: string): Promise<Map<string, ProjectSchedule>> {
    const out = new Map<string, ProjectSchedule>();
    if (ids.length === 0) return out;
    const versions = new Map((await c.query<{ id: string; version: string }>(VERSIONS_SQL, [ids])).rows.map((r) => [r.id, r.version]));
    const tasks = new Map<string, TaskRow[]>(ids.map((id) => [id, []]));
    for (const t of (await c.query<TaskRow & { projectId: string }>(TASKS_MANY_SQL, [ids])).rows) {
      const { projectId, ...row } = t;
      tasks.get(projectId)?.push(row);
    }
    const key = (id: string) => `${id}:${versions.get(id)}:${today}`;
    // Each result is kept here for this call: a call may work out more projects than the cache holds, so one written
    // earlier in the call may already be gone from it.
    const calcs = new Map<string, Calculation>();
    for (const id of ids) {
      const cached = calculate.has(id) ? CACHE.get(key(id)) : undefined;
      if (cached) calcs.set(id, cached);
    }
    const misses = ids.filter((id) => calculate.has(id) && !calcs.has(id));
    if (misses.length > 0) {
      const links = new Map<string, StoredLink[]>(misses.map((id) => [id, []]));
      for (const l of (await c.query<StoredLink & { projectId: string }>(LINKS_MANY_SQL, [misses])).rows) {
        const { projectId, ...link } = l;
        links.get(projectId)?.push(link);
      }
      const calendars = await loadEffectiveMany(c, misses);
      for (const id of misses) {
        const calc = this.compute(tasks.get(id) as TaskRow[], links.get(id) as StoredLink[], (calendars.get(id) as Effective).cal, today);
        calcs.set(id, calc);
        remember(key(id), calc);
      }
    }
    for (const id of ids) {
      const calc = calcs.get(id) ?? null;
      out.set(id, { tasks: tasks.get(id) as TaskRow[], forecast: calc?.forecast ?? null, hidden: calc?.hidden ?? false });
    }
    return out;
  }

  /** `loadMany` in its own snapshot (Reschedule on a parent). */
  async forProjects(ids: string[], calculate: ReadonlySet<string>, today: string): Promise<Map<string, ProjectSchedule>> {
    return this.snapshot((c) => this.loadMany(c, ids, calculate, today));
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
        assignee: t.assigneeId === null ? null : { id: t.assigneeId, name: t.assigneeName ?? '', ...rowMark(t, 'assignee') },
        status: t.status,
        plannedStart: t.plannedStart,
        dueOn: t.dueOn,
        completedOn: t.status === 'completed' ? t.completedOn : null,
        ownDates: t.ownDates,
        sharedItemId: t.sharedItemId,
        isMilestone: t.isMilestone,
        effortHours: t.effortHours === null || t.effortHours === undefined ? null : Number(t.effortHours),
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

  /**
   * `GET /projects/:id/schedule` on a parent (spec §9): one row per sub-project in the chosen states, sorted and paged as
   * the grid (`?page=&sort=&dir=&states=`). Every Planned or Active sub-project is worked out, through the cache, so the
   * parent's forecast and "Finishes last" cover them all, not the page only.
   */
  private async parentSchedule(parentId: string, today: string, query: unknown): Promise<ParentScheduleReply> {
    const q = parseViewQuery(query);
    const facts = await loadSubProjectFacts(this.pool, parentId, this.now());
    const calculate = new Set(facts.filter((s) => FORECAST_STATES.includes(s.state)).map((s) => s.id));
    const { parent, calendar, schedules } = await this.snapshot(async (c) => {
      const p = (await c.query<{ plannedEnd: string | null }>(VERSION_SQL, [parentId])).rows[0];
      return { parent: p, calendar: (await loadEffective(c, parentId)).cal, schedules: await this.loadMany(c, facts.map((s) => s.id), calculate, today) };
    });
    let finish: string | null = null;
    for (const id of calculate) finish = later(finish, schedules.get(id)?.forecast?.forecastFinish ?? null);
    const chosen = facts.filter((s) => q.states.includes(s.state));
    const shown = pageOf(sortSubProjects(chosen, q.sort, q.dir), q.page);
    const lateBy = (end: string | null): number =>
      parent.plannedEnd === null || end === null ? 0 : Math.max(0, workingDaysBetween(calendar, parent.plannedEnd, end));
    return {
      today,
      plannedEnd: parent.plannedEnd,
      forecastFinish: finish,
      page: shown.page,
      pages: shown.pages,
      total: chosen.length,
      rows: shown.items.map((s) => {
        const sch = schedules.get(s.id) as ProjectSchedule;
        const end = sch.forecast?.forecastFinish ?? null;
        return {
          id: s.id,
          name: s.name,
          status: s.state,
          ...datesOf(sch.tasks),
          percentDone: s.progress ?? 0,
          forecastFinish: end,
          lateDays: lateBy(end),
          finishesLast: end !== null && end === finish,
        };
      }),
    };
  }

  /**
   * `GET /projects/:id/schedule/sub-projects/:subId` (spec §9): the sub-project's shared copies that every reader may see,
   * titled as the parent's item is shown, with their forecasts; its local items counted, never named. Read by the parent
   * views' readers.
   */
  async subProjectSchedule(user: AuthUser, parentId: string, subId: string): Promise<SubProjectScheduleReply> {
    const ctx = parentReader(await this.access.context(user, parentId));
    const sub = (await this.pool.query<{ status: ProjectStatus }>(`SELECT status FROM projects WHERE id::text = $1 AND parent_id = $2`, [subId.toLowerCase(), parentId])).rows[0];
    if (!sub) throw new NotFoundException(NOT_FOUND);
    const calculate = new Set(FORECAST_STATES.includes(sub.status) ? [subId.toLowerCase()] : []);
    const { sch, items } = await this.snapshot(async (c) => {
      const s = (await this.loadMany(c, [subId.toLowerCase()], calculate, ctx.today)).get(subId.toLowerCase()) as ProjectSchedule;
      const ids = [...new Set(s.tasks.flatMap((t) => (t.sharedItemId ? [t.sharedItemId] : [])))];
      const titles = (
        await c.query<{ id: string; title: string }>(
          `SELECT s.id, CASE WHEN ${textHeldSql('s')} THEN '${HELD_TEXT}' ELSE s.title END AS title
             FROM shared_items s LEFT JOIN project_stages st ON st.id = s.stage_id
            WHERE s.id = ANY($1::uuid[]) AND s.parent_id = $2 ORDER BY ${SHARED_ITEM_ORDER}`,
          [ids, parentId],
        )
      ).rows;
      return { sch: s, items: titles };
    });
    const rows = sch.tasks.filter((t) => t.live && t.status !== 'cancelled');
    const copies = new Map(rows.filter((t) => t.sharedItemId !== null).map((t) => [t.sharedItemId as string, t]));
    const local = rows.filter((t) => t.sharedItemId === null);
    const forecastOf = (id: string) => sch.forecast?.tasks.get(id) ?? null;
    return {
      sharedItems: items.flatMap((i) => {
        const copy = copies.get(i.id);
        if (!copy) return [];
        const f = forecastOf(copy.id);
        return [{
          sharedItemId: i.id, title: i.title, plannedStart: copy.plannedStart, dueOn: copy.dueOn,
          forecastFinish: f?.forecastFinish ?? null, lateDays: f?.lateDays ?? 0, ownDates: copy.ownDates,
        }];
      }),
      localCount: local.length,
      localLate: local.filter((t) => t.status !== 'completed' && (forecastOf(t.id)?.lateDays ?? 0) > 0).length,
    };
  }

  /** `GET /projects/:id/schedule`: a project's tasks; on a parent, one summary row per sub-project (the parent views' gate). */
  async schedule(user: AuthUser, projectId: string, query: unknown = {}): Promise<ScheduleReply | ParentScheduleReply> {
    const ctx = await this.access.context(user, projectId);
    if (ctx.project.isParent === true) return this.parentSchedule(projectId, parentReader(ctx).today, query);
    if (!canReadContent(ctx)) throw new ForbiddenException(SCHEDULE_NEEDS_CONTENT);
    this.access.allow(ctx, 'project.view');
    const today = ctx.today;
    const { project, calc, rows, stagePeriods, cal } = await this.snapshot(async (c) => {
      const p = (await c.query<{ version: string; plannedEnd: string | null; status: ProjectStatus }>(VERSION_SQL, [projectId])).rows[0];
      const { calc: k, tasks } = await this.load(c, projectId, today, p.version);
      return { project: p, calc: k, rows: this.facts(tasks, k.links), stagePeriods: await loadStagePeriods(c, projectId, p.status), cal: (await loadEffective(c, projectId)).cal };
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
        overdueDays: r.status !== 'completed' && r.status !== 'cancelled' && r.dueOn < today ? Math.max(1, workingDaysBetween(cal, r.dueOn, today)) : 0,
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
