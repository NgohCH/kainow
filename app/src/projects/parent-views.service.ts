import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { CLOCK, type AuthUser, type Clock } from '../auth/tokens';
import { dueSoonEnd } from '../dashboards/due-soon';
import { loadProjectMeasures } from '../dashboards/measures';
import { PG_POOL } from '../db/database.module';
import { loadFiguresMany } from '../finance/finance.service';
import { toDecimalString } from '../finance/money';
import { liveRecordSql, unheldRecordSql } from '../history/deleted-sql';
import { type Effective, loadEffectiveMany } from '../notifications/settings';
import { evidenceCount } from '../records/evidence.service';
import type { TaskStatus } from '../records/tasks';
import { LINE_STATUSES, type LineStatus } from '../resources/vocabulary';
import { HELD_TEXT, SHARED_ITEM_ORDER, textHeldSql } from '../shared-items/fan-out';
import { MEMBERSHIP_RECORD_COLUMNS, type MembershipRecord, NOT_FOUND, OPEN_SUB_PROJECT, type ProjectContext, ProjectAccess, canReadContent } from './access.service';
import type { ProjectStatus } from './matrix';
import { membershipState, todayUtc8 } from './membership';
import {
  type SubProjectFigures, cellLabels, pageOf, parseViewQuery, progressFromCounts, sortSubProjects, utc8Iso,
} from './parent-views';
import { LEADERSHIP_ROLES, subProjectLead } from './shared-leadership';

/**
 * The parent's combined views (D144, spec §8): the grid, the sub-projects table and the overview, and the rows of their
 * CSV exports and the status report. Read by the parent's leadership, and by Audit/Oversight grant holders on the
 * parent (who read every sub-project, but not the budget or resources). A sub-project's Member gets 404: these views
 * are the leadership's. Local items appear as counts only, evidence as a count per copy, never a name or a note.
 */

type Db = Pool | PoolClient;

export const ONLY_LEADERSHIP_VIEWS = "Only the parent project's Project Manager, Deputies, Owner and Sponsors, and people with Audit or Oversight access, can see its sub-projects.";

export type StatusCounts = Record<TaskStatus, number>;
const zeroCounts = (): StatusCounts => ({ not_started: 0, in_progress: 0, blocked: 0, completed: 0, cancelled: 0 });

export interface GridCell {
  subProjectId: string;
  /** The copy, opened under its own access rules; null when this sub-project has no copy (not received, or held). */
  taskId: string | null;
  status: TaskStatus | null;
  labels: string[];
  evidenceCount: number;
}
export interface GridRow {
  sharedItemId: string;
  title: string;
  stage: { id: string; name: string } | null;
  /** The shared item's planned start (11a.4), or null. */
  start: string | null;
  due: string;
  cells: GridCell[];
}

/** Figures plus the shared-copy counts progress is worked from (the status report shows them). */
export interface SubProjectFacts extends SubProjectFigures {
  sharedCompleted: number;
  sharedCounted: number;
}

/**
 * Every sub-project of the parent (any state) with its figures, in a fixed number of queries. Progress counts shared
 * copies not Deleted or held; overdue, blocked and due soon are the shared measures of all its live tasks.
 */
export async function loadSubProjectFacts(db: Db, parentId: string, now: Date): Promise<SubProjectFacts[]> {
  const today = todayUtc8(now);
  const subs = (await db.query<{ id: string; name: string; state: ProjectStatus }>(`SELECT id, name, status AS state FROM projects WHERE parent_id = $1`, [parentId])).rows;
  if (subs.length === 0) return [];
  const ids = subs.map((s) => s.id);
  const measures = await loadProjectMeasures(db, ids, today, now);
  const progress = new Map(
    (
      await db.query<{ id: string; done: number; counted: number }>(
        `SELECT t.project_id AS id, count(*) FILTER (WHERE t.status = 'completed')::int AS done, count(*) FILTER (WHERE t.status <> 'cancelled')::int AS counted
           FROM tasks t WHERE t.project_id = ANY($1::uuid[]) AND t.shared_item_id IS NOT NULL AND ${unheldRecordSql('t')}
          GROUP BY t.project_id`,
        [ids],
      )
    ).rows.map((r) => [r.id, r]),
  );
  // The latest event in each sub-project's history: its tasks', questions', risks' and decisions' events, and its
  // transitions. Only live records count: the history of a Deleted record, or of one held in a case (cleaned or not),
  // never moves "last activity" (the strict form, as for every view that leaves the sub-project).
  const activity = new Map(
    (
      await db.query<{ id: string; at: Date }>(
        `SELECT x.id, max(x.at) AS at FROM (
           SELECT t.project_id AS id, e.at FROM task_events e JOIN tasks t ON t.id = e.task_id WHERE t.project_id = ANY($1::uuid[]) AND ${unheldRecordSql('t')}
           UNION ALL
           SELECT q.project_id, e.at FROM record_events e JOIN questions q ON e.record_kind = 'question' AND q.id = e.record_id
            WHERE q.project_id = ANY($1::uuid[]) AND ${unheldRecordSql('q')}
           UNION ALL
           SELECT r.project_id, e.at FROM record_events e JOIN risks r ON e.record_kind = 'risk' AND r.id = e.record_id
            WHERE r.project_id = ANY($1::uuid[]) AND ${unheldRecordSql('r')}
           UNION ALL
           SELECT d.project_id, e.at FROM record_events e JOIN decisions d ON e.record_kind = 'decision' AND d.id = e.record_id
            WHERE d.project_id = ANY($1::uuid[]) AND ${unheldRecordSql('d')}
           UNION ALL
           SELECT tr.project_id, tr.at FROM project_transitions tr WHERE tr.project_id = ANY($1::uuid[])
         ) x GROUP BY x.id`,
        [ids],
      )
    ).rows.map((r) => [r.id, r.at]),
  );
  return subs.map((s) => {
    const m = measures.get(s.id);
    const p = progress.get(s.id);
    const last = activity.get(s.id);
    return {
      id: s.id,
      name: s.name,
      state: s.state,
      progress: progressFromCounts(p?.done ?? 0, p?.counted ?? 0),
      overdue: m?.overdue ?? 0,
      blocked: m?.blocked ?? 0,
      dueSoon: m?.dueSoon ?? 0,
      lastActivity: last ? utc8Iso(new Date(last)) : null,
      sharedCompleted: p?.done ?? 0,
      sharedCounted: p?.counted ?? 0,
    };
  });
}

/** The figures a view shows, without the counts behind progress. */
const figuresOf = ({ sharedCompleted: _d, sharedCounted: _c, ...f }: SubProjectFacts): SubProjectFigures => f;

/**
 * The grid's rows for these sub-projects (in their order): one per live shared item, by stage then due date, each with
 * a cell per sub-project. Copies Deleted or held are not shown. With `statuses`, only rows with a copy in one of them.
 */
export async function loadGridRows(db: Db, parentId: string, subIds: string[], statuses: TaskStatus[] | null, now: Date): Promise<GridRow[]> {
  const today = todayUtc8(now);
  const items = (
    await db.query<{ id: string; title: string; stage: { id: string; name: string } | null; start: string | null; due: string }>(
      `SELECT s.id, CASE WHEN ${textHeldSql('s')} THEN '${HELD_TEXT}' ELSE s.title END AS title,
              CASE WHEN st.id IS NULL THEN NULL ELSE json_build_object('id', st.id, 'name', st.name) END AS stage,
              to_char(s.planned_start, 'YYYY-MM-DD') AS start, to_char(s.due_on, 'YYYY-MM-DD') AS due
         FROM shared_items s LEFT JOIN project_stages st ON st.id = s.stage_id
        WHERE s.parent_id = $1 AND s.removed_at IS NULL
        ORDER BY ${SHARED_ITEM_ORDER}`,
      [parentId],
    )
  ).rows;
  if (items.length === 0) return [];
  const copies =
    subIds.length === 0
      ? []
      : (
          await db.query<{ id: string; projectId: string; itemId: string; status: TaskStatus; dueOn: string; ownDates: boolean; deadlineReviewRequired: boolean }>(
            `SELECT t.id, t.project_id AS "projectId", t.shared_item_id AS "itemId", t.status, to_char(t.due_on, 'YYYY-MM-DD') AS "dueOn",
                    t.own_dates AS "ownDates", t.deadline_review_required AS "deadlineReviewRequired"
               FROM tasks t JOIN shared_items s ON s.id = t.shared_item_id
              WHERE s.parent_id = $1 AND t.project_id = ANY($2::uuid[]) AND ${unheldRecordSql('t')}`,
            [parentId, subIds],
          )
        ).rows;
  // Only live copies of sub-projects the reader may read every one of reach the count (evidenceCount trusts its caller).
  const evidence = await evidenceCount(db, copies.map((c) => c.id));
  const calendars = await loadEffectiveMany(db, subIds);
  const soonEnds = new Map(subIds.map((id) => [id, dueSoonEnd(today, (calendars.get(id) as Effective).cal)]));
  const byCell = new Map(copies.map((c) => [`${c.itemId}:${c.projectId}`, c]));
  const rows = items.map((i) => ({
    sharedItemId: i.id,
    title: i.title,
    stage: i.stage,
    start: i.start,
    due: i.due,
    cells: subIds.map((sub): GridCell => {
      const c = byCell.get(`${i.id}:${sub}`);
      if (!c) return { subProjectId: sub, taskId: null, status: null, labels: [], evidenceCount: 0 };
      return { subProjectId: sub, taskId: c.id, status: c.status, labels: cellLabels(c, today, soonEnds.get(sub) as string), evidenceCount: evidence.get(c.id) ?? 0 };
    }),
  }));
  return statuses ? rows.filter((r) => r.cells.some((c) => c.status !== null && statuses.includes(c.status))) : rows;
}

/** Each sub-project's local items (its own top-level tasks, not Deleted or held) by status: counts only, never titles. */
export async function loadLocalCounts(db: Db, subIds: string[]): Promise<Map<string, StatusCounts>> {
  const out = new Map(subIds.map((id) => [id, zeroCounts()]));
  if (subIds.length === 0) return out;
  const { rows } = await db.query<{ id: string; status: TaskStatus; n: number }>(
    `SELECT t.project_id AS id, t.status, count(*)::int AS n FROM tasks t
      WHERE t.project_id = ANY($1::uuid[]) AND t.depth = 0 AND t.shared_item_id IS NULL AND ${unheldRecordSql('t')}
      GROUP BY t.project_id, t.status`,
    [subIds],
  );
  for (const r of rows) (out.get(r.id) as StatusCounts)[r.status] = r.n;
  return out;
}

export interface SubProjectLeadView {
  userId: string;
  displayName: string;
  /** False when no lead is marked (or the marked one is not Active): the parent's Project Manager stands in. */
  marked: boolean;
}
export type SubProjectRow = SubProjectFigures & { lead: SubProjectLeadView | null; vacancy: boolean };

/** Each sub-project's lead (spec §11): its marked lead, else the parent's Project Manager standing in, shown as a vacancy. */
export async function loadLeads(db: Db, subIds: string[], now: Date): Promise<Map<string, SubProjectLeadView | null>> {
  const today = todayUtc8(now);
  const out = new Map<string, SubProjectLeadView | null>();
  if (subIds.length === 0) return out;
  const rows = (
    await db.query<MembershipRecord & { projectId: string }>(
      `SELECT m.project_id AS "projectId", ${MEMBERSHIP_RECORD_COLUMNS}
         FROM memberships m JOIN users u ON u.id = m.user_id
        WHERE m.project_id = ANY($1::uuid[]) AND (m.is_lead OR (m.role = 'pm' AND m.from_parent IS NOT NULL))
        ORDER BY m.starts_on, m.id`,
      [subIds],
    )
  ).rows;
  for (const id of subIds) {
    const own = rows.filter((r) => r.projectId === id);
    // The rule of `subProjectLead` (and `buildProjectContext` for the marked lead), on the only rows it reads.
    const leadUserId = own.find((r) => r.isLead === true && membershipState(r, today) === 'active')?.userId ?? null;
    out.set(id, subProjectLead({ parentId: 'parent', leadUserId, rows: own, today } as unknown as ProjectContext));
  }
  return out;
}

export interface Overview {
  /** Live tasks of the open sub-projects (shared copies and local items) by status. */
  items: StatusCounts;
  overdue: number;
  blocked: number;
  /** The five open sub-projects most behind: the most overdue, then the least progress. */
  mostBehind: SubProjectFigures[];
  /** Deferred and Closed sub-projects, shown apart and not counted as late (spec §5). */
  apart: { deferred: number; closed: number };
  /** The leadership only: budget totals of the open sub-projects tracking finance, by currency, and their resource lines. */
  budget?: Array<{ currency: string; budget: string; spent: string; subProjects: number }>;
  resources?: Record<LineStatus, number>;
}

/** The rule of `ParentViewsService.reader` on a context already loaded (`ProjectAccess.context`, so 404 for anyone else). */
export function parentReader(ctx: ProjectContext): ProjectContext {
  if (ctx.project.isParent !== true) throw new NotFoundException(NOT_FOUND);
  if (!canReadContent(ctx)) throw new ForbiddenException(ONLY_LEADERSHIP_VIEWS);
  return ctx;
}

@Injectable()
export class ParentViewsService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CLOCK) private readonly now: Clock,
    private readonly access: ProjectAccess,
  ) {}

  /**
   * Who reads a parent's combined views: its leadership, and Audit/Oversight grant holders on it. 404 for anyone else
   * (a sub-project's Member included: the parent's existence is confirmed no further) and for a project that is not a
   * parent; 403 for the Administrator with no role, who sees project details but never content.
   */
  async reader(user: AuthUser, parentId: string): Promise<ProjectContext> {
    return parentReader(await this.access.context(user, parentId));
  }

  /** `GET /projects/:id/grid`. */
  async grid(user: AuthUser, parentId: string, query: unknown) {
    const q = parseViewQuery(query);
    await this.reader(user, parentId);
    const now = this.now();
    const facts = (await loadSubProjectFacts(this.pool, parentId, now)).filter((s) => q.states.includes(s.state));
    const shown = pageOf(sortSubProjects(facts.map(figuresOf), q.sort, q.dir), q.page);
    const ids = shown.items.map((s) => s.id);
    const local = await loadLocalCounts(this.pool, ids);
    return {
      subProjects: shown.items,
      page: shown.page,
      pages: shown.pages,
      rows: await loadGridRows(this.pool, parentId, ids, q.statuses, now),
      local: ids.map((id) => ({ subProjectId: id, counts: local.get(id) as StatusCounts })),
    };
  }

  /**
   * `GET /projects/:id/sub-projects`: the open sub-projects (Draft, Planned, Active), sorted and paged as the grid, with
   * each one's lead and whether the lead is vacant; and `apart`, the Deferred and Closed ones in the same order, unpaged.
   */
  async subProjects(user: AuthUser, parentId: string, query: unknown) {
    const q = parseViewQuery(query);
    await this.reader(user, parentId);
    const now = this.now();
    const rows = await subProjectRows(this.pool, parentId, now);
    const sorted = sortSubProjects(rows, q.sort, q.dir);
    const shown = pageOf(sorted.filter((s) => OPEN_SUB_PROJECT.includes(s.state)), q.page);
    return { subProjects: shown.items, page: shown.page, pages: shown.pages, apart: sorted.filter((s) => !OPEN_SUB_PROJECT.includes(s.state)) };
  }

  /** `GET /projects/:id/overview`: totals across the open sub-projects; budget and resources for the leadership only. */
  async overview(user: AuthUser, parentId: string): Promise<Overview> {
    const ctx = await this.reader(user, parentId);
    const now = this.now();
    const all = (await loadSubProjectFacts(this.pool, parentId, now)).map(figuresOf);
    const open = all.filter((s) => OPEN_SUB_PROJECT.includes(s.state));
    const ids = open.map((s) => s.id);
    const items = zeroCounts();
    if (ids.length > 0) {
      const { rows } = await this.pool.query<{ status: TaskStatus; n: number }>(
        `SELECT t.status, count(*)::int AS n FROM tasks t WHERE t.project_id = ANY($1::uuid[]) AND ${liveRecordSql('t')} GROUP BY t.status`,
        [ids],
      );
      for (const r of rows) items[r.status] = r.n;
    }
    const out: Overview = {
      items,
      overdue: open.reduce((n, s) => n + s.overdue, 0),
      blocked: open.reduce((n, s) => n + s.blocked, 0),
      mostBehind: stableBehind(open).slice(0, 5),
      apart: { deferred: all.filter((s) => s.state === 'deferred').length, closed: all.filter((s) => s.state === 'closed').length },
    };
    if (ctx.roles.some((r) => LEADERSHIP_ROLES.includes(r))) {
      out.budget = await budgetTotals(this.pool, ids);
      out.resources = await resourceTotals(this.pool, ids);
    }
    return out;
  }
}

/** Most behind first: the most overdue, then the least progress (none measured last), then by name. */
function stableBehind(list: SubProjectFigures[]): SubProjectFigures[] {
  const byProgress = sortSubProjects(list, 'progress', 'asc');
  const rank = new Map(byProgress.map((s, i) => [s.id, i]));
  return [...list].sort((a, b) => b.overdue - a.overdue || (rank.get(a.id) as number) - (rank.get(b.id) as number));
}

/** The sub-projects table's rows, every state: figures with the lead and its vacancy. */
export async function subProjectRows(db: Db, parentId: string, now: Date): Promise<SubProjectRow[]> {
  const facts = await loadSubProjectFacts(db, parentId, now);
  const leads = await loadLeads(db, facts.map((s) => s.id), now);
  return facts.map((s) => {
    const lead = leads.get(s.id) ?? null;
    return { ...figuresOf(s), lead, vacancy: lead?.marked !== true };
  });
}

/** Budget and spending of the open sub-projects that track finance, summed by reporting currency. */
async function budgetTotals(db: Db, ids: string[]): Promise<NonNullable<Overview['budget']>> {
  const figures = await loadFiguresMany(db, ids);
  const by = new Map<string, { budget: bigint; spent: bigint; subProjects: number }>();
  for (const f of figures.values()) {
    const t = by.get(f.currency) ?? { budget: 0n, spent: 0n, subProjects: 0 };
    t.budget += f.budget ?? 0n;
    t.spent += f.spent;
    t.subProjects += 1;
    by.set(f.currency, t);
  }
  return [...by.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, t]) => ({ currency, budget: toDecimalString(t.budget), spent: toDecimalString(t.spent), subProjects: t.subProjects }));
}

/** Resource lines of the open sub-projects by status: counts only. */
async function resourceTotals(db: Db, ids: string[]): Promise<Record<LineStatus, number>> {
  const out = Object.fromEntries(Object.keys(LINE_STATUSES).map((k) => [k, 0])) as Record<LineStatus, number>;
  if (ids.length === 0) return out;
  const { rows } = await db.query<{ status: LineStatus; n: number }>(
    `SELECT l.status, count(*)::int AS n FROM resource_lines l WHERE l.project_id = ANY($1::uuid[]) GROUP BY l.status`,
    [ids],
  );
  for (const r of rows) out[r.status] = r.n;
  return out;
}

