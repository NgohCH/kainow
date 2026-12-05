import { BadRequestException, ConflictException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { writeAudit } from '../audit/audit';
import type { AuthUser } from '../auth/tokens';
import { uuidv7 } from '../common/uuid7';
import { isCalendarDate } from '../extraction/due';
import type { ProjectContext } from '../projects/access.service';
import { RecordsService } from '../records/records.service';
import { readEffortHours } from '../records/estimate';
import { MILESTONE_NO_SUBTASKS, checkMilestone, readMilestone } from '../records/milestone';
import { readTaskDescription } from '../records/task-description';
import { checkStartBeforeDue, readPlannedStart, readStartLinks, setStartLinks } from '../forecast/links';
import { REPEATING_NOT_MILESTONE, REPEATING_NO_START_LINKS, REPEATING_NO_SUBTASKS } from '../series/rules';
import { type ChangeHandler, type Row, decidedBy, dryRun } from './handlers';
import { checkReplacementDate } from './rules';

export const NOTHING_CHANGED =
  'Change at least one of the wording, the description, the assignee, the due date, the planned start, the tasks it starts after, the milestone mark or the estimate.';
export const TASK_FINISHED = 'A completed or cancelled task cannot be changed; propose a follow-up task instead.';
export const NOT_A_PROPOSER = 'Only the assignee, the Project Manager, a Deputy, an Owner or a Sponsor can propose changes to this task.';
export const CHOOSE_FOR_SUBTASKS = 'Choose cancel or keep for each unfinished subtask.';
/** A copy of a shared item (D144): its wording, description and due date are the parent's (spec §6). */
export const COMMON_PART_ON_PARENT =
  "This task is shared from the parent project: its wording, description and due date are changed on the parent. Propose this sub-project's own due date instead.";
const SHARED_NOT_MILESTONE = "A shared task from the parent project can't be a milestone.";
const REASON_NEEDED = 'A reason is required.';
const TOO_DEEP = 'Subtasks go at most two levels deep.';

const hasLiveSubtasks = async (c: PoolClient, taskId: string): Promise<boolean> =>
  (await c.query(`SELECT 1 FROM tasks WHERE parent_id = $1 AND status <> 'cancelled' LIMIT 1`, [taskId])).rows.length > 0;
const isBlank = (v: unknown) => v === undefined || v === null || v === '';
const objectOf = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const reasonOf = (terms: Record<string, unknown>): string => {
  const r = typeof terms.reason === 'string' ? terms.reason.trim() : '';
  if (r === '') throw new BadRequestException(REASON_NEEDED);
  return r;
};
const finished = (target: Row) => target.status === 'completed' || target.status === 'cancelled';
const ASSIGNEE_KEYS = ['assigneeId', 'inviteEmail'] as const;

function mayProposeChange(ctx: ProjectContext, target: Row, user: AuthUser): string | null {
  if (target.assignee_id === user.id) return null;
  if (ctx.roles.some((r) => r === 'pm' || r === 'deputy_pm' || r === 'owner' || r === 'sponsor')) return null;
  return NOT_A_PROPOSER;
}

/** Amending a task (wording, description, assignee, due date, or adding a subtask) and cancelling it, through authorisation (spec §4). */
export function taskHandlers(deps: { records: RecordsService }): ChangeHandler[] {
  const { records } = deps;

  /** The assignee the terms name, worked out as authorising would but with nothing kept (no invitation, no account). */
  const resolve = async (c: PoolClient, ctx: ProjectContext, input: Record<string, unknown>, by: AuthUser, at: Date): Promise<string> =>
    dryRun(c, async () => (await records.assignee(c, ctx, by, input, at)).userId);

  const dueOf = (v: unknown): string => {
    if (typeof v !== 'string' || !isCalendarDate(v)) throw new BadRequestException('Dates must be in the form YYYY-MM-DD.');
    return v;
  };
  const titleOf = (v: unknown): string => {
    const t = typeof v === 'string' ? v.trim() : '';
    if (t === '' || t.length > 2000) throw new BadRequestException('Write the task wording (up to 2000 characters).');
    return t;
  };
  const assigneePart = (v: Record<string, unknown>): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    if (!isBlank(v.assigneeId)) out.assigneeId = v.assigneeId;
    else if (!isBlank(v.inviteEmail)) out.inviteEmail = typeof v.inviteEmail === 'string' ? v.inviteEmail.trim().toLowerCase() : v.inviteEmail;
    return out;
  };

  const amend: ChangeHandler = {
    kind: 'amend_task',
    targetKind: 'task',
    mayPropose: mayProposeChange,
    async validate(c, ctx, target, terms, user, at) {
      const reason = reasonOf(terms);
      if (finished(target)) RecordsService.refusal(TASK_FINISHED);
      const add = objectOf(terms.addSubtask);
      if (terms.addSubtask !== undefined && !add) throw new BadRequestException('Describe the subtask to add.');
      if (add) {
        if (['title', 'description', 'assigneeId', 'inviteEmail', 'dueOn', 'plannedStart'].some((k) => !isBlank(terms[k])) || terms.startsAfter !== undefined || terms.milestone !== undefined || terms.effortHours !== undefined) {
          throw new BadRequestException('Propose either a change to this task or a new subtask, not both.');
        }
        if (target.depth >= 2) throw new ConflictException(TOO_DEEP);
        if (target.is_milestone) throw new ConflictException(MILESTONE_NO_SUBTASKS);
        // A copy of a repeating task (D163) is kept as simple as its series (spec §8).
        if (target.series_id) throw new ConflictException(REPEATING_NO_SUBTASKS);
        const who = assigneePart(add);
        if (Object.keys(who).length === 0) throw new BadRequestException('Name the assignee of the subtask.');
        const description = readTaskDescription(add.description);
        const effortHours = readEffortHours(add.effortHours);
        const sub = { title: titleOf(add.title), ...(description === null ? {} : { description }), ...who, dueOn: dueOf(add.dueOn), ...(effortHours === null ? {} : { effortHours }) };
        await resolve(c, ctx, sub, user, at);
        return { addSubtask: sub, reason };
      }
      // A shared copy takes its common part from the parent; its assignee, subtasks and links are this sub-project's own.
      if (target.shared_item_id && (!isBlank(terms.title) || terms.description !== undefined || !isBlank(terms.dueOn) || terms.plannedStart !== undefined)) {
        RecordsService.refusal(COMMON_PART_ON_PARENT);
      }
      const out: Record<string, unknown> = {};
      if (!isBlank(terms.title)) {
        const title = titleOf(terms.title);
        if (title !== target.title) out.title = title;
      }
      // Unlike the other parts, a description given blank is a change: it removes the one there is.
      if (terms.description !== undefined) {
        const description = readTaskDescription(terms.description);
        if (description !== (target.description ?? null)) out.description = description;
      }
      const who = assigneePart(terms);
      if (Object.keys(who).length > 0) {
        const id = await resolve(c, ctx, who, user, at);
        if (id !== target.assignee_id) Object.assign(out, who);
      }
      if (!isBlank(terms.dueOn)) {
        const dueOn = dueOf(terms.dueOn);
        // A date already past is allowed (the task is then overdue at once), except on a task waiting for a deadline
        // review: its new date must satisfy the review's rules.
        if (dueOn !== target.dueOn) {
          if (target.deadline_review_required) {
            const refusal = checkReplacementDate({ previous: target.dueOn, proposed: dueOn, today: ctx.today });
            if (refusal) throw new ConflictException(refusal);
          }
          out.dueOn = dueOn;
        }
      }
      // A planned start given blank or null removes the one there is (11a.4).
      if (terms.plannedStart !== undefined) {
        const plannedStart = readPlannedStart(terms.plannedStart);
        if (plannedStart !== (target.plannedStart ?? null)) out.plannedStart = plannedStart;
      }
      // The start stays on or before the due date: a due date moved before it is refused unless the start moves too.
      checkStartBeforeDue(
        'plannedStart' in out ? (out.plannedStart as string | null) : ((target.plannedStart ?? null) as string | null),
        (out.dueOn ?? target.dueOn) as string,
      );
      // The milestone mark (D159): checked against the task as it will be, with the start as changed above.
      const milestone = readMilestone(terms.milestone);
      if (milestone !== undefined && milestone !== !!target.is_milestone) out.milestone = milestone;
      if (out.milestone === true && target.shared_item_id) throw new ConflictException(SHARED_NOT_MILESTONE);
      if (out.milestone === true && target.series_id) throw new ConflictException(REPEATING_NOT_MILESTONE);
      checkMilestone({
        isMilestone: 'milestone' in out ? (out.milestone as boolean) : !!target.is_milestone,
        depth: target.depth as number,
        plannedStart: 'plannedStart' in out ? (out.plannedStart as string | null) : ((target.plannedStart ?? null) as string | null),
        hasSubtasks: await hasLiveSubtasks(c, target.id as string),
      });
      // The estimate (D160): null removes it. An estimate is the sub-project's own, so a shared copy may take one.
      if (terms.effortHours !== undefined) {
        const effortHours = readEffortHours(terms.effortHours);
        if (effortHours !== ((target.effortHours ?? null) as number | null)) out.effortHours = effortHours;
      }
      // The whole list of tasks it starts after; checked now as it would be written (limit, project, loop).
      if (terms.startsAfter !== undefined) {
        const startsAfter = readStartLinks(terms.startsAfter);
        if (startsAfter.length > 0 && target.series_id) throw new ConflictException(REPEATING_NO_START_LINKS);
        const diff = await dryRun(c, () => setStartLinks(c, ctx, target.id as string, startsAfter, user.id, at));
        if (diff.added.length > 0 || diff.removed.length > 0) out.startsAfter = startsAfter;
      }
      if (Object.keys(out).length === 0) RecordsService.refusal(NOTHING_CHANGED);
      return { ...out, reason };
    },
    async apply(c, ctx, target, terms, request, at) {
      const by = await decidedBy(c, request);
      const add = objectOf(terms.addSubtask);
      if (add) {
        const who = await records.assignee(c, ctx, by, add, at);
        const id = await records.insertTask(
          c, ctx,
          { parentId: target.id, depth: target.depth + 1, title: add.title as string, description: (add.description ?? null) as string | null, assigneeId: who.userId, ownerAsWritten: null, dueOn: add.dueOn as string, invitationId: who.invitationId, origin: null, effortHours: (add.effortHours ?? null) as number | null },
          by, at, 'Added by amendment',
        );
        await writeAudit(c, { at, action: 'task.subtask_added', actorUserId: by.id, subjectType: 'project', subjectId: ctx.project.id, detail: { taskId: id, parentId: target.id, requestId: request.id } });
        return { record: { kind: 'task', id: target.id, subtaskIds: [id] }, ...(who.deliver ? { deliver: who.deliver } : {}) };
      }
      const detail: Record<string, unknown> = {};
      // A shared copy may have no assignee yet ("Not assigned").
      let assigneeId: string | null = target.assignee_id;
      let invitationId: string | null = target.invitation_id ?? null;
      let deliver: (() => Promise<boolean>) | undefined;
      if (ASSIGNEE_KEYS.some((k) => !isBlank(terms[k]))) {
        const who = await records.assignee(c, ctx, by, terms, at);
        if (who.userId !== target.assignee_id) detail.assigneeId = { from: target.assignee_id, to: who.userId };
        assigneeId = who.userId;
        invitationId = who.invitationId;
        if (who.deliver) deliver = who.deliver;
      }
      const title = typeof terms.title === 'string' ? terms.title : (target.title as string);
      if (title !== target.title) detail.title = { from: target.title, to: title };
      const before = (target.description ?? null) as string | null;
      const description = terms.description === undefined ? before : (terms.description as string | null);
      if (description !== before) detail.description = { from: before, to: description };
      const milestoneBefore = !!target.is_milestone;
      const milestone = typeof terms.milestone === 'boolean' ? terms.milestone : milestoneBefore;
      if (milestone !== milestoneBefore) detail.milestone = { from: milestoneBefore, to: milestone };
      if (milestone && !milestoneBefore && target.shared_item_id) throw new ConflictException(SHARED_NOT_MILESTONE);
      if (milestone && !milestoneBefore && target.series_id) throw new ConflictException(REPEATING_NOT_MILESTONE);
      const effortBefore = (target.effortHours ?? null) as number | null;
      const effortHours = terms.effortHours === undefined ? effortBefore : (terms.effortHours as number | null);
      if (effortHours !== effortBefore) detail.effortHours = { from: effortBefore, to: effortHours };
      const dueOn = typeof terms.dueOn === 'string' ? terms.dueOn : (target.dueOn as string);
      if (dueOn !== target.dueOn) detail.dueOn = { from: target.dueOn, to: dueOn };
      const startBefore = (target.plannedStart ?? null) as string | null;
      const plannedStart = terms.plannedStart === undefined ? startBefore : (terms.plannedStart as string | null);
      if (plannedStart !== startBefore) detail.plannedStart = { from: startBefore, to: plannedStart };
      // Another change may have given the task a start or subtasks since this one was proposed.
      checkMilestone({ isMilestone: milestone, depth: target.depth as number, plannedStart, hasSubtasks: await hasLiveSubtasks(c, target.id as string) });
      // An authorised new due date is what a task waiting for a deadline review needs.
      const reviewed = !!target.deadline_review_required && dueOn !== target.dueOn;
      await c.query(
        `UPDATE tasks SET title = $2, assignee_id = $3, invitation_id = $4, due_on = $5, deadline_review_required = deadline_review_required AND NOT $6, description = $7,
                planned_start = $8, is_milestone = $9, effort_hours = $10 WHERE id = $1`,
        [target.id, title, assigneeId, invitationId, dueOn, reviewed, description, plannedStart, milestone, effortHours],
      );
      // The links are checked again as they are written: another task's links may have changed since (a loop).
      if (Array.isArray(terms.startsAfter)) {
        const { added, removed } = await setStartLinks(c, ctx, target.id as string, terms.startsAfter as string[], by.id, at);
        // Only ids are kept; the task's history names them as each reader may see them.
        if (added.length > 0 || removed.length > 0) detail.startsAfter = { added, removed };
      }
      await c.query(
        `INSERT INTO task_events (id, task_id, kind, from_status, to_status, note, actor_id, at, detail) VALUES ($1, $2, 'amended', $3, $3, $4, $5, $6, $7)`,
        [uuidv7(at.getTime()), target.id, target.status, terms.reason, by.id, at, JSON.stringify(detail)],
      );
      await writeAudit(c, { at, action: 'task.amended', actorUserId: by.id, subjectType: 'project', subjectId: ctx.project.id, detail: { taskId: target.id, requestId: request.id, fields: Object.keys(detail) } });
      return { record: { kind: 'task', id: target.id }, ...(deliver ? { deliver } : {}) };
    },
  };

  /** Every unfinished subtask below a task, at any depth. */
  const unfinishedBelow = async (c: PoolClient, taskId: string): Promise<Array<{ id: string; status: string }>> =>
    (
      await c.query(
        `WITH RECURSIVE below AS (
           SELECT id, status FROM tasks WHERE parent_id = $1
           UNION ALL SELECT t.id, t.status FROM tasks t JOIN below b ON t.parent_id = b.id
         ) SELECT id, status FROM below WHERE status NOT IN ('completed', 'cancelled')`,
        [taskId],
      )
    ).rows;

  const cancel: ChangeHandler = {
    kind: 'cancel_task',
    targetKind: 'task',
    mayPropose: mayProposeChange,
    async validate(c, _ctx, target, terms) {
      const reason = reasonOf(terms);
      if (finished(target)) RecordsService.refusal(TASK_FINISHED);
      const chosen = objectOf(terms.subtasks) ?? {};
      const subtasks: Record<string, 'cancel' | 'keep'> = {};
      for (const sub of await unfinishedBelow(c, target.id)) {
        const choice = chosen[sub.id];
        if (choice !== 'cancel' && choice !== 'keep') throw new BadRequestException(CHOOSE_FOR_SUBTASKS);
        subtasks[sub.id] = choice;
      }
      return { reason, subtasks };
    },
    async apply(c, ctx, target, terms, request, at) {
      const by = request.decidedBy as string;
      const subtasks = terms.subtasks as Record<string, 'cancel' | 'keep'>;
      const ids = [target.id as string, ...Object.keys(subtasks).filter((id) => subtasks[id] === 'cancel')];
      for (const id of ids) {
        const from = (await c.query(`SELECT status FROM tasks WHERE id = $1 FOR UPDATE`, [id])).rows[0].status as string;
        await c.query(`UPDATE tasks SET status = 'cancelled' WHERE id = $1`, [id]);
        await c.query(
          `INSERT INTO task_events (id, task_id, kind, from_status, to_status, note, actor_id, at) VALUES ($1, $2, 'cancelled', $3, 'cancelled', $4, $5, $6)`,
          [uuidv7(at.getTime()), id, from, terms.reason, by, at],
        );
      }
      await writeAudit(c, { at, action: 'task.cancelled', actorUserId: by, subjectType: 'project', subjectId: ctx.project.id, detail: { taskId: target.id, requestId: request.id, cancelled: ids } });
      return { record: { kind: 'task', id: target.id } };
    },
  };

  return [amend, cancel];
}
