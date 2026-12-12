import { liveRecordSql } from '../history/deleted-sql';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { isCalendarDate } from '../extraction/due';
import { CLOCK, type AuthUser, type Clock } from '../auth/tokens';
import { UUID, uuidv7 } from '../common/uuid7';
import { PG_POOL } from '../db/database.module';
import { type ProjectContext, ProjectAccess } from '../projects/access.service';
import { membershipState } from '../projects/membership';
import { ChangesService, type Deliver } from './changes.service';
import { NOT_A_REVIEWER } from './deadline-handlers';
import { NOT_ASSIGNED_NAME } from '../records/tasks';
import { shown } from '../dashboards/shown';
import { causeOrNull, shownCauses } from '../forecast/reschedule-cause';
import { personSql, rowMark } from '../people/person-sql';

export interface BatchResult {
  requestId: string;
  taskId: string;
  outcome: 'applied' | 'waiting' | 'refused';
  reason?: string;
  /** The task's title as every reader may see it, so a refused line is named (11a.4); absent for a task not shown. */
  title?: string;
  /** For a reschedule: why it differs, worded as this person may see it now (11a.4). */
  rescheduleReason?: string;
}

/** Approve all is not for an import batch (D161): it is approved as one, in link order, with Review import. */
export const APPROVE_IMPORT_ON_PROPOSALS = 'Approve this import on the Proposals tab with Review import.';

/** The groups of changes a screen approves with "Approve all". */
export type BatchKind = 'deadline' | 'reschedule' | 'bulk';
export const isBatchKind = (x: unknown): x is BatchKind => x === 'deadline' || x === 'reschedule' || x === 'bulk';
/** A request in a group that it was not made with (another sender, project or kind). */
export const NOT_PART_OF_GROUP = 'Not approved: this request was not part of this group. Review it on its own.';
/** The screen asked to approve one kind of group, and this batch is another. */
export const NOT_THIS_GROUP = 'This group of changes is not the kind shown on this screen. Reload the page.';
/** The waiting requests of a group do not agree on project, sender or kind, so none is approved with one action. */
export const MIXED_GROUP = 'This group holds requests from more than one person, project or kind. Approve them one by one.';

interface BatchRow {
  id: string;
  projectId: string;
  taskId: string;
  version: number;
  kind: string;
  submittedBy: string;
  batchKind: string | null;
  title: string | null;
}

/** Which group a request belongs to: a deadline review, a reschedule (tasks and shared items) or a bulk change. */
export function batchKindOf(r: { kind: string; batchKind: string | null }): string {
  if (r.kind === 'deadline_review') return 'deadline';
  if (r.kind === 'reschedule_task' || r.kind === 'amend_shared_item') return 'reschedule';
  if (r.batchKind === 'bulk' && (r.kind === 'amend_task' || r.kind === 'cancel_task')) return 'bulk';
  return `other:${r.kind}`;
}

const isManager = (ctx: ProjectContext) => ctx.roles.includes('pm') || ctx.roles.includes('deputy_pm');
const isLeadership = (ctx: ProjectContext) => ctx.roles.some((r) => r === 'owner' || r === 'sponsor');
const MEMBERSHIP_ORDER = ['active', 'on_hold', 'scheduled', 'expired', 'revoked'] as const;

/** The deadline review screen and its batches of replacement dates (spec §7). */
@Injectable()
export class DeadlineService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CLOCK) private readonly now: Clock,
    private readonly access: ProjectAccess,
    private readonly changes: ChangesService,
  ) {}

  private async manager(user: AuthUser, projectId: string, db: Pool | PoolClient = this.pool, lock = false): Promise<ProjectContext> {
    const ctx = await this.access.context(user, projectId, db, lock);
    if (!isManager(ctx)) throw new ForbiddenException(NOT_A_REVIEWER);
    return ctx;
  }

  /** Every marked task with what the preparer needs to choose a date. The Owner and Sponsors read it too, to approve (D166 item 31). */
  async view(user: AuthUser, projectId: string) {
    const ctx = await this.access.context(user, projectId);
    if (!isManager(ctx) && !isLeadership(ctx)) throw new ForbiddenException(NOT_A_REVIEWER);
    const { rows } = await this.pool.query(
      `SELECT t.id, ${shown('t', 'task', 'title')} AS title, t.depth, t.parent_id AS "parentId", t.status, t.assignee_id AS "assigneeId", COALESCE(u.display_name, '${NOT_ASSIGNED_NAME}') AS "assigneeName", ${personSql('u', 'assignee')},
              to_char(t.due_on, 'YYYY-MM-DD') AS "previousDueOn", to_char(p.due_on, 'YYYY-MM-DD') AS "parentDueOn",
              (SELECT json_build_object('id', r.id, 'kind', r.kind, 'version', r.version, 'dueOn', v.terms ->> 'dueOn')
                 FROM change_requests r JOIN change_request_versions v ON v.request_id = r.id AND v.version = r.version
                WHERE r.target_kind = 'task' AND r.target_id = t.id AND r.status = 'pending' LIMIT 1) AS "pendingRequest"
         FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id LEFT JOIN tasks p ON p.id = t.parent_id
        WHERE t.project_id = $1 AND t.deadline_review_required AND t.status NOT IN ('completed', 'cancelled') AND ${liveRecordSql('t')}
        ORDER BY t.due_on, t.authorised_at, t.id`,
      [projectId],
    );
    const stateOf = (userId: string | null): string => {
      if (userId === null) return 'none';
      const states = ctx.rows.filter((m) => m.userId === userId).map((m) => membershipState(m, ctx.today));
      return MEMBERSHIP_ORDER.find((s) => states.includes(s)) ?? 'none';
    };
    return {
      projectStatus: ctx.project.status,
      mayPrepare: isManager(ctx),
      tasks: rows.map((r) => ({
        id: r.id as string,
        title: r.title as string,
        depth: r.depth as number,
        parentId: r.parentId as string | null,
        status: r.status as string,
        assignee: { id: r.assigneeId as string | null, displayName: r.assigneeName as string, ...rowMark(r, 'assignee') },
        membershipState: stateOf(r.assigneeId),
        previousDueOn: r.previousDueOn as string,
        parentDueOn: r.parentDueOn as string | null,
        pendingRequest: (r.pendingRequest ?? null) as { id: string; kind: string; version: number; dueOn: string | null } | null,
      })),
    };
  }

  /** { tasks: [{ taskId, dueOn }] }: one request per task, sharing a new batch id. All of them or none. */
  async submit(user: AuthUser, projectId: string, input: { tasks?: unknown }) {
    const list = Array.isArray(input.tasks) ? input.tasks : [];
    if (list.length === 0) throw new BadRequestException('Choose a new date for at least one task.');
    if (list.length > 500) throw new BadRequestException('Prepare at most 500 tasks at a time.');
    const items = list.map((x) => {
      const o = x && typeof x === 'object' ? (x as Record<string, unknown>) : {};
      if (typeof o.taskId !== 'string' || !UUID.test(o.taskId)) throw new BadRequestException('Choose the task each date is for.');
      if (typeof o.dueOn !== 'string' || !isCalendarDate(o.dueOn)) throw new BadRequestException('Dates must be in the form YYYY-MM-DD.');
      return { taskId: o.taskId, dueOn: o.dueOn };
    });
    if (new Set(items.map((i) => i.taskId)).size !== items.length) throw new BadRequestException('Give each task one new date.');
    const batchId = uuidv7(this.now().getTime());
    const delivers: Deliver[] = [];
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await this.manager(user, projectId, client, true);
      const requests: Array<{ requestId: string; taskId: string; dueOn: string; dueAfterParent: boolean }> = [];
      for (const item of items) {
        const out = await this.changes.submitWithin(
          client, user, projectId,
          { kind: 'deadline_review', targetKind: 'task', targetId: item.taskId, terms: { dueOn: item.dueOn }, batchId },
          {}, (d) => delivers.push(d),
        );
        const parent = (
          await client.query(`SELECT to_char(p.due_on, 'YYYY-MM-DD') AS due FROM tasks t JOIN tasks p ON p.id = t.parent_id WHERE t.id = $1`, [item.taskId])
        ).rows[0] as { due: string } | undefined;
        requests.push({ requestId: out.request.id, taskId: item.taskId, dueOn: item.dueOn, dueAfterParent: !!parent && item.dueOn > parent.due });
      }
      await client.query('COMMIT');
      return { batchId, requests };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Approves every waiting request of a batch that this person may approve, each on its own so one refusal does not
   * undo the others.
   */
  async approveBatch(user: AuthUser, batchId: string, expect?: BatchKind): Promise<{ results: BatchResult[] }> {
    if (!UUID.test(batchId)) throw new NotFoundException();
    const { rows } = await this.pool.query(
      `SELECT r.id, r.project_id AS "projectId", r.target_id AS "taskId", r.version, r.kind, r.submitted_by AS "submittedBy",
              (SELECT b.kind FROM change_batches b WHERE b.id = r.batch_id) AS "batchKind",
              (SELECT ${shown('t', 'task', 'title')} FROM tasks t WHERE r.target_kind = 'task' AND t.id = r.target_id AND ${liveRecordSql('t')}) AS title,
              CASE WHEN r.kind = 'reschedule_task' THEN v.terms -> 'cause' END AS cause
         FROM change_requests r JOIN change_request_versions v ON v.request_id = r.id AND v.version = r.version WHERE r.batch_id = $1 AND r.status = 'pending' ORDER BY r.submitted_at, r.id`,
      [batchId],
    );
    if (rows.length === 0) {
      const any = (await this.pool.query(`SELECT project_id FROM change_requests WHERE batch_id = $1 LIMIT 1`, [batchId])).rows[0];
      if (!any) throw new NotFoundException();
      await this.access.context(user, any.project_id);
      return { results: [] };
    }
    // Someone with no access to the project learns nothing more about the group.
    await this.access.context(user, rows[0].projectId);
    const group = await this.groupOf(user, batchId, rows as BatchRow[], expect);
    // Someone who is not an Owner or Sponsor of the group's project has nothing to approve.
    await this.access.context(user, group.projectId);
    const results: BatchResult[] = [];
    let tried = 0;
    const causes = await shownCauses(this.pool, rows.map((r) => ({ cause: causeOrNull(r.cause), projectId: r.projectId as string })));
    for (const [i, r] of (rows as BatchRow[]).entries()) {
      const cause = causes[i];
      const sameProject = r.projectId === group.projectId;
      // A title or reason is shown only for a request of the group's own project, which this person may read.
      const named = sameProject ? { ...(r.title === null ? {} : { title: r.title }), ...(cause ? { rescheduleReason: cause.reason } : {}) } : {};
      // A request that was not made with the group is never approved with it. It is listed as refused, so the approver
      // sees exactly what was and was not applied, and it waits to be reviewed on its own.
      if (!sameProject || r.submittedBy !== group.submittedBy || batchKindOf(r) !== group.kind) {
        results.push({ requestId: r.id, taskId: sameProject ? r.taskId : '', outcome: 'refused', reason: NOT_PART_OF_GROUP, ...named });
        continue;
      }
      try {
        tried += 1;
        const out = await this.changes.approve(user, r.id, { version: r.version });
        results.push({ requestId: r.id, taskId: r.taskId, outcome: out.applied ? 'applied' : 'waiting', ...named });
      } catch (err) {
        if (err instanceof ForbiddenException && tried === 1) {
          throw err;
        }
        const reason = err instanceof Error ? ((err as { response?: { message?: unknown } }).response?.message ?? err.message) : 'Not approved.';
        results.push({ requestId: r.id, taskId: r.taskId, outcome: 'refused', reason: String(reason), ...named });
      }
    }
    return { results };
  }

  /**
   * What the group is: one project, one sender, one kind of change. A bulk change has its own row (who made it, in
   * which project). A deadline review or reschedule has none, so its waiting requests must agree among themselves,
   * after leaving out any that are not of the kind or project the calling screen shows. When they do not agree, nothing
   * is approved: the requests are approved one by one instead.
   */
  private async groupOf(user: AuthUser, batchId: string, rows: BatchRow[], expect?: BatchKind): Promise<{ projectId: string; submittedBy: string; kind: string }> {
    const made = (await this.pool.query(`SELECT project_id AS "projectId", created_by AS "createdBy", kind FROM change_batches WHERE id = $1`, [batchId])).rows[0] as
      | { projectId: string; createdBy: string; kind: string }
      | undefined;
    if (made?.kind === 'import') {
      // An import (D161) is approved as one, in link order, on the Proposals tab: never request by request here.
      await this.access.context(user, made.projectId);
      throw new ConflictException(APPROVE_IMPORT_ON_PROPOSALS);
    }
    if (made) {
      if (expect !== undefined && made.kind !== expect) throw new ConflictException(NOT_THIS_GROUP);
      return { projectId: made.projectId, submittedBy: made.createdBy, kind: made.kind };
    }
    const candidates = rows.filter((r) => expect === undefined || batchKindOf(r) === expect);
    if (candidates.length === 0) throw new ConflictException(NOT_THIS_GROUP);
    const keys = new Set(candidates.map((r) => `${r.projectId}|${r.submittedBy}|${batchKindOf(r)}`));
    if (keys.size !== 1) throw new ConflictException(MIXED_GROUP);
    return { projectId: candidates[0].projectId, submittedBy: candidates[0].submittedBy, kind: batchKindOf(candidates[0]) };
  }
}
