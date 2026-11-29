// Reschedule (11a.4, D145, spec §7): the open tasks whose forecast differs from their approved dates, as one batch of
// reschedule_task change requests that an Owner or Sponsor approves (POST /changes/batch/:batchId/approve). Forecasts
// never change approved dates by themselves: only an approved request writes them.
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { CLOCK, type AuthUser, type Clock } from '../auth/tokens';
import { ChangesService } from '../changes/changes.service';
import { uuidv7 } from '../common/uuid7';
import { PG_POOL } from '../db/database.module';
import { type ProjectContext, ProjectAccess } from '../projects/access.service';
import { loadEffective } from '../notifications/settings';
import { spanWorkingDays, stepBackWorking } from '../notifications/calendar';
import { SHARED_ITEM_ORDER, textHeldSql } from '../shared-items/fan-out';
import { FORECAST_STATES, ForecastService, differsFromApproved } from './forecast.service';
import { type Dates, NOTHING_TO_RESCHEDULE, NOT_ACTIVE, NOT_A_RESCHEDULER, mayReschedule, rescheduleHandler } from './reschedule-handler';
import { type ParentRescheduleCause, RESCHEDULED_NOTE, type RescheduleCause, wordCause, wordParentCause } from './reschedule-cause';

/** At most this many tasks in one batch (as deadline review). */
export const MAX_RESCHEDULE = 500;
export const OPEN_CHANGE = 'This task already has a change waiting for authorisation';

export interface RescheduleLine {
  taskId: string;
  title: string;
  from: Dates;
  to: Dates;
  /** Why it differs, as data: what is stored with the request. */
  cause: RescheduleCause;
  /** The cause worded for this reader (never stored). */
  reason: string;
}

/** On a parent (plan call 10): one shared item's common dates, moved to the latest forecast of its copies that follow them. */
export interface ParentRescheduleLine {
  sharedItemId: string;
  title: string;
  from: Dates;
  to: Dates;
  cause: ParentRescheduleCause;
  reason: string;
}

export const SHARED_ITEM_OPEN_CHANGE = 'This shared item already has a change waiting for authorisation';

/**
 * Why a task's forecast differs: the task it starts after, or that it is overdue. A predecessor this reader cannot see is
 * never named and its id never kept (cannot happen while forecasts count visible tasks only; kept as a guard).
 */
export function causeOf(f: { pushedBy: string | null; lateDays: number }, visible: (id: string) => boolean): RescheduleCause {
  if (f.pushedBy !== null) return { kind: 'pushed', afterTaskId: visible(f.pushedBy) ? f.pushedBy : null, lateDays: f.lateDays };
  // Not pushed, the forecast differs only when the due date has passed.
  return { kind: 'overdue' };
}

@Injectable()
export class RescheduleService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CLOCK) private readonly now: Clock,
    private readonly access: ProjectAccess,
    private readonly changes: ChangesService,
    private readonly forecasts: ForecastService,
  ) {
    changes.register(rescheduleHandler());
  }

  /** Who is offered it (spec §7): an Active PM, Deputy, Owner or Sponsor, on an Active project (a parent included). */
  private check(ctx: ProjectContext): void {
    if (!mayReschedule(ctx.roles)) throw new ForbiddenException(NOT_A_RESCHEDULER);
    if (ctx.project.status !== 'active') throw new ConflictException(NOT_ACTIVE);
  }

  /**
   * On a parent (plan call 10): each live shared item whose open copies without own dates, in its Planned and Active
   * sub-projects, are forecast to finish after its due date. The new due date is the latest of those forecasts; a planned
   * start moves with it, keeping the item's duration in the parent's working days. Copies with own dates, and copies no
   * reader may see, are left out; an item whose text is held is not offered (it cannot be changed while held).
   */
  private async parentLines(parentId: string, today: string): Promise<ParentRescheduleLine[]> {
    const subs = (
      await this.pool.query<{ id: string; name: string }>(`SELECT id, name FROM projects WHERE parent_id = $1 AND status = ANY($2::text[]) ORDER BY name, id`, [
        parentId, FORECAST_STATES,
      ])
    ).rows;
    const items = (
      await this.pool.query<{ id: string; title: string; plannedStart: string | null; dueOn: string }>(
        `SELECT s.id, s.title, to_char(s.planned_start, 'YYYY-MM-DD') AS "plannedStart", to_char(s.due_on, 'YYYY-MM-DD') AS "dueOn"
           FROM shared_items s LEFT JOIN project_stages st ON st.id = s.stage_id
          WHERE s.parent_id = $1 AND s.removed_at IS NULL AND NOT ${textHeldSql('s')}
          ORDER BY ${SHARED_ITEM_ORDER}`,
        [parentId],
      )
    ).rows;
    if (subs.length === 0 || items.length === 0) return [];
    const calendar = (await loadEffective(this.pool, parentId)).cal;
    const schedules = await this.forecasts.forProjects(subs.map((s) => s.id), new Set(subs.map((s) => s.id)), today);
    // The copy finishing latest, per item (the first sub-project by name on a tie).
    const latest = new Map<string, { finish: string; cause: ParentRescheduleCause; subName: string }>();
    for (const sub of subs) {
      const sch = schedules.get(sub.id);
      if (!sch?.forecast) continue;
      for (const t of sch.tasks) {
        if (!t.live || t.sharedItemId === null || t.ownDates || t.status === 'completed' || t.status === 'cancelled') continue;
        const f = sch.forecast.tasks.get(t.id);
        if (!f) continue;
        const best = latest.get(t.sharedItemId);
        if (best && best.finish >= f.forecastFinish) continue;
        const cause: ParentRescheduleCause = f.pushedBy !== null ? { kind: 'pushed', subProjectId: sub.id, lateDays: f.lateDays } : { kind: 'overdue' };
        latest.set(t.sharedItemId, { finish: f.forecastFinish, cause, subName: sub.name });
      }
    }
    const out: ParentRescheduleLine[] = [];
    for (const i of items) {
      const best = latest.get(i.id);
      if (!best || best.finish <= i.dueOn) continue;
      let start: string | null = null;
      if (i.plannedStart !== null) {
        const days = spanWorkingDays(calendar, i.plannedStart, i.dueOn);
        start = days > 1 ? stepBackWorking(calendar, best.finish, days - 1) : best.finish;
      }
      out.push({
        sharedItemId: i.id,
        title: i.title,
        from: { plannedStart: i.plannedStart, dueOn: i.dueOn },
        to: { plannedStart: start, dueOn: best.finish },
        cause: best.cause,
        reason: wordParentCause(best.cause, best.subName),
      });
    }
    return out;
  }

  /**
   * `POST /projects/:id/reschedule { sharedItemIds }` on a parent: one amend_shared_item request per chosen line, sharing a
   * new batch id, in one transaction. The reason is the fixed note and the cause is data; approval fans the new dates out
   * to every copy without own dates.
   */
  private async submitParent(user: AuthUser, projectId: string, input: { sharedItemIds?: unknown }) {
    const list = input.sharedItemIds;
    if (!Array.isArray(list) || list.some((x) => typeof x !== 'string')) throw new BadRequestException('Choose the shared items to reschedule.');
    if (list.length > MAX_RESCHEDULE) throw new BadRequestException(`Reschedule at most ${MAX_RESCHEDULE} shared items at a time.`);
    const chosen = new Set((list as string[]).map((x) => x.toLowerCase()));
    const batchId = uuidv7(this.now().getTime());
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const ctx = await this.access.context(user, projectId, client, true);
      this.check(ctx);
      const lines = (await this.parentLines(projectId, ctx.today)).filter((l) => chosen.has(l.sharedItemId));
      if (lines.length === 0) throw new ConflictException(NOTHING_TO_RESCHEDULE);
      const open = new Set(
        (
          await client.query<{ id: string }>(
            `SELECT target_id AS id FROM change_requests WHERE target_kind = 'shared_item' AND target_id = ANY($1::uuid[]) AND status = 'pending'`,
            [lines.map((l) => l.sharedItemId)],
          )
        ).rows.map((r) => r.id),
      );
      const busy = lines.find((l) => open.has(l.sharedItemId));
      if (busy) {
        throw new ConflictException({ statusCode: 409, error: 'Conflict', message: `${SHARED_ITEM_OPEN_CHANGE}: ${busy.title}.`, sharedItemId: busy.sharedItemId });
      }
      const requests: Array<{ requestId: string; sharedItemId: string }> = [];
      for (const l of lines) {
        const out = await this.changes.submitWithin(
          client, user, projectId,
          {
            kind: 'amend_shared_item', targetKind: 'shared_item', targetId: l.sharedItemId, batchId, reason: RESCHEDULED_NOTE,
            terms: { plannedStart: l.to.plannedStart, dueOn: l.to.dueOn, reason: RESCHEDULED_NOTE, cause: l.cause },
          },
          {}, () => undefined,
        );
        requests.push({ requestId: out.request.id, sharedItemId: l.sharedItemId });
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
   * Every open task whose forecast differs from its approved dates, by the rule `rescheduleCount` uses. The forecasts are
   * over the tasks every reader may see, so a held task not yet cleaned never pushes, and is never named in, a line.
   */
  private async lines(projectId: string, today: string): Promise<RescheduleLine[]> {
    const { forecast, rows } = await this.forecasts.forProject(projectId, today);
    const titles = new Map(rows.map((r) => [r.id, r.title]));
    const out: RescheduleLine[] = [];
    for (const r of rows) {
      const f = forecast.tasks.get(r.id);
      if (!f || !differsFromApproved(r, f)) continue;
      const cause = causeOf(f, (id) => titles.has(id));
      out.push({
        taskId: r.id,
        title: r.title,
        from: { plannedStart: r.plannedStart, dueOn: r.dueOn },
        // A task without a planned start keeps none.
        to: { plannedStart: r.plannedStart === null ? null : f.forecastStart, dueOn: f.forecastFinish },
        cause,
        reason: wordCause(cause, cause.kind === 'pushed' && cause.afterTaskId !== null ? titles.get(cause.afterTaskId) : undefined),
      });
    }
    return out;
  }

  /** `GET /projects/:id/reschedule`: the lines the proposer chooses from. */
  async preview(user: AuthUser, projectId: string): Promise<{ lines: RescheduleLine[] | ParentRescheduleLine[] }> {
    const ctx = await this.access.context(user, projectId);
    this.check(ctx);
    if (ctx.project.isParent === true) return { lines: await this.parentLines(projectId, ctx.today) };
    return { lines: await this.lines(projectId, ctx.today) };
  }

  /**
   * `POST /projects/:id/reschedule { taskIds }`: the lines worked out again, those listed kept (others ignored), and one
   * reschedule_task request per task sharing a new batch id, in one transaction: all of them or none.
   */
  async submit(user: AuthUser, projectId: string, input: { taskIds?: unknown; sharedItemIds?: unknown }) {
    // Access first: someone who may not see the project gets the same 404 whether or not it is a parent, and whatever
    // the body holds.
    const seen = await this.access.context(user, projectId);
    if (seen.project.isParent === true) return this.submitParent(user, projectId, input);
    const list = input.taskIds;
    if (!Array.isArray(list) || list.some((x) => typeof x !== 'string')) throw new BadRequestException('Choose the tasks to reschedule.');
    if (list.length > MAX_RESCHEDULE) throw new BadRequestException(`Reschedule at most ${MAX_RESCHEDULE} tasks at a time.`);
    const chosen = new Set((list as string[]).map((x) => x.toLowerCase()));
    const batchId = uuidv7(this.now().getTime());
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const ctx = await this.access.context(user, projectId, client, true);
      this.check(ctx);
      const lines = (await this.lines(projectId, ctx.today)).filter((l) => chosen.has(l.taskId));
      if (lines.length === 0) throw new ConflictException(NOTHING_TO_RESCHEDULE);
      // The existing refusal, naming the task, before anything is sent.
      const open = new Set(
        (
          await client.query<{ id: string }>(
            `SELECT target_id AS id FROM change_requests WHERE target_kind = 'task' AND target_id = ANY($1::uuid[]) AND status = 'pending'`,
            [lines.map((l) => l.taskId)],
          )
        ).rows.map((r) => r.id),
      );
      const busy = lines.find((l) => open.has(l.taskId));
      if (busy) throw new ConflictException({ statusCode: 409, error: 'Conflict', message: `${OPEN_CHANGE}: ${busy.title}.`, taskId: busy.taskId });
      const requests: Array<{ requestId: string; taskId: string }> = [];
      for (const l of lines) {
        const out = await this.changes.submitWithin(
          client, user, projectId,
          { kind: 'reschedule_task', targetKind: 'task', targetId: l.taskId, terms: { from: l.from, to: l.to, cause: l.cause }, batchId, reason: RESCHEDULED_NOTE },
          {}, () => undefined,
        );
        requests.push({ requestId: out.request.id, taskId: l.taskId });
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
}
