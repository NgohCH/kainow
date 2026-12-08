import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { CLOCK, type AuthUser, type Clock } from '../auth/tokens';
import { PanelsService } from '../analytics/panels.service';
import { STATUSES, parseAnalyticsFilters } from '../analytics/filters';
import { TrendsService } from '../analytics/trends.service';
import { PG_POOL } from '../db/database.module';
import { type HomeGroups, type HomeItemKey, available } from '../dashboards/home-items';
import { type ProjectMeasures, loadProjectMeasures } from '../dashboards/measures';
import { type MyTask, type PersonalDashboard, PersonalDashboardService } from '../dashboards/personal.service';
import { loadProjectContexts } from '../dashboards/project-contexts';
import { liveRecordSql } from '../history/deleted-sql';
import { LeadershipSummaryService } from '../leadership/summary.service';
import { ProjectAccess, type ProjectContext, canReadContent } from '../projects/access.service';
import type { ProjectStatus } from '../projects/matrix';
import { type ProjectRole, membershipState, todayUtc8 } from '../projects/membership';
import type { TaskStatus } from '../records/tasks';
import {
  type HomeReply,
  type HomeValue,
  type StateKey,
  type TaskGroup,
  STATE_KEYS,
  barLabel,
  countTile,
  REVIEW_KINDS,
  dueWeeksChart,
  leadTile,
  listOf,
  myDueSoonTile,
  myOverdueTile,
  onTimeChart,
  onTimeTile,
  progressChart,
  projCountTile,
  projTile,
  stateChart,
  stateCounts,
  weekBuckets,
  weekBucketsOf,
} from './home-figures';
import { type OrgSource, type OrgTrend, type OrgUnit, orgItems } from './home-org';

/** Current projects (D138): what Home's projects mean. */
const CURRENT: readonly ProjectStatus[] = ['draft', 'planned', 'active'];
/** The roles that make a project one the person leads (the management figures, PO 30 November 2026). */
const LEAD_ROLES: readonly ProjectRole[] = ['pm', 'deputy_pm', 'owner', 'sponsor'];
/** The roles that authorise and decide, which give the decisions-first starting page (D178). */
const DECIDE_ROLES: readonly ProjectRole[] = ['owner', 'sponsor'];

/**
 * One of the person's current projects as Home counts it. A sub-project whose parent the person also reads is folded
 * into the parent's row, so each record counts once, under the parent (D144). Held-only projects carry no figures.
 */
export interface ProjectFigure {
  id: string;
  name: string;
  status: ProjectStatus;
  isParent: boolean;
  /** The person's membership is On Hold: counted in `proj.count` only. */
  onHold: boolean;
  /** PM, Deputy, Owner or Sponsor here (or, for a parent's row, in any project folded into it). */
  led: boolean;
  /** Owner or Sponsor here (or in any project folded into it): they authorise and decide (D178). */
  decides: boolean;
  /** Reads here through an Audit or Oversight grant alone, with no role (or in any project folded into it; D178). */
  audits: boolean;
  /** Tasks at any level, as the project figures count them. */
  overdue: number;
  blocked: number;
  /** Significant risks and open questions, over the projects in this row the person leads only. */
  risks: number;
  questions: number;
  /** Task completion over leaves; null when not yet measurable. */
  completion: { done: number; total: number } | null;
  /** D88: leaves due so far, and how many of them are done. */
  onTime: { done: number; due: number };
  /** Non-cancelled tasks at every level by state, by the measures' record rule (`liveRecordSql`). */
  states: Record<StateKey, number>;
  /** Open tasks of those by due date (a task waiting for a deadline review is left out once its date has passed). */
  dues: Map<string, number>;
}

export interface ProjectFigures {
  today: string;
  rows: ProjectFigure[];
}

const blankRow = (c: { ctx: ProjectContext; name: string }, onHold: boolean): ProjectFigure => ({
  id: c.ctx.project.id,
  name: c.name,
  status: c.ctx.project.status,
  isParent: c.ctx.project.isParent === true,
  onHold,
  led: false,
  decides: false,
  audits: false,
  overdue: 0,
  blocked: 0,
  risks: 0,
  questions: 0,
  completion: null,
  onTime: { done: 0, due: 0 },
  states: { not_started: 0, in_progress: 0, blocked: 0, completed: 0 },
  dues: new Map(),
});

/** What `GET /dashboard/home/projects?has=` can list. */
export const BEHIND_HAS: readonly string[] = ['overdue', 'blocked', 'risks', 'questions', 'due', ...STATE_KEYS];
export type BehindQuery = { has: string; from?: string; to?: string };
export interface ProjectsBehind {
  has: string;
  total: number;
  rows: { id: string; name: string; status: ProjectStatus; count: number }[];
  computedAt: string;
}
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const validDay = (d: string | undefined): d is string => d !== undefined && DAY_RE.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;

/** `GET /dashboard/home` (11a.5 spec section 10): every item available to the person, computed in one pass. */
@Injectable()
export class HomeService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly access: ProjectAccess,
    private readonly personal: PersonalDashboardService,
    private readonly leadership: LeadershipSummaryService,
    private readonly panels: PanelsService,
    private readonly trends: TrendsService,
  ) {}

  async get(user: AuthUser): Promise<HomeReply> {
    const now = this.clock();
    const today = todayUtc8(now);
    const [me, figures, org] = await Promise.all([this.personal.get(user, { includeArchived: false, showCompleted: true }), this.projectFigures(user), this.organisation(user, today)]);
    const rows = figures.rows;
    const groups: HomeGroups = {
      my: true,
      projects: rows.length > 0,
      lead: rows.some((r) => r.led),
      decides: rows.some((r) => r.decides && !r.onHold),
      audits: rows.some((r) => r.audits && !r.onHold),
      org: org?.source ?? null,
    };
    const all = {
      ...myItems(me, today),
      ...(groups.projects ? projectItems(rows, today) : {}),
      ...listItems(me, rows),
      ...(org ? orgItems(org.source, org.units, org.trend) : {}),
    };
    const items: Partial<Record<HomeItemKey, HomeValue>> = {};
    for (const key of available(groups)) if (all[key]) items[key] = all[key];
    return { computedAt: now.toISOString(), groups, items };
  }

  /**
   * The projects behind a project tile or chart cell (spec 5.2 and 7): the same rows and the same numbers
   * `projectFigures` gives the tiles and charts, so the counts add up to the figure. Rows with nothing to count are left
   * out; biggest count first, then by name. `risks` and `questions` come from led projects only (as the tiles count).
   * A question this cannot answer returns `{ error }`, the message to show.
   */
  async projectsBehind(user: AuthUser, q: BehindQuery): Promise<ProjectsBehind | { error: string }> {
    if (!BEHIND_HAS.includes(q.has)) return { error: 'Choose what to list.' };
    let inRange: (day: string, today: string) => boolean = () => false;
    if (q.has === 'due') {
      const { from, to } = q;
      if (from === 'overdue' && to === 'overdue') inRange = (d, today) => d < today;
      else if (validDay(from) && validDay(to) && from <= to) inRange = (d) => d >= from && d <= to;
      else return { error: 'Choose a date range.' };
    }
    const figures = await this.projectFigures(user);
    const count = (r: ProjectFigure): number => {
      if (r.onHold) return 0;
      switch (q.has) {
        case 'overdue':
          return r.overdue;
        case 'blocked':
          return r.blocked;
        case 'risks':
          return r.led ? r.risks : 0;
        case 'questions':
          return r.led ? r.questions : 0;
        case 'due': {
          let n = 0;
          for (const [d, k] of r.dues) if (inRange(d, figures.today)) n += k;
          return n;
        }
        default:
          return r.states[q.has as StateKey];
      }
    };
    const rows = figures.rows
      .map((r) => ({ id: r.id, name: barLabel(r), status: r.status, count: count(r) }))
      .filter((r) => r.count > 0)
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    return { has: q.has, total: rows.reduce((s, r) => s + r.count, 0), rows, computedAt: this.clock().toISOString() };
  }

  /**
   * The Organisation source (spec 5.3): an Enterprise Administrator gets the whole organisation from the Analytics panels;
   * otherwise an Active leadership grant gives its scope from the Leadership service; otherwise none. Both count every
   * status but archived Closed, and a parent through its sub-projects only, so the two agree over the same projects.
   */
  private async organisation(user: AuthUser, today: string): Promise<{ source: OrgSource; units: OrgUnit[]; trend: OrgTrend | null } | null> {
    // An external partner sees nothing organisation-wide (spec 4.4), whatever role or grant the account carries.
    if (user.outside) return null;
    if (user.role !== 'enterprise_administrator') {
      const units = await this.leadership.cardsForHome(user);
      return units === null ? null : { source: 'leadership', units, trend: null };
    }
    const f = parseAnalyticsFilters({ period: 'last_12w', status: STATUSES.join(',') }, today);
    if ('error' in f) throw new Error(f.error);
    const [progress, problems, weekly] = await Promise.all([this.panels.progress(f), this.panels.problems(f), this.trends.weekly(f)]);
    const risks = new Map(problems.projects.map((p) => [p.id, p.openHighCriticalRisks]));
    const units: OrgUnit[] = progress.projects.map((p) => ({
      status: p.status,
      departmentId: p.departmentId,
      department: p.owningDepartment,
      overdue: p.overdue,
      blocked: p.blocked,
      risks: risks.get(p.id) ?? 0,
      onTime: p.onTime.state === 'measured' ? { done: p.onTime.done, due: p.onTime.due } : null,
    }));
    return { source: 'admin', units, trend: { weeks: weekly.weeks, counts: weekly.series.tasks_became_overdue } };
  }

  /**
   * The person's current projects (Draft, Planned, Active) with Home's per-project numbers: whole-project figures from
   * `loadProjectMeasures`, and the states and due dates of tasks (every level) from one query. Shared by the tiles and charts and
   * by the list of projects behind a number, so the two cannot drift.
   */
  async projectFigures(user: AuthUser): Promise<ProjectFigures> {
    const now = this.clock();
    const today = todayUtc8(now);
    const ids = await this.access.visibleProjectIds(user.id);
    if (ids.length === 0) return { today, rows: [] };
    const contexts = await loadProjectContexts(this.pool, user, ids, today);
    const reads = (ctx: ProjectContext): boolean => canReadContent(ctx);
    const current = [...contexts.values()].filter((c) => CURRENT.includes(c.ctx.project.status));
    const readable = current.filter((c) => reads(c.ctx));
    const held = current.filter((c) => !reads(c.ctx) && c.ctx.rows.some((r) => r.userId === user.id && membershipState(r, today) === 'on_hold'));
    const readableIds = new Set(readable.map((c) => c.ctx.project.id));
    // The row a project counts under: its parent's when the person reads that too.
    const headOf = (ctx: ProjectContext): string => (ctx.parentId && readableIds.has(ctx.parentId) ? ctx.parentId : ctx.project.id);

    const out = new Map<string, ProjectFigure>();
    for (const c of readable) if (headOf(c.ctx) === c.ctx.project.id) out.set(c.ctx.project.id, blankRow(c, false));
    for (const c of held) if (headOf(c.ctx) === c.ctx.project.id && !out.has(c.ctx.project.id)) out.set(c.ctx.project.id, blankRow(c, true));

    const measures = await loadProjectMeasures(this.pool, [...readableIds], today, now);
    const tasks = await this.taskCounts([...readableIds], today);
    for (const c of readable) {
      const id = c.ctx.project.id;
      const row = out.get(headOf(c.ctx)) as ProjectFigure;
      const m = measures.get(id) as ProjectMeasures;
      const leads = c.ctx.roles.some((r) => LEAD_ROLES.includes(r));
      row.led ||= leads;
      row.decides ||= c.ctx.roles.some((r) => DECIDE_ROLES.includes(r));
      row.audits ||= c.ctx.roles.length === 0 && c.ctx.grantKinds.length > 0;
      row.overdue += m.overdue;
      row.blocked += m.blocked;
      if (leads) {
        row.risks += m.risks.significant;
        row.questions += m.questions.open + m.questions.answered;
      }
      if (m.completion.state === 'measurable') {
        row.completion = { done: (row.completion?.done ?? 0) + m.completion.done, total: (row.completion?.total ?? 0) + m.completion.total };
      }
      if (m.onTime.state === 'measured') {
        row.onTime.done += m.onTime.done;
        row.onTime.due += m.onTime.due;
      }
      for (const l of tasks.get(id) ?? []) {
        if (l.status === 'cancelled') continue;
        row.states[l.status] += l.n;
        if (l.dueOn !== null) row.dues.set(l.dueOn, (row.dues.get(l.dueOn) ?? 0) + l.n);
      }
    }
    const rows = [...out.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    return { today, rows };
  }

  /**
   * Non-cancelled tasks of these projects at every level, by the record rule the project figures use (`liveRecordSql`:
   * not Deleted, and not held unless its cleaning is done), counted by state and (for open ones) due date. So the
   * Overdue column equals `proj.overdue` and the Blocked segment equals `proj.blocked` (ruling R6). An open task waiting
   * for a deadline review is not overdue, so once its date has passed it carries no due date here.
   */
  private async taskCounts(ids: string[], today: string): Promise<Map<string, Array<{ status: TaskStatus; dueOn: string | null; n: number }>>> {
    const out = new Map<string, Array<{ status: TaskStatus; dueOn: string | null; n: number }>>();
    if (ids.length === 0) return out;
    const rows = (
      await this.pool.query(
        `SELECT t.project_id AS "projectId", t.status,
                CASE WHEN t.status = 'completed' OR (t.deadline_review_required AND t.due_on < $2::date) THEN NULL
                     ELSE to_char(t.due_on, 'YYYY-MM-DD') END AS "dueOn",
                count(*)::int AS n
           FROM tasks t
          WHERE t.project_id = ANY($1::uuid[]) AND ${liveRecordSql('t')} AND t.status <> 'cancelled'
          GROUP BY 1, 2, 3`,
        [ids, today],
      )
    ).rows as Array<{ projectId: string; status: TaskStatus; dueOn: string | null; n: number }>;
    for (const r of rows) {
      const list = out.get(r.projectId);
      if (list) list.push(r);
      else out.set(r.projectId, [r]);
    }
    return out;
  }
}

/** Needs you kinds that are the person's own tasks, which Home's My tasks list also shows (U18). */
const TASK_KINDS: ReadonlySet<string> = new Set(['overdue', 'blocked', 'due_soon']);

/** The open tasks of `/dashboard/me`, every list. */
const openTasks = (me: PersonalDashboard): MyTask[] => [...me.myTasks.overdue, ...me.myTasks.dueSoon, ...me.myTasks.later, ...me.myTasks.awaitingReview];

/** The same open tasks, each with the list it came from, so the compact list can say "Due soon" as My tasks does (D139). */
const groupedTasks = (me: PersonalDashboard): (MyTask & { group: TaskGroup })[] =>
  (['overdue', 'dueSoon', 'later', 'awaitingReview'] as const).flatMap((group) => me.myTasks[group].map((t) => ({ ...t, group })));

function myItems(me: PersonalDashboard, today: string): Partial<Record<HomeItemKey, HomeValue>> {
  const kinds = (pick: (k: string) => boolean) => me.needsYou.filter((n) => pick(n.kind)).length;
  const open = openTasks(me);
  const completed = me.myTasks.completed ?? [];
  // Overdue ones, and the rest from today on (a task waiting for a deadline review is not overdue).
  const dues = open.filter((t) => t.dueOn >= today || me.myTasks.overdue.includes(t)).map((t) => t.dueOn);
  return {
    'my.overdue': myOverdueTile(me.myTasks.overdue),
    'my.dueSoon': myDueSoonTile(me.myTasks.dueSoon, today),
    'my.reviews': countTile(kinds((k) => REVIEW_KINDS.has(k)), 'Waiting for your review or decision', '#/reviews', 'review'),
    'my.questions': countTile(kinds((k) => k === 'question'), 'Answered, waiting for you to resolve', '#/needs-you?kind=question', 'review'),
    'my.riskReviews': countTile(kinds((k) => k === 'risk_review'), 'Reviews of your risks due soon or missed', '#/needs-you?kind=risk_review', 'dueSoon'),
    'my.blocked': countTile(open.filter((t) => t.status === 'blocked').length, 'Waiting on something before they can go on', '#/my-tasks?status=blocked', 'blocked'),
    'my.done30': countTile(completed.length, 'In the last 30 days', '#/my-tasks?show=completed', 'done'),
    'my.byState': stateChart({
      title: 'My tasks by state',
      period: 'Open now, and completed in the last 30 days',
      rowLabel: 'My tasks',
      counts: stateCounts([...open, ...completed].map((t) => t.status)),
      link: (s) => (s === 'completed' ? '#/my-tasks?show=completed' : `#/my-tasks?status=${s}`),
      empty: 'You have no open tasks and finished none in the last 30 days.',
    }),
    'my.dueWeeks': dueWeeksChart({
      title: 'My tasks due by week',
      period: 'Next 6 weeks',
      today,
      buckets: weekBuckets(today, dues),
      overdueLink: '#/my-tasks?show=overdue',
      weekLink: (from, to) => `#/my-tasks?due=${from}..${to}`,
      empty: 'You have no open tasks due in the next 6 weeks.',
    }),
  };
}

function projectItems(all: ProjectFigure[], today: string): Partial<Record<HomeItemKey, HomeValue>> {
  const rows = all.filter((r) => !r.onHold);
  const led = rows.filter((r) => r.led);
  const sum = (list: ProjectFigure[], f: (r: ProjectFigure) => number) => list.reduce((s, r) => s + f(r), 0);
  const dues = new Map<string, number>();
  for (const r of rows) for (const [d, n] of r.dues) dues.set(d, (dues.get(d) ?? 0) + n);
  const states = Object.fromEntries(STATE_KEYS.map((k) => [k, sum(rows, (r) => r.states[k])])) as Record<StateKey, number>;
  return {
    'proj.count': projCountTile(all.map((r) => r.status)),
    'proj.overdue': projTile('overdue', sum(rows, (r) => r.overdue), rows.length),
    'proj.blocked': projTile('blocked', sum(rows, (r) => r.blocked), rows.length),
    'proj.onTime': onTimeTile(sum(rows, (r) => r.onTime.done), sum(rows, (r) => r.onTime.due)),
    'proj.risks': leadTile('risks', sum(led, (r) => r.risks), led.length),
    'proj.questions': leadTile('questions', sum(led, (r) => r.questions), led.length),
    'proj.progress': progressChart(rows),
    'proj.onTimeChart': onTimeChart(led),
    'proj.dueWeeks': dueWeeksChart({
      title: 'Tasks due in my projects by week',
      period: 'Next 6 weeks',
      today,
      buckets: weekBucketsOf(today, dues),
      overdueLink: '#/projects?has=due&from=overdue&to=overdue',
      weekLink: (from, to) => `#/projects?has=due&from=${from}&to=${to}`,
      empty: 'No open tasks due in the next 6 weeks.',
    }),
    'proj.byState': stateChart({
      title: 'Tasks by state in my projects',
      period: 'All tasks to date',
      rowLabel: 'My projects',
      counts: states,
      link: (s) => `#/projects?has=${s}`,
      empty: 'No tasks in your projects yet.',
    }),
  };
}

function listItems(me: PersonalDashboard, rows: ProjectFigure[]): Partial<Record<HomeItemKey, HomeValue>> {
  const current = new Set(rows.map((r) => r.id));
  // Current projects as Home's table lists them, header only, plus the two facts the row's attention statement and its
  // Audit links need (D177, D178): significant risks, and the grant a person without a role reads it through. A
  // sub-project folded under its parent is listed by itself there, so it stays here too.
  const projects = me.projects
    .filter((p) => (p.header ? CURRENT.includes(p.header.status) : current.has(p.id)))
    .map(({ expanded, ...p }) => (expanded ? { ...p, significantRisks: expanded.significantRisks, grant: expanded.grant } : p));
  // Deferred and Closed projects are under History on the Projects page; Home links there with their number (D138).
  const history = me.projects.filter((p) => p.header && !CURRENT.includes(p.header.status)).length;
  return {
    'list.needsYou': { ...listOf(me.needsYou), besidesTasks: (({ total, rows }) => ({ total, rows }))(listOf(me.needsYou.filter((n) => !TASK_KINDS.has(n.kind)))) },
    'list.myTasks': listOf(groupedTasks(me)),
    'list.myProjects': history > 0 ? { ...listOf(projects), history } : listOf(projects),
  };
}
