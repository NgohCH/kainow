import { BadRequestException, ConflictException, ForbiddenException, HttpException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { writeAudit } from '../audit/audit';
import { CLOCK, type AuthUser, type Clock } from '../auth/tokens';
import { UUID, uuidv7 } from '../common/uuid7';
import { PG_POOL } from '../db/database.module';
import { shown } from '../dashboards/shown';
import { liveRecordSql } from '../history/deleted-sql';
import { loadEffective } from '../notifications/settings';
import { type ProjectContext, ProjectAccess } from '../projects/access.service';
import { PROJECT_MATRIX, decide } from '../projects/matrix';
import { NO_TASKS_ON_PARENT } from '../records/parent-rule';
import { ChangesService, type Deliver, type Prepared } from './changes.service';
import { PolicyService } from './policy.service';
import {
  type BulkChange, type BulkPlan, type BulkTask, MAX_BULK, NOTHING_TO_SEND, TOO_MANY, bulkLabel, planBulk, readBulkChange,
} from './bulk-change';

export const WITH_PARENT = 'Cancelled along with its parent task';
const REASON_NEEDED = 'A reason is required.';

export interface BulkLine { taskId: string; title: string; ok: boolean; reason?: string }

const messageOf = (err: unknown): string => {
  if (err instanceof HttpException) {
    const m = (err.getResponse() as { message?: unknown } | string);
    const text = typeof m === 'string' ? m : m.message;
    return Array.isArray(text) ? text.join(' ') : String(text ?? err.message);
  }
  throw err;
};

/** Changing up to 100 tasks at once (D162): one batch of change requests, approved once. */
@Injectable()
export class BulkChangeService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CLOCK) private readonly now: Clock,
    private readonly access: ProjectAccess,
    private readonly changes: ChangesService,
    private readonly policy: PolicyService,
  ) {}

  private async tx<T>(work: (c: PoolClient) => Promise<T>): Promise<T> {
    const c = await this.pool.connect();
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

  /** The project, locked: for the Project Manager or a Deputy of an Active project that takes tasks. */
  private async gate(c: PoolClient, user: AuthUser, projectId: string): Promise<ProjectContext> {
    const ctx = await this.access.load(projectId, user, c, true);
    if (!ctx) throw new NotFoundException();
    if (ctx.roles.length === 0) return this.access.allow(ctx, 'task.bulk_change');
    // Who may is told apart from when: a wrong role is 403, a wrong state is 409.
    if (!decide({ action: 'task.bulk_change', roles: ctx.roles, status: 'active' }).allowed) throw new ForbiddenException(PROJECT_MATRIX['task.bulk_change'].refusal);
    if (ctx.project.status !== 'active') throw new ConflictException(PROJECT_MATRIX['task.bulk_change'].refusal);
    if (ctx.project.isParent) throw new ConflictException(NO_TASKS_ON_PARENT);
    return ctx;
  }

  private readIds(v: unknown): string[] {
    if (!Array.isArray(v) || v.length === 0) throw new BadRequestException('Choose the tasks to change.');
    const ids = [...new Set(v.map((x) => (typeof x === 'string' && UUID.test(x) ? x.toLowerCase() : '')))];
    if (ids.includes('')) throw new BadRequestException('Choose the tasks to change.');
    if (ids.length > MAX_BULK) throw new BadRequestException(TOO_MANY);
    return ids;
  }

  /** The chosen tasks (in the chosen order), their plan, and the subtasks each cancellation takes with it. */
  private async prepare(c: PoolClient, ctx: ProjectContext, ids: string[], change: BulkChange) {
    const rows = (
      await c.query(
        `SELECT t.id, ${shown('t', 'task', 'title')} AS title, t.status, t.is_milestone AS "isMilestone", t.parent_id AS "parentId",
                to_char(t.due_on, 'YYYY-MM-DD') AS "dueOn", to_char(t.planned_start, 'YYYY-MM-DD') AS "plannedStart",
                EXISTS (SELECT 1 FROM change_requests r WHERE r.target_kind = 'task' AND r.target_id = t.id AND r.status = 'pending') AS "hasChangeWaiting"
           FROM tasks t WHERE t.id = ANY($1::uuid[]) AND t.project_id = $2 AND ${liveRecordSql('t')}`,
        [ids, ctx.project.id],
      )
    ).rows as Array<BulkTask & { parentId: string | null }>;
    const byId = new Map(rows.map((r) => [r.id, r]));
    if (ids.some((id) => !byId.has(id))) throw new NotFoundException();
    const tasks = ids.map((id) => byId.get(id) as BulkTask & { parentId: string | null });
    const cal = (await loadEffective(c, ctx.project.id)).cal;
    const plans = planBulk(tasks, change, cal);
    // Cancelling: the depth of each chosen task, so a parent is tried before its subtasks (see submitAll).
    const parents =
      change.kind === 'cancel'
        ? new Map<string, string | null>(
            (await c.query(`SELECT id, parent_id AS "parentId" FROM tasks WHERE project_id = $1`, [ctx.project.id])).rows.map((r) => [r.id as string, r.parentId as string | null]),
          )
        : null;
    return { tasks, plans, parents };
  }

  /** Every unfinished subtask below a task, at any depth, all to be cancelled with it. */
  private async subtasksOf(c: PoolClient, taskId: string): Promise<Record<string, 'cancel'>> {
    const rows = (
      await c.query(
        `WITH RECURSIVE below AS (
           SELECT id, status FROM tasks WHERE parent_id = $1
           UNION ALL SELECT t.id, t.status FROM tasks t JOIN below b ON t.parent_id = b.id
         ) SELECT id FROM below WHERE status NOT IN ('completed', 'cancelled')`,
        [taskId],
      )
    ).rows as Array<{ id: string }>;
    return Object.fromEntries(rows.map((r) => [r.id, 'cancel' as const]));
  }

  /**
   * Submits one request per kept task, each in its own savepoint so a refusal leaves only that task out, with the
   * refusal's own words. Returns the ones sent and the ones left out.
   */
  private async submitAll(
    c: PoolClient, user: AuthUser, ctx: ProjectContext, change: BulkChange, plans: BulkPlan[], titles: Map<string, string>, reason: string, batchId: string, later: (d: Deliver) => void,
    parents: Map<string, string | null> | null,
  ) {
    const sent: string[] = [];
    const sentSet = new Set<string>();
    const leftOut: Array<{ taskId: string; title: string; reason: string }> = [];
    const prepared: Prepared = { ctx, required: await this.policy.effectiveFor(c, ctx.project.id) };
    const hasSentAncestor = (id: string) => {
      for (let p = parents?.get(id) ?? null; p; p = parents?.get(p) ?? null) if (sentSet.has(p)) return true;
      return false;
    };
    const depthOf = (id: string) => {
      let d = 0;
      for (let p = parents?.get(id) ?? null; p; p = parents?.get(p) ?? null) d += 1;
      return d;
    };
    // A parent is tried before its subtasks, so a subtask goes with its parent only when the parent's cancel was sent.
    const ordered = parents ? [...plans].sort((a, b) => depthOf(a.taskId) - depthOf(b.taskId)) : plans;
    for (const p of ordered) {
      const title = titles.get(p.taskId) as string;
      if (!p.ok) {
        leftOut.push({ taskId: p.taskId, title, reason: p.reason });
        continue;
      }
      if (parents && hasSentAncestor(p.taskId)) {
        leftOut.push({ taskId: p.taskId, title, reason: WITH_PARENT });
        continue;
      }
      await c.query('SAVEPOINT bulk_one');
      try {
        const terms = change.kind === 'cancel' ? { reason, subtasks: await this.subtasksOf(c, p.taskId) } : { ...p.terms, reason };
        await this.changes.submitBare(
          c, user, ctx.project.id,
          { kind: change.kind === 'cancel' ? 'cancel_task' : 'amend_task', targetKind: 'task', targetId: p.taskId, terms, batchId, reason },
          {}, later, prepared,
        );
        await c.query('RELEASE SAVEPOINT bulk_one');
        sent.push(p.taskId);
        sentSet.add(p.taskId);
      } catch (err) {
        await c.query('ROLLBACK TO SAVEPOINT bulk_one');
        await c.query('RELEASE SAVEPOINT bulk_one');
        leftOut.push({ taskId: p.taskId, title, reason: messageOf(err) });
      }
    }
    return { sent, leftOut };
  }

  /** `POST projects/:id/bulk-changes/check`: what each chosen task would do, with every refusal in its own words. Nothing is written. */
  async check(user: AuthUser, projectId: string, body: Record<string, unknown>): Promise<{ lines: BulkLine[] }> {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const ctx = await this.gate(c, user, projectId);
      const ids = this.readIds(body.taskIds);
      const read = readBulkChange(body.change);
      if ('error' in read) throw new BadRequestException(read.error);
      const { tasks, plans, parents } = await this.prepare(c, ctx, ids, read.change);
      const typed = typeof body.reason === 'string' ? body.reason.trim() : '';
      const titles = new Map(tasks.map((t) => [t.id, t.title]));
      // The same submission as sending, rolled back: the handler's own checks give the words.
      const { sent, leftOut } = await this.submitAll(c, user, ctx, read.change, plans, titles, typed === '' ? 'Check' : typed, uuidv7(this.now().getTime()), () => undefined, parents);
      const out = new Map<string, BulkLine>();
      for (const id of sent) out.set(id, { taskId: id, title: titles.get(id) as string, ok: true });
      for (const l of leftOut) out.set(l.taskId, { taskId: l.taskId, title: l.title, ok: false, reason: l.reason });
      return { lines: ids.map((id) => out.get(id) as BulkLine) };
    } finally {
      await c.query('ROLLBACK').catch(() => undefined);
      c.release();
    }
  }

  /** `POST projects/:id/bulk-changes`: one request per kept task, all in one batch, approved once. */
  async send(user: AuthUser, projectId: string, body: Record<string, unknown>) {
    return this.tx(async (c) => {
      const ctx = await this.gate(c, user, projectId);
      const ids = this.readIds(body.taskIds);
      const read = readBulkChange(body.change);
      if ('error' in read) throw new BadRequestException(read.error);
      const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
      if (reason === '') throw new BadRequestException(REASON_NEEDED);
      const at = this.now();
      const batchId = uuidv7(at.getTime());
      const { tasks, plans, parents } = await this.prepare(c, ctx, ids, read.change);
      const titles = new Map(tasks.map((t) => [t.id, t.title]));
      const { sent, leftOut } = await this.submitAll(c, user, ctx, read.change, plans, titles, reason, batchId, () => undefined, parents);
      if (sent.length === 0) throw new ConflictException(NOTHING_TO_SEND);
      let assigneeName: string | undefined;
      if (read.change.kind === 'assignee' && read.change.assigneeId) {
        assigneeName = (await c.query(`SELECT display_name FROM users WHERE id = $1`, [read.change.assigneeId])).rows[0]?.display_name;
      }
      await c.query(`INSERT INTO change_batches (id, project_id, kind, label, reason, created_by, created_at) VALUES ($1, $2, 'bulk', $3, $4, $5, $6)`, [
        batchId, projectId, bulkLabel(read.change, sent.length, assigneeName), reason, user.id, at,
      ]);
      await writeAudit(c, { at, action: 'task.bulk_change', actorUserId: user.id, subjectType: 'project', subjectId: projectId, detail: { batchId, kind: read.change.kind, sent: sent.length, leftOut: leftOut.length } });
      return { batchId, sent: sent.length, leftOut };
    });
  }
}
