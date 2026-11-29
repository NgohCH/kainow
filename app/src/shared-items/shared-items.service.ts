import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { writeAudit } from '../audit/audit';
import { CLOCK, type AuthUser, type Clock } from '../auth/tokens';
import { readReason } from '../common/reason';
import { UUID, uuidv7 } from '../common/uuid7';
import { ChangesService } from '../changes/changes.service';
import type { ChangeHandler, Row } from '../changes/handlers';
import { checkReplacementDate } from '../changes/rules';
import { TASK_FINISHED } from '../changes/task-handlers';
import { PG_POOL } from '../db/database.module';
import { isCalendarDate } from '../extraction/due';
import { checkStartBeforeDue, readPlannedStart } from '../forecast/links';
import { readParentCause } from '../forecast/reschedule-cause';
import { liveRecordSql } from '../history/deleted-sql';
import { MARKER } from '../quarantine/clean-text';
import { type ProjectContext, ProjectAccess, canReadContent, reachesOnlyAsChildMember } from '../projects/access.service';
import { GRANT_READ_ONLY } from '../projects/matrix';
import { lockParentFirst, effectiveLead } from '../projects/shared-leadership';
import { RecordsService, isActiveIn } from '../records/records.service';
import { readTaskDescription } from '../records/task-description';
import {
  type CommonPartView, type FanOutNotApplied, type FanOutRefusal, type FanOutWait, HELD_TEXT, NOT_APPLIED_WORDS, REFUSAL_WORDS, SHARED_ITEM_ORDER,
  WAITING_WORDS, liveCommonParts, parentStageOf, queueFanOut, textHeldSql,
} from './fan-out';

export const NOT_A_SHARED_ITEM_PROPOSER = 'Only the Project Manager, a Deputy, an Owner or a Sponsor of the parent project can propose changes to a shared item.';
export const SHARED_ITEM_REMOVED = 'This shared item was removed; it cannot be changed.';
/** While its text is held for a suspected credential the item does not change (its text is what the case cleans). */
export const UNDER_REVIEW = 'This shared item is under review for a suspected credential. Change or remove it when the review has ended.';
/**
 * The marker Kainow writes where it removed a credential cannot be typed: the copies read more markers as a further
 * cleaning, which reaches every copy, finished ones and those cleaned in their own sub-project included.
 */
export const NO_TYPED_MARKER = `The wording and the description cannot contain the text ${MARKER}. Kainow writes it where it removed a credential. Write the new wording without it.`;
export const NOTHING_CHANGED_SHARED = 'Change at least one of the wording, the description, the planned start, the due date or the stage.';
export const NOT_A_COPY = "Own due dates are for tasks shared from the parent project. Propose a change to this task's due date instead.";
export const SAME_DUE_DATE = 'Choose a date different from the current due date.';
export const OWN_DATES_PROPOSER = 'Only the assignee, the Project Manager, a Deputy, an Owner or a Sponsor can propose this task\'s own due date.';
/** The first assignee of a shared copy (spec §14): given without approval, by these people only. */
export const ONLY_LEAD_ASSIGNS = 'Only the sub-project lead or the Project Manager can give a shared task its first assignee.';
export const ALREADY_ASSIGNED = 'This task already has an assignee. Propose a change to the assignee instead.';
export const ASSIGN_ONLY_COPIES = 'Only a task shared from the parent project is given its first assignee this way. Propose a change to the assignee instead.';
export const ASSIGN_WHILE_OPEN = 'A shared task is given its assignee only while the sub-project is Planned or Active.';
export const CHOOSE_ACTIVE_PERSON = 'Choose someone with an Active role in this sub-project, or invite them by email.';

const isBlank = (v: unknown) => v === undefined || v === null || v === '';
const reasonOf = (terms: Record<string, unknown>): string => readReason(terms.reason, 'a reason', { refusal: 'A reason is required.' });
const titleOf = (v: unknown): string => {
  const t = typeof v === 'string' ? v.trim() : '';
  if (t === '' || t.length > 2000) throw new BadRequestException('Write the shared item wording (up to 2000 characters).');
  return t;
};
const dueOf = (v: unknown): string => {
  if (typeof v !== 'string' || !isCalendarDate(v)) throw new BadRequestException('Dates must be in the form YYYY-MM-DD.');
  return v;
};
/** A change on the parent is the leadership's to propose: its Project Manager, Deputies, Owner and Sponsors. */
const leadershipProposes = (ctx: ProjectContext): string | null =>
  ctx.roles.some((r) => r === 'pm' || r === 'deputy_pm' || r === 'owner' || r === 'sponsor') ? null : NOT_A_SHARED_ITEM_PROPOSER;
/**
 * Refuses (409 UNDER_REVIEW) while the item's text is held: a case is cleaning exactly this text, so changing it would
 * stall the case or clean the wrong characters. Checked when the change is proposed and again when it is applied.
 */
async function refuseWhileHeld(c: PoolClient, itemId: string): Promise<void> {
  const held = (await c.query(`SELECT ${textHeldSql('s')} AS held FROM shared_items s WHERE s.id = $1`, [itemId])).rows[0]?.held as boolean | undefined;
  if (held) throw new ConflictException(UNDER_REVIEW);
}

/** A refused rule as the records refuse it: "Only …" is 403, anything else 409. */
const refuse = (reason: string): never => RecordsService.refusal(reason);

/**
 * Changes to a shared item, approved once on the parent under the parent's approval policy (spec §6), then applied to
 * every copy through the queue; and a copy's own due date, approved in its sub-project under that sub-project's policy.
 */
export function sharedItemHandlers(): ChangeHandler[] {
  const amend: ChangeHandler = {
    kind: 'amend_shared_item',
    targetKind: 'shared_item',
    mayPropose: leadershipProposes,
    async validate(c, ctx, target, terms) {
      const reason = reasonOf(terms);
      if (target.removed_at) refuse(SHARED_ITEM_REMOVED);
      await refuseWhileHeld(c, target.id);
      const out: Record<string, unknown> = {};
      if (!isBlank(terms.title)) {
        const title = titleOf(terms.title);
        if (title !== target.title) out.title = title;
      }
      // As for a task: a description given blank removes the one there is.
      if (terms.description !== undefined) {
        const description = readTaskDescription(terms.description);
        if (description !== (target.description ?? null)) out.description = description;
      }
      if (!isBlank(terms.dueOn)) {
        const dueOn = dueOf(terms.dueOn);
        if (dueOn !== target.dueOn) out.dueOn = dueOn;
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
      // A stage given blank files the item under no stage.
      if (terms.stageId !== undefined) {
        const stageId = await parentStageOf(c, ctx.project.id, terms.stageId);
        if (stageId !== (target.stage_id ?? null)) out.stageId = stageId;
      }
      if (Object.keys(out).length === 0) refuse(NOTHING_CHANGED_SHARED);
      for (const k of ['title', 'description'] as const) {
        const v = out[k];
        if (typeof v === 'string' && v.includes(MARKER)) throw new BadRequestException(NO_TYPED_MARKER);
      }
      // A reschedule on the parent (11a.4, plan call 10) keeps why, as data only: a sub-project of this parent, never a title.
      if (terms.cause !== undefined) {
        const cause = readParentCause(terms.cause);
        if (cause.kind === 'pushed') {
          const sub = await c.query(`SELECT 1 FROM projects WHERE id = $1 AND parent_id = $2`, [cause.subProjectId, ctx.project.id]);
          if (!sub.rowCount) throw new BadRequestException('Choose why the shared item is rescheduled.');
        }
        return { ...out, reason, cause };
      }
      return { ...out, reason };
    },
    async apply(c, ctx, target, terms, request, at) {
      const next = {
        title: (terms.title ?? target.title) as string,
        description: (terms.description !== undefined ? terms.description : (target.description ?? null)) as string | null,
        plannedStart: (terms.plannedStart !== undefined ? terms.plannedStart : (target.plannedStart ?? null)) as string | null,
        dueOn: (terms.dueOn ?? target.dueOn) as string,
        stageId: (terms.stageId !== undefined ? terms.stageId : (target.stage_id ?? null)) as string | null,
      };
      // The start and the due date in one statement, so the CHECK (start not after due) holds whichever moves first.
      await c.query(`UPDATE shared_items SET title = $2, description = $3, due_on = $4, stage_id = $5, planned_start = $6 WHERE id = $1`, [
        target.id, next.title, next.description, next.dueOn, next.stageId, next.plannedStart,
      ]);
      const fields = ['title', 'description', 'plannedStart', 'dueOn', 'stageId'].filter((k) => terms[k] !== undefined);
      // The stage orders the parent's lists only; copies have none, so a stage alone reaches no sub-project.
      if (fields.some((k) => k !== 'stageId')) await queueFanOut(c, { id: target.id, parentId: target.parent_id }, 'amend', at);
      await writeAudit(c, {
        at, action: 'shared_item.amended', actorUserId: request.decidedBy as string, subjectType: 'project', subjectId: ctx.project.id,
        detail: { sharedItemId: target.id, requestId: request.id, fields },
      });
      return { record: { kind: 'shared_item', id: target.id } };
    },
  };

  const remove: ChangeHandler = {
    kind: 'remove_shared_item',
    targetKind: 'shared_item',
    mayPropose: leadershipProposes,
    async validate(c, _ctx, target, terms) {
      const reason = reasonOf(terms);
      if (target.removed_at) refuse(SHARED_ITEM_REMOVED);
      await refuseWhileHeld(c, target.id);
      return { reason };
    },
    async apply(c, ctx, target, terms, request, at) {
      await c.query(`UPDATE shared_items SET removed_at = $2, removed_reason = $3 WHERE id = $1`, [target.id, at, terms.reason]);
      await queueFanOut(c, { id: target.id, parentId: target.parent_id }, 'remove', at);
      await writeAudit(c, {
        at, action: 'shared_item.removed', actorUserId: request.decidedBy as string, subjectType: 'project', subjectId: ctx.project.id,
        detail: { sharedItemId: target.id, requestId: request.id },
      });
      return { record: { kind: 'shared_item', id: target.id } };
    },
  };

  const ownDates: ChangeHandler = {
    kind: 'set_own_dates',
    targetKind: 'task',
    mayPropose(ctx: ProjectContext, target: Row, user: AuthUser) {
      if (target.assignee_id === user.id) return null;
      return ctx.roles.some((r) => r === 'pm' || r === 'deputy_pm' || r === 'owner' || r === 'sponsor') ? null : OWN_DATES_PROPOSER;
    },
    async validate(_c, ctx, target, terms) {
      const reason = reasonOf(terms);
      if (!target.shared_item_id) refuse(NOT_A_COPY);
      if (target.status === 'completed' || target.status === 'cancelled') refuse(TASK_FINISHED);
      const dueOn = dueOf(terms.dueOn);
      // Own dates cover the planned start too (plan call 3): it may be given with the due date, and then stands.
      const plannedStart = terms.plannedStart === undefined ? undefined : readPlannedStart(terms.plannedStart);
      if (dueOn === target.dueOn && (plannedStart === undefined || plannedStart === (target.plannedStart ?? null))) refuse(SAME_DUE_DATE);
      if (plannedStart !== undefined) checkStartBeforeDue(plannedStart, dueOn);
      // As for any task waiting for a deadline review: its new date must satisfy the review's rules.
      if (target.deadline_review_required) {
        const refusal = checkReplacementDate({ previous: target.dueOn, proposed: dueOn, today: ctx.today });
        if (refusal) throw new ConflictException(refusal);
      }
      return { dueOn, ...(plannedStart !== undefined ? { plannedStart } : {}), reason };
    },
    async apply(c, ctx, target, terms, request, at) {
      const by = request.decidedBy as string;
      const parent = (
        await c.query(`SELECT to_char(due_on, 'YYYY-MM-DD') AS d, to_char(planned_start, 'YYYY-MM-DD') AS s FROM shared_items WHERE id = $1`, [target.shared_item_id])
      ).rows[0] as { d: string; s: string | null };
      const reviewed = !!target.deadline_review_required;
      const dueOn = terms.dueOn as string;
      // The start given stands; with only a due date, the copy's start is kept unless the new date is before it, when
      // it is cleared and the history says so (plan call 4).
      const startBefore = (target.plannedStart ?? null) as string | null;
      const plannedStart = terms.plannedStart !== undefined ? (terms.plannedStart as string | null) : startBefore !== null && dueOn < startBefore ? null : startBefore;
      await c.query(
        `UPDATE tasks SET due_on = $2, planned_start = $4, own_dates = true, deadline_review_required = deadline_review_required AND NOT $3 WHERE id = $1`,
        [target.id, dueOn, reviewed, plannedStart],
      );
      // The parent's dates at approval: a later change of either is listed on the parent for review (spec §6).
      await c.query(
        `INSERT INTO task_events (id, task_id, kind, from_status, to_status, note, actor_id, at, detail) VALUES ($1, $2, 'amended', $3, $3, $4, $5, $6, $7)`,
        [uuidv7(at.getTime()), target.id, target.status, terms.reason, by, at, JSON.stringify({
          dueOn: { from: target.dueOn, to: dueOn },
          ...(plannedStart !== startBefore ? { plannedStart: { from: startBefore, to: plannedStart } } : {}),
          ownDates: { from: !!target.own_dates, to: true },
          parentDueOn: parent.d,
          parentPlannedStart: parent.s,
        })],
      );
      await writeAudit(c, {
        at, action: 'task.own_dates_set', actorUserId: by, subjectType: 'project', subjectId: ctx.project.id,
        detail: { taskId: target.id, requestId: request.id },
      });
      return { record: { kind: 'task', id: target.id } };
    },
  };

  return [amend, remove, ownDates];
}

/** One shared item on the parent, with how far it has reached the sub-projects. */
export interface SharedItemView extends CommonPartView {
  removed: { at: Date; reason: string } | null;
  authorisedAt: Date;
  /**
   * Applied to `applied` of `total`. The refusing sub-projects are named with their reason, and so are those waiting
   * (their copy held or deleted, or the item's own text held) and those whose copy kept its own cleaning instead of the
   * change (not applied), none of which is counted as applied.
   */
  progress: {
    total: number;
    applied: number;
    pending: number;
    refused: Array<{ subProjectId: string; name: string; reason: string }>;
    waiting: Array<{ subProjectId: string; name: string; reason: string }>;
    /** Copies that kept wording cleaned in their own sub-project instead of the change: not counted as applied. */
    notApplied: Array<{ subProjectId: string; name: string; reason: string }>;
  };
  /**
   * Copies with their own dates while the parent's due date or planned start has changed since: "Own dates: review"
   * (spec §6). The copy's start is shown next to the parent's.
   */
  ownDatesReview: Array<{
    subProjectId: string; name: string; taskId: string; plannedStart: string | null; dueOn: string; parentPlannedStart: string | null; parentDueOn: string;
  }>;
}

@Injectable()
export class SharedItemsService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CLOCK) private readonly now: Clock,
    private readonly access: ProjectAccess,
    private readonly records: RecordsService,
    changes: ChangesService,
  ) {
    for (const h of sharedItemHandlers()) changes.register(h);
  }

  /**
   * The parent's shared items. The leadership and grant holders (who may read every sub-project) get each item with its
   * progress and the sub-projects named; a sub-project's Member gets the common part of the live items only, never a
   * sub-project's name or a count.
   */
  async list(user: AuthUser, projectId: string): Promise<{ sharedItems: SharedItemView[] | CommonPartView[] }> {
    const ctx = await this.access.load(projectId, user);
    if (ctx && !ctx.isAdmin && reachesOnlyAsChildMember(ctx)) {
      this.access.allow(ctx, 'parent.view');
      return { sharedItems: await liveCommonParts(this.pool, projectId) };
    }
    this.access.allow(ctx, 'project.view');
    if (!ctx?.project.isParent || !canReadContent(ctx)) throw new NotFoundException();
    return { sharedItems: await this.views(projectId) };
  }

  private async views(parentId: string): Promise<SharedItemView[]> {
    const items = (
      await this.pool.query(
        `SELECT s.id, CASE WHEN ${textHeldSql('s')} THEN '${HELD_TEXT}' ELSE s.title END AS title,
                CASE WHEN ${textHeldSql('s')} THEN NULL ELSE s.description END AS description,
                to_char(s.planned_start, 'YYYY-MM-DD') AS "plannedStart", to_char(s.due_on, 'YYYY-MM-DD') AS "dueOn", s.authorised_at AS "authorisedAt",
                CASE WHEN st.id IS NULL THEN NULL ELSE json_build_object('id', st.id, 'name', st.name) END AS stage,
                CASE WHEN s.removed_at IS NULL THEN NULL ELSE json_build_object('at', s.removed_at, 'reason', s.removed_reason) END AS removed
           FROM shared_items s LEFT JOIN project_stages st ON st.id = s.stage_id
          WHERE s.parent_id = $1
          ORDER BY s.removed_at IS NOT NULL, ${SHARED_ITEM_ORDER}`,
        [parentId],
      )
    ).rows;
    // Counted in the database: at most 500 items for 300 sub-projects.
    const counts = new Map<string, { total: number; applied: number; pending: number }>(
      (
        await this.pool.query(
          `SELECT f.shared_item_id AS id, count(*)::int AS total, count(*) FILTER (WHERE f.state = 'applied')::int AS applied,
                  count(*) FILTER (WHERE f.state = 'pending')::int AS pending
             FROM shared_item_fanouts f JOIN shared_items s ON s.id = f.shared_item_id WHERE s.parent_id = $1 GROUP BY f.shared_item_id`,
          [parentId],
        )
      ).rows.map((r) => [r.id, { total: r.total, applied: r.applied, pending: r.pending }]),
    );
    const refused = (
      await this.pool.query(
        `SELECT f.shared_item_id AS "itemId", f.sub_project_id AS "subProjectId", p.name, f.state, f.reason
           FROM shared_item_fanouts f JOIN shared_items s ON s.id = f.shared_item_id JOIN projects p ON p.id = f.sub_project_id
          WHERE s.parent_id = $1 AND f.state IN ('refused', 'waiting', 'not_applied') ORDER BY lower(p.name), p.id`,
        [parentId],
      )
    ).rows;
    const review = (
      await this.pool.query(
        `SELECT t.shared_item_id AS "itemId", t.project_id AS "subProjectId", p.name, t.id AS "taskId",
                to_char(t.planned_start, 'YYYY-MM-DD') AS "plannedStart", to_char(t.due_on, 'YYYY-MM-DD') AS "dueOn",
                to_char(s.planned_start, 'YYYY-MM-DD') AS "parentPlannedStart", to_char(s.due_on, 'YYYY-MM-DD') AS "parentDueOn"
           FROM tasks t JOIN shared_items s ON s.id = t.shared_item_id JOIN projects p ON p.id = t.project_id
           LEFT JOIN LATERAL (
                  SELECT e.detail FROM task_events e
                   WHERE e.task_id = t.id AND e.kind IN ('amended', 'deadline_reviewed') AND e.detail ? 'ownDates' ORDER BY e.at DESC, e.id DESC LIMIT 1) own ON true
          WHERE s.parent_id = $1 AND t.own_dates AND t.status NOT IN ('completed', 'cancelled') AND ${liveRecordSql('t')}
            -- The parent's dates when the own dates were approved (a start recorded before 11a.4 reads as none).
            AND (to_char(s.due_on, 'YYYY-MM-DD') IS DISTINCT FROM own.detail ->> 'parentDueOn'
                 OR to_char(s.planned_start, 'YYYY-MM-DD') IS DISTINCT FROM own.detail ->> 'parentPlannedStart')
          ORDER BY lower(p.name), p.id`,
        [parentId],
      )
    ).rows;
    return items.map((i) => ({
      id: i.id,
      title: i.title,
      description: i.description,
      plannedStart: i.plannedStart,
      dueOn: i.dueOn,
      stage: i.stage,
      removed: i.removed,
      authorisedAt: i.authorisedAt,
      progress: {
        ...(counts.get(i.id) ?? { total: 0, applied: 0, pending: 0 }),
        refused: refused
          .filter((r) => r.itemId === i.id && r.state === 'refused')
          .map((r) => ({ subProjectId: r.subProjectId, name: r.name, reason: REFUSAL_WORDS[r.reason as FanOutRefusal] })),
        waiting: refused
          .filter((r) => r.itemId === i.id && r.state === 'waiting')
          .map((r) => ({ subProjectId: r.subProjectId, name: r.name, reason: WAITING_WORDS[r.reason as FanOutWait] })),
        notApplied: refused
          .filter((r) => r.itemId === i.id && r.state === 'not_applied')
          .map((r) => ({ subProjectId: r.subProjectId, name: r.name, reason: NOT_APPLIED_WORDS[r.reason as FanOutNotApplied] })),
      },
      ownDatesReview: review.filter((r) => r.itemId === i.id).map(({ itemId: _item, ...r }) => r),
    }));
  }

  /**
   * `{ assigneeId | inviteEmail }`: a shared copy's first assignee (spec §14), given without approval by the sub-project's
   * lead or its Project Manager (the parent's), while the copy has none and the sub-project is Planned or Active. The
   * person is an Active participant of the sub-project, or invited by email as for any task. Recorded as `assigned` in
   * the copy's history; any later change of assignee is an amendment needing approval.
   */
  async assign(user: AuthUser, taskId: string, input: Record<string, unknown>) {
    if (!UUID.test(taskId)) throw new NotFoundException();
    const at = this.now();
    let deliver: (() => Promise<boolean>) | null = null;
    const out = await this.records.tx(async (c: PoolClient) => {
      const peek = (await c.query(`SELECT project_id FROM tasks t WHERE t.id = $1 AND ${liveRecordSql('t')}`, [taskId])).rows[0];
      if (!peek) throw new NotFoundException();
      // The parent first, then the sub-project: the lock order of every parent rule.
      await lockParentFirst(c, peek.project_id);
      const ctx = await this.access.authorize(user, 'project.view', peek.project_id, c, true);
      const task = (
        await c.query(
          `SELECT id, shared_item_id AS "sharedItemId", assignee_id AS "assigneeId", status FROM tasks t WHERE t.id = $1 AND ${liveRecordSql('t')} FOR UPDATE`,
          [taskId],
        )
      ).rows[0] as { id: string; sharedItemId: string | null; assigneeId: string | null; status: string } | undefined;
      if (!task) throw new NotFoundException();
      if (ctx.roles.length === 0) throw new ForbiddenException(GRANT_READ_ONLY);
      if (!(ctx.roles.includes('pm') || effectiveLead(ctx) === user.id)) throw new ForbiddenException(ONLY_LEAD_ASSIGNS);
      if (!task.sharedItemId) throw new ConflictException(ASSIGN_ONLY_COPIES);
      if (task.assigneeId !== null) throw new ConflictException(ALREADY_ASSIGNED);
      if (task.status !== 'not_started') throw new ConflictException(TASK_FINISHED);
      if (ctx.project.status !== 'planned' && ctx.project.status !== 'active') throw new ConflictException(ASSIGN_WHILE_OPEN);
      if (!isBlank(input.assigneeId) && !(typeof input.assigneeId === 'string' && isActiveIn(ctx, input.assigneeId))) {
        throw new BadRequestException(CHOOSE_ACTIVE_PERSON);
      }
      const who = await this.records.assignee(c, ctx, user, input, at);
      deliver = who.deliver;
      await c.query(`UPDATE tasks SET assignee_id = $2, invitation_id = $3 WHERE id = $1`, [task.id, who.userId, who.invitationId]);
      await c.query(
        `INSERT INTO task_events (id, task_id, kind, from_status, to_status, actor_id, at, detail) VALUES ($1, $2, 'assigned', $3, $3, $4, $5, $6)`,
        [uuidv7(at.getTime()), task.id, task.status, user.id, at, JSON.stringify({ assigneeId: { from: null, to: who.userId } })],
      );
      await writeAudit(c, { at, action: 'task.assigned', actorUserId: user.id, subjectType: 'project', subjectId: ctx.project.id, detail: { taskId: task.id } });
      return { task: { id: task.id, assignee: { id: who.userId } } };
    });
    const send = deliver as (() => Promise<boolean>) | null;
    return send ? { ...out, delivered: await send() } : out;
  }
}
