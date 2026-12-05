// The reschedule_task change (11a.4, D145, spec §7): one task's forecast dates proposed as its new approved dates.
// Requests of this kind are made only by RescheduleService, one per task in one batch; the terms are worked out by the
// server, never typed. Why the line differs is stored as data (`cause`), never as another task's title.
import { BadRequestException, ConflictException } from '@nestjs/common';
import { writeAudit } from '../audit/audit';
import { uuidv7 } from '../common/uuid7';
import { isCalendarDate } from '../extraction/due';
import type { ChangeHandler, Row } from '../changes/handlers';
import { checkReplacementDate } from '../changes/rules';
import { TASK_FINISHED } from '../changes/task-handlers';
import { checkStartBeforeDue } from './links';
import { RESCHEDULED_NOTE, type RescheduleCause, checkCauseInProject, readCause } from './reschedule-cause';

export const CHANGED_SINCE = "This task's dates changed after the reschedule was proposed.";
export const NOTHING_TO_RESCHEDULE = 'None of the chosen tasks needs new dates now.';
export const NOT_A_RESCHEDULER = 'Only the Project Manager, a Deputy, an Owner or a Sponsor can reschedule.';
export const NOT_ACTIVE = 'Reschedule is offered only while the project is Active.';
export const RESCHEDULE_FROM_SCHEDULE = 'A reschedule is prepared from the schedule.';
export const SAME_DATES = 'The new dates are the same as the approved ones.';
const DATE_FORM = 'Dates must be in the form YYYY-MM-DD.';

/** Who may propose a reschedule: an Active Project Manager, Deputy, Owner or Sponsor (spec §7). */
export const mayReschedule = (roles: readonly string[]): boolean => roles.some((r) => r === 'pm' || r === 'deputy_pm' || r === 'owner' || r === 'sponsor');

export interface Dates {
  plannedStart: string | null;
  dueOn: string;
}

const datesOf = (v: unknown): Dates => {
  const o = v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  const start = o.plannedStart ?? null;
  if (start !== null && !isCalendarDate(start)) throw new BadRequestException(DATE_FORM);
  if (!isCalendarDate(o.dueOn)) throw new BadRequestException(DATE_FORM);
  return { plannedStart: start as string | null, dueOn: o.dueOn as string };
};

/** The task's dates as they are now, compared with those the reschedule was proposed from. */
const changedSince = (target: Row, from: Dates): boolean => ((target.plannedStart ?? null) as string | null) !== from.plannedStart || target.dueOn !== from.dueOn;

export function rescheduleHandler(): ChangeHandler {
  return {
    kind: 'reschedule_task',
    targetKind: 'task',
    mayPropose: (ctx) => (mayReschedule(ctx.roles) ? null : NOT_A_RESCHEDULER),
    // Run when it is proposed and again at the approval that completes the count (not a second time when the
    // submission is itself that approval: it ran a moment before, in the same transaction), on the task locked as it is then.
    async validate(c, ctx, target, terms) {
      if (target.status === 'completed' || target.status === 'cancelled') throw new ConflictException(TASK_FINISHED);
      const from = datesOf(terms.from);
      const to = datesOf(terms.to);
      const cause = readCause(terms.cause);
      // The task it starts after is one of this project's: a cause never points elsewhere.
      await checkCauseInProject(c, cause, ctx.project.id);
      if (changedSince(target, from)) throw new ConflictException(CHANGED_SINCE);
      if (to.plannedStart === from.plannedStart && to.dueOn === from.dueOn) throw new ConflictException(SAME_DATES);
      checkStartBeforeDue(to.plannedStart, to.dueOn);
      // A task still waiting for a deadline review takes a new due date by the review's rules, as any change does.
      if (target.deadline_review_required && to.dueOn !== from.dueOn) {
        const refusal = checkReplacementDate({ previous: from.dueOn, proposed: to.dueOn, today: ctx.today });
        if (refusal) throw new ConflictException(refusal);
      }
      return { from, to, cause };
    },
    async apply(c, ctx, target, terms, request, at) {
      const by = request.decidedBy as string;
      const from = terms.from as Dates;
      const to = terms.to as Dates;
      if (changedSince(target, from)) throw new ConflictException(CHANGED_SINCE);
      // A shared copy's new dates are the sub-project's own (D144, 11a.3 §6), as an approved set_own_dates would make
      // them; the parent's dates at approval are kept for the own-dates review.
      const parent = target.shared_item_id
        ? ((
            await c.query(`SELECT to_char(due_on, 'YYYY-MM-DD') AS d, to_char(planned_start, 'YYYY-MM-DD') AS s FROM shared_items WHERE id = $1`, [target.shared_item_id])
          ).rows[0] as { d: string; s: string | null })
        : null;
      const cause = terms.cause as RescheduleCause;
      const dueChanged = to.dueOn !== from.dueOn;
      await c.query(
        `UPDATE tasks SET planned_start = $2, due_on = $3, own_dates = own_dates OR $4, deadline_review_required = deadline_review_required AND NOT $5 WHERE id = $1`,
        [target.id, to.plannedStart, to.dueOn, parent !== null, dueChanged],
      );
      // Only the dates that change are listed, as for any amendment (reminders restart on a new due date).
      const detail: Record<string, unknown> = {
        ...(to.plannedStart !== from.plannedStart ? { plannedStart: { from: from.plannedStart, to: to.plannedStart } } : {}),
        ...(dueChanged ? { dueOn: { from: from.dueOn, to: to.dueOn } } : {}),
        rescheduleBatch: request.batchId,
        // The task it starts after by id only (null when it was not visible); the history names it as each reader may see it.
        ...(cause.kind === 'pushed' ? { afterTaskId: cause.afterTaskId, lateDays: cause.lateDays } : {}),
        ...(parent ? { ownDates: { from: !!target.own_dates, to: true }, parentDueOn: parent.d, parentPlannedStart: parent.s } : {}),
      };
      await c.query(
        `INSERT INTO task_events (id, task_id, kind, from_status, to_status, note, actor_id, at, detail) VALUES ($1, $2, 'amended', $3, $3, $4, $5, $6, $7)`,
        [uuidv7(at.getTime()), target.id, target.status, RESCHEDULED_NOTE, by, at, JSON.stringify(detail)],
      );
      await writeAudit(c, {
        at, action: 'task.amended', actorUserId: by, subjectType: 'project', subjectId: ctx.project.id,
        detail: { taskId: target.id, requestId: request.id, batchId: request.batchId, fields: Object.keys(detail).filter((k) => k === 'plannedStart' || k === 'dueOn') },
      });
      return { record: { kind: 'task', id: target.id } };
    },
  };
}
