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
import { ForecastService, PARENT_USES_SUMMARY, differsFromApproved } from './forecast.service';
import { type Dates, NOTHING_TO_RESCHEDULE, NOT_ACTIVE, NOT_A_RESCHEDULER, mayReschedule, rescheduleHandler } from './reschedule-handler';

/** At most this many tasks in one batch (as deadline review). */
export const MAX_RESCHEDULE = 500;
/** A predecessor's title is cut to this many characters in a reason, so the reason stays within its 1,000. */
const TITLE_IN_REASON = 200;
export const UNSEEN_PREDECESSOR = 'a task you cannot see';
export const OPEN_CHANGE = 'This task already has a change waiting for authorisation';

export interface RescheduleLine {
  taskId: string;
  title: string;
  from: Dates;
  to: Dates;
  reason: string;
}

const lateText = (n: number): string => (n === 1 ? '1 working day late' : `${n} working days late`);
const cut = (title: string): string => (title.length > TITLE_IN_REASON ? `${title.slice(0, TITLE_IN_REASON - 1)}…` : title);

/** Why a task's forecast differs: the task it starts after (by its visible title), or that it is overdue. */
export function rescheduleReason(f: { pushedBy: string | null; lateDays: number }, dueOn: string, today: string, titleOf: (id: string) => string | undefined): string {
  if (f.pushedBy !== null) {
    const title = titleOf(f.pushedBy);
    const name = title === undefined ? UNSEEN_PREDECESSOR : cut(title);
    return f.lateDays > 0 ? `starts after ${name}, forecast ${lateText(f.lateDays)}` : `starts after ${name}`;
  }
  if (today > dueOn) return 'overdue';
  return 'forecast differs from the approved dates';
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

  /** Who is offered it (spec §7): an Active PM, Deputy, Owner or Sponsor, on an Active project that is not a parent. */
  private check(ctx: ProjectContext): void {
    if (!mayReschedule(ctx.roles)) throw new ForbiddenException(NOT_A_RESCHEDULER);
    if (ctx.project.isParent === true) throw new ConflictException(PARENT_USES_SUMMARY);
    if (ctx.project.status !== 'active') throw new ConflictException(NOT_ACTIVE);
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
      out.push({
        taskId: r.id,
        title: r.title,
        from: { plannedStart: r.plannedStart, dueOn: r.dueOn },
        // A task without a planned start keeps none.
        to: { plannedStart: r.plannedStart === null ? null : f.forecastStart, dueOn: f.forecastFinish },
        reason: rescheduleReason(f, r.dueOn, today, (id) => titles.get(id)),
      });
    }
    return out;
  }

  /** `GET /projects/:id/reschedule`: the lines the proposer chooses from. */
  async preview(user: AuthUser, projectId: string): Promise<{ lines: RescheduleLine[] }> {
    const ctx = await this.access.context(user, projectId);
    this.check(ctx);
    return { lines: await this.lines(projectId, ctx.today) };
  }

  /**
   * `POST /projects/:id/reschedule { taskIds }`: the lines worked out again, those listed kept (others ignored), and one
   * reschedule_task request per task sharing a new batch id, in one transaction: all of them or none.
   */
  async submit(user: AuthUser, projectId: string, input: { taskIds?: unknown }) {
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
          { kind: 'reschedule_task', targetKind: 'task', targetId: l.taskId, terms: { from: l.from, to: l.to, reason: l.reason }, batchId, reason: l.reason },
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
