import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { CLOCK, type AuthUser, type Clock } from '../auth/tokens';
import { PG_POOL } from '../db/database.module';
import { type HomeGroups, type HomeItemKey, available } from '../dashboards/home-items';
import { type ProjectMeasures, loadProjectMeasures } from '../dashboards/measures';
import { type MyTask, type PersonalDashboard, PersonalDashboardService } from '../dashboards/personal.service';
import { loadProjectContexts } from '../dashboards/project-contexts';
import { liveRecordSql, unheldRecordSql } from '../history/deleted-sql';
import { ProjectAccess, type ProjectContext, canReadContent } from '../projects/access.service';
import type { ProjectStatus } from '../projects/matrix';
import { type ProjectRole, membershipState, todayUtc8 } from '../projects/membership';
import type { TaskStatus } from '../records/tasks';
import {
  type HomeReply,
  type HomeValue,
  type StateKey,
  STATE_KEYS,
  countTile,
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

/** Current projects (D138): what Home's projects mean. */
const CURRENT: readonly ProjectStatus[] = ['draft', 'planned', 'active'];
/** The roles that make a project one the person leads (the management figures, PO 30 November 2026). */
const LEAD_ROLES: readonly ProjectRole[] = ['pm', 'deputy_pm', 'owner', 'sponsor'];
/** Needs you kinds in the web's "review" group (web/src/ui/attention.ts KIND_GROUP): what the Reviews page lists. */
const REVIEW_KINDS: ReadonlySet<string> = new Set(['approval', 'minutes', 'question', 'deadline_review']);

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
  /** Live, unheld, non-cancelled leaves by state. */
  states: Record<StateKey, number>;
  /** Open leaves of those by due date (a task waiting for a deadline review is left out once its date has passed). */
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
  overdue: 0,
  blocked: 0,
  risks: 0,
  questions: 0,
  completion: null,
  onTime: { done: 0, due: 0 },
  states: { not_started: 0, in_progress: 0, blocked: 0, completed: 0 },
  dues: new Map(),
});

/** `GET /dashboard/home` (11a.5 spec section 10): every item available to the person, computed in one pass. */
@Injectable()
export class HomeService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly access: ProjectAccess,
    private readonly personal: PersonalDashboardService,
  ) {}

  async get(user: AuthUser): Promise<HomeReply> {
    const now = this.clock();
    const today = todayUtc8(now);
    const [me, figures] = await Promise.all([this.personal.get(user, { includeArchived: false, showCompleted: true }), this.projectFigures(user)]);
    const rows = figures.rows;
    const groups: HomeGroups = { my: true, projects: rows.length > 0, lead: rows.some((r) => r.led), org: null };
    const all = { ...myItems(me, today), ...(groups.projects ? projectItems(rows, today) : {}), ...listItems(me, rows) };
    const items: Partial<Record<HomeItemKey, HomeValue>> = {};
    for (const key of available(groups)) if (all[key]) items[key] = all[key];
    return { computedAt: now.toISOString(), groups, items };
  }

  /**
   * The person's current projects (Draft, Planned, Active) with Home's per-project numbers: whole-project figures from
   * `loadProjectMeasures`, and the states and due dates of leaf tasks from one query. Shared by the tiles and charts and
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
    const leaves = await this.leafCounts([...readableIds], today);
    for (const c of readable) {
      const id = c.ctx.project.id;
      const row = out.get(headOf(c.ctx)) as ProjectFigure;
      const m = measures.get(id) as ProjectMeasures;
      const leads = c.ctx.roles.some((r) => LEAD_ROLES.includes(r));
      row.led ||= leads;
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
      for (const l of leaves.get(id) ?? []) {
        if (l.status === 'cancelled') continue;
        row.states[l.status] += l.n;
        if (l.dueOn !== null) row.dues.set(l.dueOn, (row.dues.get(l.dueOn) ?? 0) + l.n);
      }
    }
    const rows = [...out.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    return { today, rows };
  }

  /**
   * Live, unheld, non-cancelled leaf tasks of these projects, counted by state and (for open ones) due date. A leaf has
   * no live subtask, as the project figures decide it. An open task waiting for a deadline review is not overdue, so once
   * its date has passed it carries no due date here.
   */
  private async leafCounts(ids: string[], today: string): Promise<Map<string, Array<{ status: TaskStatus; dueOn: string | null; n: number }>>> {
    const out = new Map<string, Array<{ status: TaskStatus; dueOn: string | null; n: number }>>();
    if (ids.length === 0) return out;
    const rows = (
      await this.pool.query(
        `WITH parents AS (SELECT DISTINCT c.parent_id AS id FROM tasks c
                           WHERE c.project_id = ANY($1::uuid[]) AND c.parent_id IS NOT NULL AND ${liveRecordSql('c')})
         SELECT t.project_id AS "projectId", t.status,
                CASE WHEN t.status = 'completed' OR (t.deadline_review_required AND t.due_on < $2::date) THEN NULL
                     ELSE to_char(t.due_on, 'YYYY-MM-DD') END AS "dueOn",
                count(*)::int AS n
           FROM tasks t LEFT JOIN parents ON parents.id = t.id
          WHERE t.project_id = ANY($1::uuid[]) AND parents.id IS NULL AND ${unheldRecordSql('t')} AND t.status <> 'cancelled'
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

/** The open tasks of `/dashboard/me`, every list. */
const openTasks = (me: PersonalDashboard): MyTask[] => [...me.myTasks.overdue, ...me.myTasks.dueSoon, ...me.myTasks.later, ...me.myTasks.awaitingReview];

function myItems(me: PersonalDashboard, today: string): Partial<Record<HomeItemKey, HomeValue>> {
  const kinds = (pick: (k: string) => boolean) => me.needsYou.filter((n) => pick(n.kind)).length;
  const open = openTasks(me);
  const completed = me.myTasks.completed ?? [];
  // Overdue ones, and the rest from today on (a task waiting for a deadline review is not overdue).
  const dues = [...me.myTasks.overdue.map((t) => t.dueOn), ...[...me.myTasks.dueSoon, ...me.myTasks.later, ...me.myTasks.awaitingReview].map((t) => t.dueOn).filter((d) => d >= today)];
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
  // Current projects as Home's table lists them, header only. A sub-project folded under its parent is listed by itself
  // there, so it stays here too.
  const projects = me.projects
    .filter((p) => (p.header ? CURRENT.includes(p.header.status) : current.has(p.id)))
    .map(({ expanded: _e, ...p }) => p);
  return {
    'list.needsYou': listOf(me.needsYou),
    'list.myTasks': listOf([...me.myTasks.overdue, ...me.myTasks.dueSoon, ...me.myTasks.later, ...me.myTasks.awaitingReview]),
    'list.myProjects': listOf(projects),
  };
}
