import { itemDiscussionEvidence, itemSourceFlags } from '../discussion/masking';
import { BadRequestException, ConflictException, ForbiddenException, HttpException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { readReason, refuseSecretsIn } from '../common/reason';
import type { Pool, PoolClient } from 'pg';
import { writeAudit } from '../audit/audit';
import { CLOCK, type AuthUser, type Clock } from '../auth/tokens';
import { outsideForNewAccount } from '../people/outside';
import { UUID, uuidv7 } from '../common/uuid7';
import { type RequestView, ChangesService } from '../changes/changes.service';
import { AlreadyAuthorised, authoriseProposalHandler } from '../changes/handlers';
import { decisionHandlers } from '../changes/decision-handlers';
import { lockPendingAuthorisation, rejectPendingAuthorisation } from '../changes/end-pending';
import { deadlineHandlers } from '../changes/deadline-handlers';
import { handoverHandler } from '../changes/handover-handler';
import { taskHandlers } from '../changes/task-handlers';
import { PG_POOL } from '../db/database.module';
import { isCalendarDate, readDue } from '../extraction/due';
import { ExtractionService } from '../extraction/extraction.service';
import { type ProjectContext, ProjectAccess, canReadContent } from '../projects/access.service';
import { audienceVisibleSql } from '../discussion/audience';
import { AudienceService } from '../discussion/audience.service';
import { copiedFromViews } from '../projects/copied-from';
import { InvitationsService } from '../projects/invitations.service';
import { GRANT_READ_ONLY } from '../projects/matrix';
import { checkNewAppointment } from '../projects/memberships.service';
import { membershipState, todayUtc8 } from '../projects/membership';
import { dueSoonEnd } from '../dashboards/due-soon';
import { isDueSoon, latestBlockNotes } from './board-fields';
import { loadEffective } from '../notifications/settings';
import { DELETED_LINK, liveRecordRefSql, liveRecordSql, notHeldSql, refuseHeld } from '../history/deleted-sql';
import { QUOTE_CHANGED_TEXT, quoteChangedItems } from '../quarantine/clean';
import { POSSIBLE_COPY_TEXT, UNDER_REVIEW_TEXT, possibleCopyLabelSql, possibleCopySql } from '../quarantine/labels';
import { type QuestionAction, type RiskAction, SEVERITIES, type Severity, questionTransition, riskTransition } from './lifecycles';
import { insertHumanProposal } from './human-proposal';
import { ESTIMATE_FOR_ACTIONS, ESTIMATE_NOT_ON_PARENT, readEffortHours } from './estimate';
import { MILESTONE_FOR_ACTIONS, MILESTONE_NOT_ON_PARENT, checkMilestone, readMilestone } from './milestone';
import { loadTaskSettings } from '../organisation/task-settings';
import { REPEATING_FOR_ACTIONS, REPEATING_NOT_MILESTONE, REPEATING_NO_START_LINKS, REPEATING_NO_PLANNED_START, REPEATING_NO_SUBTASKS, type Rule, describeRule, readRecurrence } from '../series/rules';
import { createSeries } from '../series/series-handlers';
import { seriesChangeHandlers } from '../series/change-handlers';
import { type ProposalLink, proposalLinks } from './proposal-links';
import { DESCRIPTION_FOR_ACTIONS, readTaskDescription } from './task-description';
import { NOT_ASSIGNED_NAME, TASK_ACTIONS, type TaskAction, type TaskStatus, ancestorsToReopen, parentMayComplete, taskIndicators, taskTransition } from './tasks';
import { effectiveLead } from '../projects/shared-leadership';
import { insertSharedItem, parentStageOf } from '../shared-items/fan-out';
import { evidenceCount, evidenceLines } from './evidence.service';
import { MAX_START_LINKS, TOO_MANY_START_LINKS, checkStartBeforeDue, namedTasks, readPlannedStart, readStartLinks, setStartLinks, startLinksFor } from '../forecast/links';
import { causeOrNull, shownCauses } from '../forecast/reschedule-cause';
import { personJsonSql, personSql, rowMark } from '../people/person-sql';

export const MISSING_ACCOUNTABILITY = 'The project is missing a required role, so proposals cannot be approved until it is repaired.';
export const NEEDS_ASSIGNEE = 'A task needs one assignee and a due date before it can be authorised.';
export const HUMAN_LABEL = 'Human proposal — no discussion source';
// A parent project has no tasks of its own (D144): kept in a leaf module so the change handlers can use it too.
import { NO_TASKS_ON_PARENT } from './parent-rule';
export { NO_TASKS_ON_PARENT };
export const SHARED_ITEM_NEEDS_DUE = 'A shared item needs a due date before it can be authorised.';
export const SHARED_ITEM_NO_ASSIGNEE = 'A shared item has no assignee on the parent: each sub-project gives its own copy one.';
export const SHARED_ITEM_NO_SUBTASKS = 'A shared item has no subtasks on the parent: each sub-project adds its own to its copy.';
/** A shared copy that nobody has been given yet (D144): it cannot be started or changed until it has an assignee. */
export const NOT_ASSIGNED = 'This shared task has no assignee yet. The sub-project lead or the Project Manager gives it one first.';
/** A cleaned record held in an open case (it is in view only once cleaned, see liveRecordSql): its label, or NULL. */
/** A record held in a cleaned case is under review; a record masked at once as a possible copy awaits its check (I3). */
const UNDER_REVIEW_SQL = (alias: string, kind: 'task' | 'decision' | 'question' | 'risk') =>
  `CASE WHEN ${alias}.held_case_id IS NOT NULL THEN '${UNDER_REVIEW_TEXT}' WHEN ${possibleCopySql(kind, `${alias}.id`)} THEN '${POSSIBLE_COPY_TEXT}' END AS "quarantineLabel"`;
const EMAIL = /^[^\s@]+@[^\s@][^\s@.]*\.[^\s@]+$/;

export type RecordKind = 'task' | 'decision' | 'question' | 'risk' | 'shared_item' | 'series';
export interface Created {
  record: { kind: RecordKind; id: string; subtaskIds?: string[]; firstTaskId?: string };
  delivered?: boolean;
}

/** What authorising a proposal answers: the record (made now, or already), or the request still waiting for approvers. */
export type Authorised = (Created & { created: boolean; alreadyAuthorised?: AlreadyAuthorisedBy }) | { request: RequestView; created: false; waiting: true };

/**
 * Who had already authorised a proposal when someone authorised it again (another authoriser on a stale page, or a
 * repeated click). The second person's choices (assignee, dates and so on) were not applied.
 */
export interface AlreadyAuthorisedBy {
  by: { id: string; displayName: string };
  at: string;
}

const AUTHORISED_TABLE: Record<string, string> = {
  task: 'tasks', decision: 'decisions', question: 'questions', risk: 'risks', shared_item: 'shared_items', series: 'task_series',
};

/** Most proposals authorised in one go. */
export const MAX_AUTHORISE_MANY = 100;

/** How one of several authorisations ended: made (now or before), waiting for more approvers, or refused with the single route's words. */
export type ManyResult =
  | { proposalId: string; ok: true; record: Created['record']; alreadyAuthorised?: AlreadyAuthorisedBy }
  | { proposalId: string; ok: true; waiting: true; request: RequestView }
  | { proposalId: string; ok: false; error: string };

/** What a human proposal or an approved extraction item contributes to a record. */
export interface Content {
  kind: 'action' | 'decision' | 'question' | 'risk';
  text: string;
  owner: string | null;
}

export const NEEDS_NEW_DATE = 'This task needs a new authorised due date first.';
/** Only an action becomes a task, so only an action is proposed with a planned start or the tasks it starts after. */
export const SCHEDULE_FOR_ACTIONS = 'Only an action can have a planned start or tasks it starts after.';
/** A parent has no tasks of its own, so its shared items start after nothing there (11a.4). */
export const START_LINKS_ON_PARENT = "A parent project's shared items cannot start after other tasks; set links in each sub-project.";
/** The state a "starts after" target is shown in (11a.4). */
export type StartLinkState = 'open' | 'completed' | 'cancelled' | 'deleted';
/** The task actions refused on a task marked for deadline review. */
const MARKED_REFUSES: readonly TaskAction[] = ['start', 'unblock', 'complete'];

export type Origin = { itemId: string } | { proposalId: string };
const originColumns = (o: Origin) => ('itemId' in o ? { item: o.itemId, proposal: null } : { item: null, proposal: o.proposalId });

/** A task to make, as `insertTask` takes it. */
export interface NewTask {
  parentId: string | null; depth: number; title: string; description?: string | null; assigneeId: string; ownerAsWritten: string | null; dueOn: string; invitationId: string | null;
  origin: Origin | null; followsTaskId?: string | null; plannedStart?: string | null; isMilestone?: boolean; effortHours?: number | null; seriesId?: string | null; seriesOn?: string | null;
  /** When it was authorised, if not `at`: a repeating task's copy takes the series' time (spec §8). */
  authorisedAt?: Date;
}

/**
 * The one task writer, `RecordsService.insertTask`, as a free function: the worker's daily series job (D163), which runs
 * without the application's services, makes its copies through it too.
 */
export async function insertTaskRow(c: PoolClient, ctx: ProjectContext, t: NewTask, user: AuthUser, at: Date, note: string | null): Promise<string> {
  // Every way a task is made comes here: none on a parent (authorising its action makes a shared item instead).
  if (ctx.project.isParent) throw new ConflictException(NO_TASKS_ON_PARENT);
  checkStartBeforeDue(t.plannedStart ?? null, t.dueOn);
  const id = uuidv7(at.getTime());
  const o = t.origin ? originColumns(t.origin) : { item: null, proposal: null };
  await c.query(
    `INSERT INTO tasks (id, project_id, parent_id, depth, title, assignee_id, owner_as_written, due_on, invitation_id, origin_item_id, origin_proposal_id, authorised_by, authorised_at, follows_task_id, description, planned_start, is_milestone, effort_hours, series_id, series_on)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)`,
    [id, ctx.project.id, t.parentId, t.depth, t.title, t.assigneeId, t.ownerAsWritten, t.dueOn, t.invitationId, o.item, o.proposal, user.id, t.authorisedAt ?? at, t.followsTaskId ?? null, t.description ?? null, t.plannedStart ?? null, t.isMilestone === true, t.effortHours ?? null, t.seriesId ?? null, t.seriesOn ?? null],
  );
  await c.query(`INSERT INTO task_events (id, task_id, kind, to_status, note, actor_id, at) VALUES ($1, $2, 'authorised', 'not_started', $3, $4, $5)`, [
    uuidv7(at.getTime()), id, note, user.id, at,
  ]);
  return id;
}

/** People who currently belong to the project (Scheduled or Active), the ones a record can name. */
const isProjectPerson = (ctx: ProjectContext, userId: unknown): userId is string =>
  typeof userId === 'string' && UUID.test(userId) && ctx.rows.some((m) => m.userId === userId && ['scheduled', 'active'].includes(membershipState(m, ctx.today)));

/** Whether someone holds an Active membership of any role in the project today. */
export const isActiveIn = (ctx: ProjectContext, userId: string): boolean =>
  ctx.rows.some((m) => m.userId === userId && membershipState(m, ctx.today) === 'active');

/**
 * Of a proposal's stored "starts after" ids, those that are live tasks of the project now (neither Deleted nor held and
 * uncleaned), in their order. A proposal's links are checked only for their form when proposed, so a stored id may since
 * have been held, or never have been this project's: it is never shown, counted or used.
 */
async function liveStartLinks(db: Pool | PoolClient, projectId: string, lists: Array<string[] | null | undefined>): Promise<string[][]> {
  const ids = [...new Set(lists.flatMap((l) => l ?? []))];
  const live = new Set(
    ids.length === 0
      ? []
      : (await db.query<{ id: string }>(`SELECT t.id FROM tasks t WHERE t.id = ANY($1::uuid[]) AND t.project_id = $2 AND ${liveRecordSql('t')}`, [ids, projectId])).rows.map((r) => r.id),
  );
  return lists.map((l) => (l ?? []).filter((id) => live.has(id)));
}

/**
 * A history's "starts after" changes are stored as task ids (11a.4); they are read back named as this reader may see
 * them: by the shown title, as a deleted record, or as "a task you cannot see".
 */
async function nameStartLinkHistory(db: Pool, history: Array<{ detail: unknown }>): Promise<void> {
  type Links = { added: string[]; removed: string[] };
  const linked = history.map((h) => (h.detail as { startsAfter?: Links } | null)?.startsAfter).filter((x): x is Links => !!x);
  if (linked.length === 0) return;
  const names = await namedTasks(db, [...new Set(linked.flatMap((l) => [...l.added, ...l.removed]))]);
  const named = (ids: string[]) => ids.map((id) => names.get(id) as { id: string | null; title: string });
  for (const h of history) {
    const d = h.detail as { startsAfter?: Links } | null;
    if (d?.startsAfter) h.detail = { ...d, startsAfter: { added: named(d.startsAfter.added), removed: named(d.startsAfter.removed) } };
  }
}

/**
 * A reschedule's history entry keeps the task it started after by id only (11a.4); it is read back worded as this reader
 * may see it, the id dropped once that task is not visible.
 */
async function nameRescheduleHistory(db: Pool, projectId: string, history: Array<{ kind: string; detail: unknown }>): Promise<void> {
  const entries = history.filter((h) => h.kind === 'amended' && !!(h.detail as { rescheduleBatch?: unknown } | null)?.rescheduleBatch);
  if (entries.length === 0) return;
  const causeIn = (d: Record<string, unknown>) =>
    causeOrNull('lateDays' in d ? { kind: 'pushed', afterTaskId: d.afterTaskId ?? null, lateDays: d.lateDays } : { kind: 'overdue' });
  const shownList = await shownCauses(db, entries.map((h) => ({ cause: causeIn(h.detail as Record<string, unknown>), projectId })));
  entries.forEach((h, i) => {
    const c = shownList[i];
    if (!c) return;
    const d = h.detail as Record<string, unknown>;
    h.detail = { ...d, ...(c.cause.kind === 'pushed' ? { afterTaskId: c.cause.afterTaskId } : {}), rescheduleReason: c.reason };
  });
}

@Injectable()
export class RecordsService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CLOCK) private readonly now: Clock,
    private readonly access: ProjectAccess,
    private readonly extraction: ExtractionService,
    private readonly invitations: InvitationsService,
    private readonly changes: ChangesService,
    private readonly audiences: AudienceService,
  ) {
    changes.register(authoriseProposalHandler({ records: this, extraction }));
    for (const h of taskHandlers({ records: this })) changes.register(h);
    for (const h of decisionHandlers()) changes.register(h);
    changes.register(handoverHandler());
    for (const h of deadlineHandlers()) changes.register(h);
    // Changing and stopping a repeating task (D163).
    for (const h of seriesChangeHandlers({ records: this })) changes.register(h);
  }

  async tx<T>(work: (c: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const out = await work(client);
      await client.query('COMMIT');
      return out;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  /** The record a proposal already made, if any (a task counts by its top-level row). */
  async existingRecord(c: PoolClient | Pool, origin: Origin): Promise<Created['record'] | null> {
    const col = 'itemId' in origin ? 'origin_item_id' : 'origin_proposal_id';
    const id = 'itemId' in origin ? origin.itemId : origin.proposalId;
    const { rows } = await c.query(
      `SELECT 'task' AS kind, id FROM tasks WHERE ${col} = $1 AND depth = 0
       UNION ALL SELECT 'decision', id FROM decisions WHERE ${col} = $1
       UNION ALL SELECT 'question', id FROM questions WHERE ${col} = $1
       UNION ALL SELECT 'risk', id FROM risks WHERE ${col} = $1
       UNION ALL SELECT 'shared_item', id FROM shared_items WHERE ${col} = $1
       ${'itemId' in origin ? '' : `UNION ALL SELECT 'series', id FROM task_series WHERE origin_proposal_id = $1`}`,
      [id],
    );
    return rows[0] ? { kind: rows[0].kind, id: rows[0].id } : null;
  }

  /** `existingRecord` of many people's proposals at once, by proposal. */
  private async recordsOfProposals(proposalIds: string[]): Promise<Map<string, Created['record']>> {
    const { rows } = await this.pool.query(
      `SELECT 'task' AS kind, id, origin_proposal_id AS proposal FROM tasks WHERE origin_proposal_id = ANY($1::uuid[]) AND depth = 0
       UNION ALL SELECT 'decision', id, origin_proposal_id FROM decisions WHERE origin_proposal_id = ANY($1::uuid[])
       UNION ALL SELECT 'question', id, origin_proposal_id FROM questions WHERE origin_proposal_id = ANY($1::uuid[])
       UNION ALL SELECT 'risk', id, origin_proposal_id FROM risks WHERE origin_proposal_id = ANY($1::uuid[])
       UNION ALL SELECT 'shared_item', id, origin_proposal_id FROM shared_items WHERE origin_proposal_id = ANY($1::uuid[])
       UNION ALL SELECT 'series', id, origin_proposal_id FROM task_series WHERE origin_proposal_id = ANY($1::uuid[])`,
      [proposalIds],
    );
    return new Map(rows.map((r) => [r.proposal as string, { kind: r.kind, id: r.id }]));
  }

  /** Authorise one extraction proposal: approve it and create its record, once (V1.0 proposals §7), through an authorise_proposal request. */
  async authoriseItem(user: AuthUser, runId: string, itemId: string, body: Record<string, unknown>): Promise<Authorised> {
    if (!UUID.test(itemId)) throw new NotFoundException();
    const projectId = await this.access.projectOfRun(runId);
    const item = (await this.pool.query(`SELECT run_id, source_version_id AS "versionId", held_case_id AS "heldCaseId" FROM extraction_items WHERE id = $1`, [itemId])).rows[0];
    if (!item || item.run_id !== runId) throw new NotFoundException();
    // Someone outside the note's audience finds nothing, before any other answer.
    const sourceId = (await this.pool.query(`SELECT source_id FROM source_versions WHERE id = $1`, [item.versionId])).rows[0]?.source_id;
    if (!sourceId) throw new NotFoundException();
    await this.audiences.assertSourceReadable(user, sourceId);
    refuseHeld(item);
    return this.authoriseThrough(user, projectId, 'extraction_item', itemId, body);
  }

  /**
   * The authoriser's click submits an authorise_proposal request and is its first approval. When that completes the
   * count the record is made at once (2a's 201); otherwise the request waits for more approvers (202). A proposal
   * that already has its record answers with it (200).
   */
  private async authoriseThrough(user: AuthUser, projectId: string, targetKind: 'extraction_item' | 'human_proposal', targetId: string, body: Record<string, unknown>): Promise<Authorised> {
    try {
      const out = await this.changes.submit(user, projectId, { kind: 'authorise_proposal', targetKind, targetId, terms: body }, { approveNow: true });
      if (out.applied?.record) {
        return { record: out.applied.record, created: true, ...(out.applied.delivered !== undefined ? { delivered: out.applied.delivered } : {}) };
      }
      return { request: out.request, created: false, waiting: true };
    } catch (err) {
      if (err instanceof AlreadyAuthorised) {
        const by = await this.authorisedBy(err.record);
        return { record: err.record, created: false, ...(by ? { alreadyAuthorised: by } : {}) };
      }
      throw err;
    }
  }

  /** Who authorised a record and when, for the answer to a second authorisation. */
  private async authorisedBy(record: Created['record']): Promise<AlreadyAuthorisedBy | null> {
    const table = AUTHORISED_TABLE[record.kind];
    if (!table) return null;
    const row = (
      await this.pool.query(
        `SELECT r.authorised_by AS id, u.display_name AS name, r.authorised_at AS at FROM ${table} r JOIN users u ON u.id = r.authorised_by WHERE r.id = $1`,
        [record.id],
      )
    ).rows[0];
    return row ? { by: { id: row.id as string, displayName: row.name as string }, at: (row.at as Date).toISOString() } : null;
  }

  /** Resolve a task assignee: a project person, or an eligible email (account made Invited, invitation issued). */
  async assignee(c: PoolClient, ctx: ProjectContext, user: AuthUser, body: Record<string, unknown>, at: Date) {
    if (body.assigneeId !== undefined && body.assigneeId !== null && body.assigneeId !== '') {
      if (!isProjectPerson(ctx, body.assigneeId)) throw new BadRequestException(NEEDS_ASSIGNEE);
      return { userId: body.assigneeId as string, invitationId: null as string | null, deliver: null as null | (() => Promise<boolean>) };
    }
    const email = typeof body.inviteEmail === 'string' ? body.inviteEmail.trim().toLowerCase() : '';
    if (!EMAIL.test(email)) throw new BadRequestException(NEEDS_ASSIGNEE);
    const existing = (await c.query(`SELECT id, status FROM users WHERE email = $1`, [email])).rows[0];
    if (existing && isProjectPerson(ctx, existing.id)) return { userId: existing.id as string, invitationId: null, deliver: null };
    if (existing?.status === 'disabled') throw new BadRequestException('That account is disabled; an Administrator must enable it first.');
    if (existing) {
      // The same checks as inviting from the People tab: an expired or held Member is extended or restored there.
      try {
        checkNewAppointment(ctx, { userId: existing.id, role: 'member', startsOn: ctx.today, expiresOn: null, revokedAt: null });
      } catch {
        throw new ConflictException('This person already has a Member appointment here; extend or restore it on the People tab, then choose them.');
      }
    }
    const inv = await this.invitations.issueMemberInvitation(c, ctx.project.id, email, user.id, ctx.today, at);
    let userId = existing?.id as string | undefined;
    if (!userId) {
      // The assignee needs an account to be named on the task; it stays Invited until their first sign-in.
      userId = uuidv7(at.getTime());
      await c.query(
        `INSERT INTO users (id, email, display_name, role, status, outside, created_at, updated_at) VALUES ($1, $2, $3, 'member', 'invited', $5, $4, $4)`,
        [userId, email, email.split('@')[0], at, await outsideForNewAccount(c, email)],
      );
      await writeAudit(c, { at, action: 'user.created_for_task', actorUserId: user.id, subjectType: 'user', subjectId: userId });
    }
    return { userId, invitationId: inv.id, deliver: inv.deliver };
  }

  dueOf(v: unknown): string {
    if (typeof v !== 'string' || !isCalendarDate(v)) throw new BadRequestException(NEEDS_ASSIGNEE);
    return v;
  }

  /** Every task is made here (or by `insertTaskRow`, which this calls and the worker's daily series job uses). */
  async insertTask(c: PoolClient, ctx: ProjectContext, t: NewTask, user: AuthUser, at: Date, note: string | null): Promise<string> {
    return insertTaskRow(c, ctx, t, user, at, note);
  }

  /** Create the record for an approved proposal, in the caller's transaction. */
  async createFrom(
    c: PoolClient,
    ctx: ProjectContext,
    origin: Origin,
    content: Content,
    body: Record<string, unknown>,
    user: AuthUser,
    at: Date,
    /** The authorising change request, when there is one: a series keeps it so its copies name every approver. */
    requestId: string | null = null,
  ): Promise<{ record: Created['record']; deliver: (() => Promise<boolean>) | null }> {
    const o = originColumns(origin);
    const id = uuidv7(at.getTime());
    let record: Created['record'];
    let deliver: (() => Promise<boolean>) | null = null;
    switch (content.kind) {
      case 'action': {
        if (ctx.project.isParent) {
          // A project that became a parent after the proposal was made takes no tasks: the recurrence is refused, not dropped.
          if ('proposalId' in origin && (await c.query(`SELECT 1 FROM human_proposals WHERE id = $1 AND recurrence IS NOT NULL`, [origin.proposalId])).rowCount) throw new ConflictException(NO_TASKS_ON_PARENT);
          record = await this.sharedItemFrom(c, ctx, origin, content, body, user, at);
          break;
        }
        const who = await this.assignee(c, ctx, user, body, at);
        const dueOn = this.dueOf(body.dueOn);
        deliver = who.deliver;
        const proposed = 'proposalId' in origin
          ? (await c.query(`SELECT follows_task_id AS follows, description, to_char(planned_start, 'YYYY-MM-DD') AS "plannedStart", starts_after AS "startsAfter", is_milestone AS "isMilestone", effort_hours::float8 AS "effortHours", recurrence FROM human_proposals WHERE id = $1`, [origin.proposalId])).rows[0]
          : undefined;
        const follows = (proposed?.follows as string | null | undefined) ?? null;
        // The authoriser's description stands, blank included; when they give none, the proposer's is used.
        const description = body.description === undefined ? ((proposed?.description as string | null | undefined) ?? null) : readTaskDescription(body.description);
        // The authoriser's planned start and links stand, none included; when they give none, the proposer's are used
        // (and checked now: a proposal's links are checked when it is authorised).
        const plannedStart = body.plannedStart === undefined ? ((proposed?.plannedStart as string | null | undefined) ?? null) : readPlannedStart(body.plannedStart);
        // The authoriser's list is checked as given; of the proposer's, only the tasks still live in this project are used.
        const startsAfter = readStartLinks(
          body.startsAfter === undefined ? (await liveStartLinks(c, ctx.project.id, [proposed?.startsAfter as string[] | undefined]))[0] : body.startsAfter,
        );
        // The authoriser's choice stands when given; otherwise the proposer's (D159).
        const isMilestone = readMilestone(body.isMilestone) ?? proposed?.isMilestone === true;
        // The authoriser's estimate stands when given (null removes it); otherwise the proposer's (D160).
        const effortHours = body.effortHours === undefined ? ((proposed?.effortHours as number | null | undefined) ?? null) : readEffortHours(body.effortHours);
        const subs = Array.isArray(body.subtasks) ? (body.subtasks as Array<Record<string, unknown>>) : [];
        checkMilestone({ isMilestone, depth: 0, plannedStart, hasSubtasks: subs.length > 0 });
        if (proposed?.recurrence) {
          // A repeating task (D163): authorising makes the series once, and the copies that are due now.
          if (isMilestone) throw new BadRequestException(REPEATING_NOT_MILESTONE);
          if (subs.length > 0) throw new BadRequestException(REPEATING_NO_SUBTASKS);
          if (startsAfter.length > 0) throw new BadRequestException(REPEATING_NO_START_LINKS);
          // A copy's dates come from the series alone: a planned start would be dropped, so it is refused.
          if (plannedStart !== null) throw new BadRequestException(REPEATING_NO_PLANNED_START);
          const made = await createSeries(
            this, c, ctx,
            { proposalId: (origin as { proposalId: string }).proposalId, title: content.text, description, assigneeId: who.userId, invitationId: who.invitationId, effortHours, recurrence: readRecurrence(proposed.recurrence), firstDue: dueOn, requestId },
            user, at,
          );
          record = { kind: 'series', id: made.id, ...(made.firstTaskId ? { firstTaskId: made.firstTaskId } : {}) };
          break;
        }
        const taskId = await this.insertTask(
          c, ctx,
          { parentId: null, depth: 0, title: content.text, description, assigneeId: who.userId, ownerAsWritten: content.owner, dueOn, invitationId: who.invitationId, origin, followsTaskId: follows, plannedStart, isMilestone, effortHours },
          user, at, null,
        );
        if (startsAfter.length > 0) await setStartLinks(c, ctx, taskId, startsAfter, user.id, at);
        const subtaskIds: string[] = [];
        for (const s of subs) {
          const title = typeof s.title === 'string' ? s.title.trim() : '';
          if (title === '') throw new BadRequestException('Each subtask needs a title.');
          const sub = await this.assignee(c, ctx, user, s, at);
          const subDeliver = sub.deliver;
          if (subDeliver) {
            const prev = deliver;
            deliver = async () => ((prev ? await prev() : true) && (await subDeliver()));
          }
          subtaskIds.push(
            await this.insertTask(
              c, ctx,
              { parentId: taskId, depth: 1, title, description: readTaskDescription(s.description), assigneeId: sub.userId, ownerAsWritten: null, dueOn: this.dueOf(s.dueOn), invitationId: sub.invitationId, origin: null, effortHours: readEffortHours(s.effortHours) },
              user, at, 'Split at authorisation',
            ),
          );
        }
        record = { kind: 'task', id: taskId, subtaskIds };
        break;
      }
      case 'question': {
        const requester = body.requesterId === undefined || body.requesterId === null || body.requesterId === '' ? user.id : body.requesterId;
        if (requester !== user.id && !isProjectPerson(ctx, requester)) throw new BadRequestException('Choose the requester from the project\'s people.');
        await c.query(
          `INSERT INTO questions (id, project_id, text, requester_id, origin_item_id, origin_proposal_id, authorised_by, authorised_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [id, ctx.project.id, content.text, requester, o.item, o.proposal, user.id, at],
        );
        record = { kind: 'question', id };
        break;
      }
      case 'risk': {
        if (!SEVERITIES.includes(body.severity as Severity)) throw new BadRequestException('Choose a severity.');
        const responsible = body.responsibleId === undefined || body.responsibleId === null || body.responsibleId === '' ? null : body.responsibleId;
        if (responsible !== null && !isProjectPerson(ctx, responsible)) throw new BadRequestException('Choose the responsible person from the project\'s people.');
        const reviewOn = body.reviewOn === undefined || body.reviewOn === null || body.reviewOn === '' ? null : body.reviewOn;
        if (reviewOn !== null && !isCalendarDate(reviewOn)) throw new BadRequestException('Dates must be in the form YYYY-MM-DD.');
        await c.query(
          `INSERT INTO risks (id, project_id, description, severity, responsible_id, review_on, origin_item_id, origin_proposal_id, authorised_by, authorised_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [id, ctx.project.id, content.text, body.severity, responsible, reviewOn, o.item, o.proposal, user.id, at],
        );
        record = { kind: 'risk', id };
        break;
      }
      case 'decision': {
        const rationale = typeof body.rationale === 'string' && body.rationale.trim() !== '' ? body.rationale.trim().slice(0, 4000) : null;
        await c.query(
          `INSERT INTO decisions (id, project_id, statement, rationale, origin_item_id, origin_proposal_id, authorised_by, authorised_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [id, ctx.project.id, content.text, rationale, o.item, o.proposal, user.id, at],
        );
        record = { kind: 'decision', id };
        break;
      }
    }
    await writeAudit(c, { at, action: `record.authorised`, actorUserId: user.id, subjectType: 'project', subjectId: ctx.project.id, detail: { kind: record.kind, id: record.id, ...('itemId' in origin ? { itemId: origin.itemId } : { proposalId: origin.proposalId }) } });
    return { record, deliver };
  }

  /**
   * A parent's people's action, authorised (D144, spec §6): a shared item with no assignee, which reaches every Planned
   * or Active sub-project through the queue. AI proposals and anything with an assignee or subtasks are refused.
   */
  private async sharedItemFrom(c: PoolClient, ctx: ProjectContext, origin: Origin, content: Content, body: Record<string, unknown>, user: AuthUser, at: Date) {
    const given = (v: unknown) => v !== undefined && v !== null && v !== '';
    if (readMilestone(body.isMilestone) === true) throw new BadRequestException(MILESTONE_NOT_ON_PARENT);
    if (readEffortHours(body.effortHours) !== null) throw new BadRequestException(ESTIMATE_NOT_ON_PARENT);
    if (given(body.assigneeId) || given(body.inviteEmail)) throw new BadRequestException(SHARED_ITEM_NO_ASSIGNEE);
    if (Array.isArray(body.subtasks) && body.subtasks.length > 0) throw new BadRequestException(SHARED_ITEM_NO_SUBTASKS);
    if (typeof body.dueOn !== 'string' || !isCalendarDate(body.dueOn)) throw new BadRequestException(SHARED_ITEM_NEEDS_DUE);
    // An AI proposal (from the parent's announcements space, D144 spec §10) has no description of its own.
    const proposed = 'proposalId' in origin
      ? (await c.query(`SELECT description, to_char(planned_start, 'YYYY-MM-DD') AS "plannedStart", starts_after AS "startsAfter" FROM human_proposals WHERE id = $1`, [origin.proposalId])).rows[0]
      : undefined;
    const description = body.description === undefined ? ((proposed?.description as string | null | undefined) ?? null) : readTaskDescription(body.description);
    // As for a task: the authoriser's planned start stands, none included; when they give none, the proposer's is used.
    const plannedStart = body.plannedStart === undefined ? ((proposed?.plannedStart as string | null | undefined) ?? null) : readPlannedStart(body.plannedStart);
    checkStartBeforeDue(plannedStart, body.dueOn);
    // A parent has no tasks to start after: each sub-project links its own copy (11a.4).
    const links: unknown = body.startsAfter === undefined ? (await liveStartLinks(c, ctx.project.id, [proposed?.startsAfter as string[] | undefined]))[0] : body.startsAfter;
    if (links !== null && !(Array.isArray(links) && links.length === 0)) throw new BadRequestException(START_LINKS_ON_PARENT);
    const stageId = await parentStageOf(c, ctx.project.id, body.stageId);
    const id = await insertSharedItem(
      c, { parentId: ctx.project.id, origin, title: content.text, description, plannedStart, dueOn: body.dueOn, stageId }, user.id, at,
    );
    return { kind: 'shared_item' as const, id };
  }

  /** A person's own proposal without a discussion source (V1.0 proposals §4). */
  async propose(user: AuthUser, projectId: string, input: Record<string, unknown>) {
    const kind = input.kind;
    if (!['action', 'decision', 'question', 'risk'].includes(kind as string)) throw new BadRequestException('Choose action, decision, question or risk.');
    const text = typeof input.text === 'string' ? input.text.trim() : '';
    if (text === '' || text.length > 2000) throw new BadRequestException('Write the proposal (up to 2000 characters).');
    const description = readTaskDescription(input.description);
    if (description !== null && kind !== 'action') throw new BadRequestException(DESCRIPTION_FOR_ACTIONS);
    // A planned start and the tasks it starts after (11a.4): only the form is checked here; the links are checked
    // against the project when the proposal is authorised.
    const plannedStart = input.plannedStart === undefined ? null : readPlannedStart(input.plannedStart);
    const startsAfter = input.startsAfter === undefined ? [] : readStartLinks(input.startsAfter);
    if ((plannedStart !== null || startsAfter.length > 0) && kind !== 'action') throw new BadRequestException(SCHEDULE_FOR_ACTIONS);
    if (startsAfter.length > MAX_START_LINKS) throw new BadRequestException(TOO_MANY_START_LINKS);
    // A milestone (D159): an action only, with no planned start.
    const isMilestone = readMilestone(input.isMilestone) ?? false;
    if (isMilestone && kind !== 'action') throw new BadRequestException(MILESTONE_FOR_ACTIONS);
    checkMilestone({ isMilestone, depth: 0, plannedStart, hasSubtasks: false });
    // An estimate (D160): hours, on an action only.
    const effortHours = readEffortHours(input.effortHours);
    if (effortHours !== null && kind !== 'action') throw new BadRequestException(ESTIMATE_FOR_ACTIONS);
    // A repeating task (D163): an action that is not a milestone, with no subtasks and nothing it starts after.
    const recurrence = input.recurrence === undefined || input.recurrence === null ? null : readRecurrence(input.recurrence);
    if (recurrence) {
      if (kind !== 'action') throw new BadRequestException(REPEATING_FOR_ACTIONS);
      if (isMilestone) throw new BadRequestException(REPEATING_NOT_MILESTONE);
      if (Array.isArray(input.subtasks) && input.subtasks.length > 0) throw new BadRequestException(REPEATING_NO_SUBTASKS);
      if (startsAfter.length > 0) throw new BadRequestException(REPEATING_NO_START_LINKS);
      if (plannedStart !== null) throw new BadRequestException(REPEATING_NO_PLANNED_START);
    }
    const opt = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v.trim().slice(0, 200) : null);
    const at = this.now();
    return this.tx(async (c) => {
      await this.access.authorize(user, 'proposal.submit', projectId, c, true);
      if (recurrence && (await c.query(`SELECT 1 FROM projects WHERE id = $1 AND is_parent`, [projectId])).rows.length > 0) throw new ConflictException(NO_TASKS_ON_PARENT);
      if (isMilestone || effortHours !== null) {
        // A parent's shared items carry neither a milestone mark nor an estimate.
        const parent = (await c.query(`SELECT 1 FROM projects WHERE id = $1 AND is_parent`, [projectId])).rows.length > 0;
        if (parent && isMilestone) throw new BadRequestException(MILESTONE_NOT_ON_PARENT);
        if (parent) throw new BadRequestException(ESTIMATE_NOT_ON_PARENT);
      }
      const id = await insertHumanProposal(c, { projectId, kind: kind as string, text, description, owner: opt(input.owner), due: opt(input.due), plannedStart, startsAfter, isMilestone, effortHours, recurrence }, user.id, at);
      return { proposal: { id, kind, text } };
    });
  }

  /** A cancelled task offers a follow-up: a people's proposal that, once authorised, becomes a task linked to it (spec 4.3). */
  async followUp(user: AuthUser, taskId: string, input: Record<string, unknown>) {
    const text = typeof input.text === 'string' ? input.text.trim() : '';
    if (text === '' || text.length > 2000) throw new BadRequestException('Write the proposal (up to 2000 characters).');
    const description = readTaskDescription(input.description);
    const opt = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v.trim().slice(0, 200) : null);
    const at = this.now();
    return this.tx(async (c) => {
      const { ctx, task } = await this.taskContext(c, user, taskId, true);
      await this.access.authorize(user, 'proposal.submit', ctx.project.id, c, true);
      if (task.status !== 'cancelled') throw new ConflictException('A follow-up task can be proposed only for a cancelled task.');
      const id = await insertHumanProposal(
        c, { projectId: ctx.project.id, kind: 'action', text, description, owner: opt(input.owner), due: opt(input.due), followsTaskId: task.id }, user.id, at,
      );
      return { proposal: { id, kind: 'action', text, followsTaskId: task.id } };
    });
  }

  async proposals(user: AuthUser, projectId: string) {
    await this.access.authorize(user, 'project.view', projectId);
    const { rows } = await this.pool.query(
      `SELECT h.id, h.kind, h.text, h.description, h.owner, h.due, u.display_name AS "proposedBy", ${personSql('u', 'proposedBy')}, h.proposed_at AS "proposedAt",
              h.review_status AS "reviewStatus", h.reject_reason AS "rejectReason", h.follows_task_id AS "followsTaskId",
              h.proposed_subtasks AS "proposedSubtasks", h.copied_from_project_id AS "copiedFromId",
              to_char(h.planned_start, 'YYYY-MM-DD') AS "plannedStart", h.starts_after AS "startsAfter", h.is_milestone AS "isMilestone", h.effort_hours::float8 AS "effortHours", h.recurrence,
              h.import_batch_id AS "importBatchId", h.import_line AS "importLine", h.import_ref AS "importRef", h.assignee_id AS "assigneeId",
              h.invite_email AS "inviteEmail", to_char(h.due_on, 'YYYY-MM-DD') AS "dueOn",
              ${possibleCopyLabelSql('human_proposal', 'h.id')}
         FROM human_proposals h JOIN users u ON u.id = h.proposed_by
        -- A withdrawn proposal (an import taken back, D161) is no longer a proposal: never listed or counted as waiting.
        WHERE h.project_id = $1 AND ${notHeldSql('h')} AND h.review_status <> 'withdrawn'
        -- An import's rows share one moment and random ids within it: they come in the order of the file's lines.
        ORDER BY h.proposed_at, h.import_batch_id NULLS FIRST, h.import_line, h.id`,
      [projectId],
    );
    // Only the proposed links to tasks live in this project now: a held or foreign one is never counted or pre-chosen.
    // An imported row's links are rows of its batch (proposal ids, call 8): kept apart as importStartsAfter.
    const links = await liveStartLinks(this.pool, projectId, rows.map((r) => (r.importBatchId ? null : (r.startsAfter as string[] | null))));
    rows.forEach((r, i) => {
      r.importStartsAfter = r.importBatchId ? ((r.startsAfter as string[] | null) ?? []) : [];
      r.startsAfter = links[i];
    });
    const copiedFrom = await copiedFromViews(this.pool, this.access, user, rows.map((r) => r.copiedFromId as string | null));
    const records = await this.recordsOfProposals(rows.map((r) => r.id as string));
    const out = [];
    for (const { copiedFromId, ...r } of rows) {
      // The written due, read against the day it was proposed (UTC+8), so the Authorise form can pre-fill the date.
      const dueReading = readDue({ due: r.due, dueEvent: null, meetingDate: todayUtc8(new Date(r.proposedAt)) });
      out.push({ ...r, copiedFrom: copiedFrom(copiedFromId), dueReading, label: HUMAN_LABEL, record: records.get(r.id) ?? null, recordOpens: false });
    }
    // Whether each record is in view today (neither Deleted nor held), so that its link leads somewhere.
    const live = await this.pool.query<{ id: string }>(
      `SELECT x.id FROM unnest($1::text[], $2::uuid[]) AS x(kind, id) WHERE ${liveRecordRefSql('x.kind', 'x.id')}`,
      [out.map((p) => p.record?.kind ?? null), out.map((p) => p.record?.id ?? null)],
    );
    const opens = new Set(live.rows.map((r) => r.id));
    for (const p of out) p.recordOpens = p.record !== null && opens.has(p.record.id);
    return { proposals: out };
  }

  /** Locks a human proposal and returns it with its project (404 when unknown). */
  private async lockProposal(c: PoolClient, proposalId: string) {
    if (!UUID.test(proposalId)) throw new NotFoundException();
    const p = (await c.query(`SELECT id, project_id, kind, text, owner, review_status, held_case_id FROM human_proposals WHERE id = $1`, [proposalId])).rows[0];
    if (!p) throw new NotFoundException();
    // Held is refused by the caller once it has authorised (404 before 409 for an outsider; final review M3).
    return p as { id: string; project_id: string; kind: Content['kind']; text: string; owner: string | null; review_status: string; held_case_id: string | null };
  }

  async authoriseProposal(user: AuthUser, proposalId: string, body: Record<string, unknown>): Promise<Authorised> {
    if (!UUID.test(proposalId)) throw new NotFoundException();
    const p = (await this.pool.query(`SELECT project_id, held_case_id FROM human_proposals WHERE id = $1`, [proposalId])).rows[0];
    if (!p) throw new NotFoundException();
    await this.access.authorize(user, 'project.view', p.project_id);
    refuseHeld(p);
    return this.authoriseThrough(user, p.project_id, 'human_proposal', proposalId, body);
  }

  /**
   * Authorises several of one project's people's proposals, each exactly as `authoriseProposal` does it and on its own:
   * one that is refused is named and undoes none of the others (D140).
   */
  async authoriseMany(user: AuthUser, projectId: string, input: Record<string, unknown>): Promise<{ results: ManyResult[] }> {
    await this.access.authorize(user, 'proposal.review', projectId);
    const items = input.items;
    if (!Array.isArray(items) || items.length === 0) throw new BadRequestException('Choose the proposals to authorise.');
    if (items.length > MAX_AUTHORISE_MANY) throw new BadRequestException(`At most ${MAX_AUTHORISE_MANY} proposals can be authorised at once; you chose ${items.length}.`);
    const results: ManyResult[] = [];
    for (const raw of items as unknown[]) {
      const item = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
      const { proposalId: given, ...terms } = item;
      const proposalId = typeof given === 'string' ? given : '';
      const here = UUID.test(proposalId) && (await this.pool.query(`SELECT 1 FROM human_proposals WHERE id = $1 AND project_id = $2`, [proposalId, projectId])).rowCount;
      if (!here) {
        results.push({ proposalId, ok: false, error: 'That proposal was not found.' });
        continue;
      }
      try {
        const done = await this.authoriseProposal(user, proposalId, terms);
        results.push(
          'waiting' in done
            ? { proposalId, ok: true, waiting: true, request: done.request }
            : { proposalId, ok: true, record: done.record, ...(done.alreadyAuthorised ? { alreadyAuthorised: done.alreadyAuthorised } : {}) },
        );
      } catch (err) {
        // A refusal keeps its own words; one without any (a bare 404) or a failure says what to do. Never a value in the log.
        const said = err instanceof HttpException && err.message !== 'Not Found' ? err.message : null;
        if (!(err instanceof HttpException)) new Logger('Records').error(`One of several proposals could not be authorised (${(err as { code?: string }).code ?? (err as Error).name})`);
        results.push({ proposalId, ok: false, error: said ?? 'This one could not be authorised. Load the page again and try it on its own.' });
      }
    }
    return { results };
  }

  async rejectProposal(user: AuthUser, proposalId: string, input: Record<string, unknown>) {
    const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
    readReason(reason, 'a reason', { refusal: 'A reason is required.' });
    const at = this.now();
    return this.tx(async (c) => {
      const peek = await this.lockProposal(c, proposalId);
      await this.access.authorize(user, 'proposal.review', peek.project_id, c, true);
      refuseHeld(peek);
      await lockPendingAuthorisation(c, 'human_proposal', proposalId);
      const p = (await c.query(`SELECT review_status FROM human_proposals WHERE id = $1 FOR UPDATE`, [proposalId])).rows[0];
      if (p.review_status !== 'pending') throw new ConflictException('Only a proposal waiting for review can be rejected.');
      await c.query(`UPDATE human_proposals SET review_status = 'rejected', reviewed_by = $2, reviewed_at = $3, reject_reason = $4 WHERE id = $1`, [proposalId, user.id, at, reason]);
      await rejectPendingAuthorisation(c, 'human_proposal', proposalId, user.id, at, reason);
      await writeAudit(c, { at, action: 'proposal.rejected', actorUserId: user.id, subjectType: 'project', subjectId: peek.project_id, detail: { proposalId } });
      return { proposal: { id: proposalId, reviewStatus: 'rejected' } };
    });
  }

  /** A refused change becomes 400 (missing input), 403 (not this person's to make) or 409 (state or rule). */
  static refusal(reason: string): never {
    if (reason === 'A note is required.' || reason.startsWith('Write ')) throw new BadRequestException(reason);
    if (reason.startsWith('Only ')) throw new ForbiddenException(reason);
    throw new ConflictException(reason);
  }

  /** Loads a task's project (a participant or grant holder may read it; changes are checked by the rules). */
  private async taskContext(c: PoolClient | Pool, user: AuthUser, taskId: string, lock: boolean) {
    if (!UUID.test(taskId)) throw new NotFoundException();
    // A Deleted (or held) task does not exist for direct requests and changes (history spec 4.3).
    const row = (await c.query(`SELECT project_id FROM tasks t WHERE t.id = $1 AND ${liveRecordSql('t')}`, [taskId])).rows[0];
    if (!row) throw new NotFoundException();
    const ctx = await this.access.authorize(user, 'project.view', row.project_id, c, lock);
    const task = (
      await c.query(
        `SELECT id, parent_id AS "parentId", depth, assignee_id AS "assigneeId", status, to_char(due_on, 'YYYY-MM-DD') AS "dueOn"
           FROM tasks t WHERE t.id = $1 AND ${liveRecordSql('t')} ${lock ? 'FOR UPDATE' : ''}`,
        [taskId],
      )
    ).rows[0] as { id: string; parentId: string | null; depth: number; assigneeId: string | null; status: TaskStatus; dueOn: string } | undefined;
    // Deleted between the two reads (the project lock is taken by then for a change).
    if (!task) throw new NotFoundException();
    return { ctx, task };
  }

  /** Start, block, unblock, complete or reopen one task (V1.0 task lifecycle §3, §5). */
  async taskAction(user: AuthUser, taskId: string, action: TaskAction, input: Record<string, unknown>) {
    const note = typeof input.note === 'string' ? input.note.trim() : null;
    const overrideReason = typeof input.overrideReason === 'string' && input.overrideReason.trim() !== '' ? input.overrideReason.trim() : null;
    refuseSecretsIn([note, overrideReason]);
    const at = this.now();
    return this.tx(async (c) => {
      const { ctx, task } = await this.taskContext(c, user, taskId, true);
      if (ctx.roles.length === 0) throw new ForbiddenException(GRANT_READ_ONLY);
      if (task.assigneeId === null) throw new ConflictException(NOT_ASSIGNED);
      const verdict = taskTransition({
        action,
        status: task.status,
        actor: { isAssignee: task.assigneeId === user.id, roles: ctx.roles },
        projectStatus: ctx.project.status,
        assigneeActive: isActiveIn(ctx, task.assigneeId),
        note,
      });
      if (!verdict.allowed) RecordsService.refusal(verdict.reason);
      // A task marked for deadline review needs a new authorised date before it starts, resumes or completes (spec §7).
      if (MARKED_REFUSES.includes(action) && (await c.query(`SELECT deadline_review_required FROM tasks WHERE id = $1`, [task.id])).rows[0].deadline_review_required) {
        RecordsService.refusal(NEEDS_NEW_DATE);
      }
      let override = false;
      if (action === 'complete') {
        // A Deleted subtask counts for nothing (history spec 4.3: out of progress counts).
        const children = (await c.query(`SELECT status FROM tasks t WHERE t.parent_id = $1 AND ${liveRecordSql('t')}`, [task.id])).rows.map((r) => r.status as TaskStatus);
        const parentRule = parentMayComplete(children, overrideReason, ctx.roles);
        if (!parentRule.allowed) RecordsService.refusal(parentRule.reason);
        override = parentRule.override;
      }
      const change = async (id: string, from: TaskStatus, to: TaskStatus, kind: string, why: string | null, overrideWhy: string | null) => {
        await c.query(`UPDATE tasks SET status = $2, completed_at = CASE WHEN $2 = 'completed' THEN $3::timestamptz ELSE NULL END WHERE id = $1`, [id, to, at]);
        await c.query(
          `INSERT INTO task_events (id, task_id, kind, from_status, to_status, note, override_reason, actor_id, at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [uuidv7(at.getTime()), id, kind, from, to, why, overrideWhy, user.id, at],
        );
      };
      const KIND: Record<TaskAction, string> = { start: 'started', block: 'blocked', unblock: 'unblocked', complete: 'completed', reopen: 'reopened' };
      await change(task.id, task.status, verdict.to, KIND[action], note, override ? overrideReason : null);
      if (action === 'reopen') {
        // A reopened subtask reopens its completed parent (and grandparent) in the same action.
        const chain: Array<{ id: string; status: TaskStatus }> = [];
        let parentId = task.parentId;
        while (parentId) {
          const p = (await c.query(`SELECT id, parent_id, status FROM tasks WHERE id = $1 FOR UPDATE`, [parentId])).rows[0];
          chain.push({ id: p.id, status: p.status });
          parentId = p.parent_id;
        }
        for (const id of ancestorsToReopen(chain)) await change(id, 'completed', 'in_progress', 'reopened', note, null);
      }
      await writeAudit(c, { at, action: `task.${KIND[action]}`, actorUserId: user.id, subjectType: 'project', subjectId: ctx.project.id, detail: { taskId: task.id } });
      return { task: { id: task.id, status: verdict.to } };
    });
  }

  /** Loads a question or risk with its project under lock; anyone who may read the project gets this far. */
  private async recordContext(c: PoolClient, user: AuthUser, table: 'questions' | 'risks', id: string) {
    if (!UUID.test(id)) throw new NotFoundException();
    const row = (await c.query(`SELECT project_id FROM ${table} x WHERE x.id = $1 AND ${liveRecordSql('x')}`, [id])).rows[0];
    if (!row) throw new NotFoundException();
    const ctx = await this.access.authorize(user, 'project.view', row.project_id, c, true);
    const rec = (await c.query(`SELECT * FROM ${table} x WHERE x.id = $1 AND ${liveRecordSql('x')} FOR UPDATE`, [id])).rows[0];
    if (!rec) throw new NotFoundException();
    return { ctx, rec };
  }

  private async recordEvent(
    c: PoolClient,
    kind: 'question' | 'risk',
    id: string,
    event: string,
    from: string,
    to: string,
    note: string | null,
    actorId: string,
    at: Date,
    detail: Record<string, { from: unknown; to: unknown }> | null = null,
  ) {
    await c.query(
      `INSERT INTO record_events (id, record_kind, record_id, kind, from_status, to_status, note, actor_id, at, detail) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [uuidv7(at.getTime()), kind, id, event, from, to, note, actorId, at, detail === null ? null : JSON.stringify(detail)],
    );
  }

  /** Answer, resolve, reopen or withdraw a question (V1.0 questions §3). */
  async questionAction(user: AuthUser, id: string, action: QuestionAction, input: Record<string, unknown>) {
    const text = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);
    const note = action === 'answer' ? text(input.text) : action === 'resolve' ? text(input.note) ?? '' : text(input.reason);
    refuseSecretsIn(note);
    const at = this.now();
    return this.tx(async (c) => {
      const { ctx, rec } = await this.recordContext(c, user, 'questions', id);
      if (ctx.roles.length === 0) throw new ForbiddenException(GRANT_READ_ONLY);
      const verdict = questionTransition({
        action,
        status: rec.status,
        actor: { isRequester: rec.requester_id === user.id, roles: ctx.roles, active: isActiveIn(ctx, user.id) },
        projectStatus: ctx.project.status,
        note,
      });
      if (!verdict.allowed) RecordsService.refusal(verdict.reason);
      if (action === 'answer') {
        await c.query(`INSERT INTO question_answers (id, question_id, answer, author_id, at) VALUES ($1, $2, $3, $4, $5)`, [uuidv7(at.getTime()), id, note, user.id, at]);
      }
      await c.query(`UPDATE questions SET status = $2 WHERE id = $1`, [id, verdict.to]);
      const EVENT: Record<QuestionAction, string> = { answer: 'answered', resolve: 'resolved', reopen: 'reopened', withdraw: 'withdrawn' };
      await this.recordEvent(c, 'question', id, EVENT[action], rec.status, verdict.to, action === 'answer' ? null : note, user.id, at);
      await writeAudit(c, { at, action: `question.${EVENT[action]}`, actorUserId: user.id, subjectType: 'project', subjectId: ctx.project.id, detail: { questionId: id } });
      return { question: { id, status: verdict.to } };
    });
  }

  /** Mitigate, update, accept, resolve or reopen a risk (V1.0 risks §5, §9). */
  async riskAction(user: AuthUser, id: string, action: RiskAction, input: Record<string, unknown>) {
    const note = typeof input.note === 'string' && input.note.trim() !== '' ? input.note.trim() : null;
    refuseSecretsIn(note);
    const at = this.now();
    return this.tx(async (c) => {
      const { ctx, rec } = await this.recordContext(c, user, 'risks', id);
      if (ctx.roles.length === 0) throw new ForbiddenException(GRANT_READ_ONLY);
      // Only mitigating, updating and accepting change the responsible person, review date or mitigation.
      const fieldsChange = action === 'mitigate' || action === 'update' || action === 'accept';
      if (!fieldsChange) input = { note: input.note };
      const responsible = input.responsibleId === undefined ? rec.responsible_id : input.responsibleId === null || input.responsibleId === '' ? null : input.responsibleId;
      if (responsible !== null && responsible !== rec.responsible_id && !isProjectPerson(ctx, responsible)) {
        throw new BadRequestException('Choose the responsible person from the project\'s people.');
      }
      const reviewOnIn = input.reviewOn === undefined ? undefined : input.reviewOn === null || input.reviewOn === '' ? null : input.reviewOn;
      if (reviewOnIn !== undefined && reviewOnIn !== null && !isCalendarDate(reviewOnIn)) throw new BadRequestException('Dates must be in the form YYYY-MM-DD.');
      const reviewOn = reviewOnIn === undefined ? rec.review_on : reviewOnIn;
      const verdict = riskTransition({
        action,
        status: rec.status,
        actor: { isResponsible: rec.responsible_id === user.id, roles: ctx.roles },
        projectStatus: ctx.project.status,
        note,
        responsibleSet: responsible !== null,
        reviewOnSet: reviewOn !== null,
      });
      if (!verdict.allowed) RecordsService.refusal(verdict.reason);
      const mitigation = typeof input.mitigation === 'string' && input.mitigation.trim() !== '' ? input.mitigation.trim().slice(0, 4000) : rec.mitigation;
      const day = (d: unknown) => (d instanceof Date ? todayUtc8(d) : (d as string | null));
      const before = { responsible: rec.responsible_id as string | null, reviewOn: rec.review_on === null ? null : String(day(rec.review_on)).slice(0, 10), mitigation: rec.mitigation as string | null };
      const after = { responsible: responsible as string | null, reviewOn: reviewOn === null ? null : String(day(reviewOn)).slice(0, 10), mitigation };
      const detail: Record<string, { from: unknown; to: unknown }> = {};
      for (const k of ['responsible', 'reviewOn', 'mitigation'] as const) if (before[k] !== after[k]) detail[k] = { from: before[k], to: after[k] };
      await c.query(`UPDATE risks SET status = $2, responsible_id = $3, review_on = $4, mitigation = $5 WHERE id = $1`, [id, verdict.to, responsible, reviewOn, mitigation]);
      const EVENT: Record<RiskAction, string> = { mitigate: 'mitigating', update: 'updated', accept: 'accepted', resolve: 'resolved', reopen: 'reopened' };
      await this.recordEvent(c, 'risk', id, EVENT[action], rec.status, verdict.to, note, user.id, at, Object.keys(detail).length > 0 ? detail : null);
      await writeAudit(c, { at, action: `risk.${EVENT[action]}`, actorUserId: user.id, subjectType: 'project', subjectId: ctx.project.id, detail: { riskId: id } });
      return { risk: { id, status: verdict.to } };
    });
  }

  /** One task with everything its page shows (D133); the parent and subtasks are those in the viewer's own task views. */
  async getTask(user: AuthUser, taskId: string) {
    const { ctx, task } = await this.taskContext(this.pool, user, taskId, false);
    const tasks = await this.taskViews(ctx, user, await this.openFlags(ctx), await proposalLinks(this.pool, ctx, user.id));
    const view = tasks.find((t) => t.id === task.id);
    if (!view) throw new NotFoundException();
    const more = (
      await this.pool.query(
        `SELECT t.description, u.display_name AS "authorisedBy", ${personSql('u', 'authorisedBy')}, t.authorised_at AS "authorisedAt" FROM tasks t JOIN users u ON u.id = t.authorised_by WHERE t.id = $1`,
        [task.id],
      )
    ).rows[0];
    // Everyone whose approval made the task (each approver of its authorise_proposal request, in order), so a task
    // authorised by two or three people names them all (D161).
    const approvers = (
      await this.pool.query(
        `SELECT u.display_name AS name, ${personSql('u')}, a.at
           FROM tasks t JOIN change_requests r ON r.kind = 'authorise_proposal' AND r.status = 'authorised'
                AND r.target_kind IN ('human_proposal', 'extraction_item') AND r.target_id = COALESCE(t.origin_proposal_id, t.origin_item_id)
           JOIN approvals a ON a.request_id = r.id AND a.version = r.version JOIN users u ON u.id = a.approver_id
          WHERE t.id = $1 AND t.depth = 0 ORDER BY a.at, a.id`,
        [task.id],
      )
    ).rows.map((a) => ({ name: a.name as string, at: a.at as Date, ...rowMark(a) }));
    const history = (
      await this.pool.query(
        `SELECT e.kind, e.from_status AS "from", e.to_status AS "to", e.note, e.override_reason AS "overrideReason", e.detail, u.display_name AS actor, ${personSql('u', 'actor')}, e.at
           FROM task_events e JOIN users u ON u.id = e.actor_id WHERE e.task_id = $1 ORDER BY e.at, e.id`,
        [taskId],
      )
    ).rows;
    await nameStartLinkHistory(this.pool, history);
    await nameRescheduleHistory(this.pool, ctx.project.id, history);
    const parent = tasks.find((t) => t.id === view.parentId);
    // A parent this viewer's lists do not show (held or Deleted) is not shown through its subtask either.
    const ownOnly = parent ? {} : { parentId: null, dueAfterParent: false, parentCancelled: false };
    // Due soon comes with the view: the same code as the list (D139). The page keeps showing the block's reason even under a label.
    const block = view.status === 'blocked' ? history.filter((h) => h.kind === 'blocked').at(-1) : undefined;
    return {
      // The hours in a working day, so the page shows an estimate in days (C129).
      hoursPerDay: (await loadTaskSettings(this.pool)).hoursPerDay,
      task: { ...view, ...ownOnly, description: more.description as string | null },
      history,
      parent: parent ? { id: parent.id, title: parent.title } : null,
      subtasks: tasks.filter((t) => t.parentId === view.id).map((t) => ({ id: t.id, title: t.title, status: t.status, dueOn: t.dueOn, effortHours: t.effortHours })),
      authorised: { by: more.authorisedBy as string, at: more.authorisedAt as Date, approvers },
      blocked: block ? { reason: block.note as string | null, by: block.actor as string, at: block.at as Date } : null,
      proposal: view.proposal,
      // Each line named only for a reader who may open it; otherwise "Evidence you cannot open" (D144, spec §7).
      evidence: await evidenceLines(this.pool, this.audiences, ctx, user, task.id),
    };
  }

  /** Every record of a project, for participants and grant holders (V1.0: read follows project access). */
  async list(user: AuthUser, projectId: string) {
    const ctx = await this.access.authorize(user, 'project.view', projectId);
    return this.listFor(ctx, user);
  }

  /** The project's open review flags, by record. */
  private async openFlags(ctx: ProjectContext) {
    const open = (
      await this.pool.query(
        `SELECT f.id, f.record_kind AS kind, f.record_id AS "recordId", f.raised_at AS "raisedAt",
                CASE WHEN ${liveRecordSql('d')} THEN json_build_object('id', d.id, 'statement', d.statement, 'status', d.status)
                     ELSE json_build_object('id', NULL, 'statement', '${DELETED_LINK}', 'status', d.status) END AS decision
           FROM review_flags f JOIN decisions d ON d.id = f.decision_id
          WHERE f.project_id = $1 AND f.cleared_at IS NULL AND ${liveRecordRefSql('f.record_kind', 'f.record_id')} ORDER BY f.raised_at, f.id`,
        [ctx.project.id],
      )
    ).rows;
    return (kind: string, id: string) => open.filter((f) => f.kind === kind && f.recordId === id).map((f) => ({ id: f.id, decision: f.decision, raisedAt: f.raisedAt }));
  }

  /** Every live task of the project as this viewer sees it, by due date. */
  private async taskViews(ctx: ProjectContext, user: AuthUser, flagsOf: Awaited<ReturnType<RecordsService['openFlags']>>, links: Map<string, ProposalLink>) {
    const tasks = (
      await this.pool.query(
        `SELECT t.id, t.parent_id AS "parentId", t.depth, t.title, t.assignee_id AS "assigneeId", COALESCE(u.display_name, '${NOT_ASSIGNED_NAME}') AS "assigneeName", ${personSql('u', 'assignee')},
                t.shared_item_id AS "sharedItemId", t.own_dates AS "ownDates",
                t.owner_as_written AS "ownerAsWritten", to_char(t.due_on, 'YYYY-MM-DD') AS "dueOn", t.status,
                to_char(t.planned_start, 'YYYY-MM-DD') AS "plannedStart", t.is_milestone AS "isMilestone", t.effort_hours::float8 AS "effortHours",
                CASE WHEN se.id IS NULL THEN NULL ELSE json_build_object('id', se.id, 'title', se.title, 'rule', se.rule, 'untilOn', to_char(se.until_on, 'YYYY-MM-DD'), 'maxCount', se.max_count, 'status', se.status, 'leadDays', se.lead_days) END AS series,
                to_char(p.due_on, 'YYYY-MM-DD') AS "parentDueOn",
                CASE WHEN i.id IS NULL THEN NULL WHEN i.status = 'invited' AND i.expires_at <= $4 THEN 'expired' ELSE i.status END AS "invitationStatus",
                x.quote, x.id AS "itemId",
                COALESCE(${audienceVisibleSql('qa', '$2', '$3')}, true) AS "evidenceVisible", p.status AS "parentStatus",
                CASE WHEN fo.id IS NULL THEN NULL WHEN NOT ${liveRecordSql('fo')} THEN json_build_object('id', NULL, 'title', '${DELETED_LINK}')
                     ELSE json_build_object('id', fo.id, 'title', fo.title) END AS follows,
                (SELECT CASE WHEN ${liveRecordSql('n')} THEN json_build_object('id', n.id, 'title', n.title) ELSE json_build_object('id', NULL, 'title', '${DELETED_LINK}') END
                   FROM tasks n WHERE n.follows_task_id = t.id ORDER BY n.authorised_at, n.id LIMIT 1) AS "followedBy",
                EXISTS (SELECT 1 FROM change_requests r WHERE r.target_kind = 'task' AND r.target_id = t.id AND r.status = 'pending') AS "changeWaiting",
                t.deadline_review_required AS "deadlineReviewRequired",
                to_char(t.completed_at AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD') AS "completedOn",
                ${UNDER_REVIEW_SQL('t', 'task')}
           FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id
           LEFT JOIN tasks p ON p.id = t.parent_id
           LEFT JOIN task_series se ON se.id = t.series_id
           LEFT JOIN tasks fo ON fo.id = t.follows_task_id
           LEFT JOIN invitations i ON i.id = t.invitation_id
           LEFT JOIN extraction_items x ON x.id = t.origin_item_id AND x.held_case_id IS NULL
           LEFT JOIN extraction_runs xr ON xr.id = x.run_id
           LEFT JOIN source_versions xv ON xv.id = xr.source_version_id
           LEFT JOIN sources xs ON xs.id = xv.source_id
           LEFT JOIN audiences qa ON qa.id = xs.audience_id
          WHERE t.project_id = $1 AND ${liveRecordSql('t')}
          ORDER BY t.due_on, t.authorised_at, t.id`,
        [ctx.project.id, user.id, ctx.today, this.now()],
      )
    ).rows;
    const itemIds = tasks.filter((t) => t.itemId).map((t) => t.itemId as string);
    const [flags, evidence, quoteChanged, blockNotes, calendar, evidenceCounts, startLinks] = await Promise.all([
      itemSourceFlags(this.pool, itemIds),
      itemDiscussionEvidence(this.pool, itemIds),
      quoteChangedItems(this.pool, itemIds),
      latestBlockNotes(this.pool, tasks.filter((t) => t.status === 'blocked' && !t.quarantineLabel).map((t) => t.id as string)),
      loadEffective(this.pool, ctx.project.id),
      evidenceCount(this.pool, tasks.map((t) => t.id as string)),
      startLinksFor(this.pool, tasks.map((t) => t.id as string)),
    ]);
    const soonEnd = dueSoonEnd(ctx.today, calendar.cal);
    // Who may give a shared copy its first assignee here: the sub-project's lead or the Project Manager (spec §14).
    const assigner = ctx.roles.includes('pm') || (effectiveLead(ctx) !== null && effectiveLead(ctx) === user.id);
    const mayAssignNow = assigner && (ctx.project.status === 'planned' || ctx.project.status === 'active');
    return tasks.map((t) => ({
      id: t.id,
      parentId: t.parentId,
      depth: t.depth,
      title: t.title,
      // "Not assigned" stands where a name would (a shared copy before its first assignee).
      assignee: { id: (t.assigneeId ?? null) as string | null, displayName: t.assigneeName as string, ...rowMark(t, 'assignee') },
      notAssigned: t.assigneeId === null,
      sharedItemId: (t.sharedItemId ?? null) as string | null,
      ownDates: t.ownDates as boolean,
      mayAssign: t.assigneeId === null && t.sharedItemId !== null && t.status === 'not_started' && mayAssignNow,
      ownerAsWritten: t.ownerAsWritten,
      dueOn: t.dueOn,
      plannedStart: (t.plannedStart ?? null) as string | null,
      isMilestone: t.isMilestone as boolean,
      // The repeating task a copy belongs to (D163), else null.
      // `description` is its rule and end in words ("every Monday, until 30 Jun 2027"), as the task page shows it.
      series: t.series ? { ...t.series, description: describeRule(t.series.rule as Rule, t.series.untilOn ? { until: t.series.untilOn } : { count: t.series.maxCount }) } as {
        id: string; title: string; description: string; rule: unknown; untilOn: string | null; maxCount: number | null; status: string; leadDays: number;
      } : null,
      // Planned hours (D160), as a number; null when there is no estimate.
      effortHours: t.effortHours === null || t.effortHours === undefined ? null : Number(t.effortHours),
      // What it starts after (11a.4): a task held for review and not yet cleaned is never listed.
      startsAfter: (startLinks.get(t.id) ?? []).map((l) => ({
        id: l.id,
        title: l.title,
        state: (l.status === 'completed' || l.status === 'cancelled' || l.status === 'deleted' ? l.status : 'open') as StartLinkState,
      })),
      status: t.status as TaskStatus,
      dueSoon: isDueSoon(t, ctx.today, soonEnd),
      completedOn: t.status === 'completed' ? (t.completedOn as string | null) : null,
      // The latest block's note while Blocked; never one that sits under an under-review label.
      blockedReason: t.status === 'blocked' && !t.quarantineLabel ? (blockNotes.get(t.id) ?? null) : null,
      ...taskIndicators({
        status: t.status,
        dueOn: t.dueOn,
        parentDueOn: t.parentDueOn,
        // An unassigned copy waits for nobody's membership: "Not assigned" says what it needs.
        assigneeActive: t.assigneeId === null || isActiveIn(ctx, t.assigneeId),
        invitationStatus: t.invitationStatus,
        today: ctx.today,
        deadlineReviewRequired: t.deadlineReviewRequired,
      }),
      // Outside a restricted source's audience the quote is withheld, and so is what it would reveal (spec 6.3).
      source: t.quote ? (t.evidenceVisible && canReadContent(ctx) ? { quote: flags.get(t.itemId) ? null : (t.quote as string), quoteMasked: flags.get(t.itemId) ?? null, sourceFlag: flags.get(t.itemId) ?? null, discussionEvidence: evidence.get(t.itemId) ?? null, quoteChanged: quoteChanged.has(t.itemId) ? QUOTE_CHANGED_TEXT : null } : { restricted: true as const }) : null,
      changeWaiting: t.changeWaiting as boolean,
      quarantineLabel: (t.quarantineLabel ?? null) as string | null,
      parentCancelled: t.parentStatus === 'cancelled' && t.status !== 'cancelled' && t.status !== 'completed',
      follows: (t.follows ?? null) as { id: string; title: string } | null,
      followedBy: (t.followedBy ?? null) as { id: string; title: string } | null,
      // What this viewer may do now (notes are asked for when they act).
      mayAct: ctx.roles.length === 0 || t.status === 'cancelled' || t.assigneeId === null ? [] : TASK_ACTIONS.filter(
        (action) =>
          !(t.deadlineReviewRequired && MARKED_REFUSES.includes(action)) &&
          taskTransition({
            action,
            status: t.status,
            actor: { isAssignee: t.assigneeId === user.id, roles: ctx.roles },
            projectStatus: ctx.project.status,
            assigneeActive: isActiveIn(ctx, t.assigneeId),
            note: 'x',
          }).allowed,
      ),
      proposal: links.get(t.id) ?? null,
      reviewFlags: flagsOf('task', t.id),
      // How many evidence lines the task has: a count, never names (D144, spec §7).
      evidenceCount: evidenceCounts.get(t.id) ?? 0,
    }));
  }

  async listFor(ctx: ProjectContext, user: AuthUser) {
    const flagsOf = await this.openFlags(ctx);
    const links = await proposalLinks(this.pool, ctx, user.id);
    const view = await this.taskViews(ctx, user, flagsOf, links);
    // Top-level tasks by due date, each followed by its subtasks (and theirs).
    const byParent = new Map<string | null, typeof view>();
    for (const v of view) byParent.set(v.parentId, [...(byParent.get(v.parentId) ?? []), v]);
    const ordered: typeof view = [];
    const walk = (parent: string | null) => {
      for (const v of byParent.get(parent) ?? []) {
        ordered.push(v);
        walk(v.id);
      }
    };
    walk(null);
    const decisions = (
      await this.pool.query(
        `SELECT d.id, d.statement, d.rationale, d.status, u.display_name AS "authorisedBy", ${personSql('u', 'authorisedBy')}, d.authorised_at AS "authorisedAt", ${UNDER_REVIEW_SQL('d', 'decision')},
                CASE WHEN o.id IS NULL THEN NULL WHEN NOT ${liveRecordSql('o')} THEN json_build_object('id', NULL, 'statement', '${DELETED_LINK}')
                     ELSE json_build_object('id', o.id, 'statement', o.statement) END AS replaces,
                (SELECT CASE WHEN ${liveRecordSql('n')} THEN json_build_object('id', n.id, 'statement', n.statement) ELSE json_build_object('id', NULL, 'statement', '${DELETED_LINK}') END
                   FROM decisions n WHERE n.replaces_id = d.id ORDER BY n.authorised_at, n.id LIMIT 1) AS "replacedBy",
                EXISTS (SELECT 1 FROM change_requests r WHERE r.target_kind = 'decision' AND r.target_id = d.id AND r.status = 'pending') AS "changeWaiting"
           FROM decisions d JOIN users u ON u.id = d.authorised_by LEFT JOIN decisions o ON o.id = d.replaces_id
          WHERE d.project_id = $1 AND ${liveRecordSql('d')} ORDER BY d.authorised_at, d.id`,
        [ctx.project.id],
      )
    ).rows.map((d) => ({
      ...d,
      // Only an Owner or Sponsor changes a decision, and only an Active one while the project is Active.
      mayAct: d.status === 'active' && ctx.project.status === 'active' && ctx.roles.some((r) => r === 'owner' || r === 'sponsor') ? ['supersede', 'withdraw'] : [],
    }));
    const questions = (
      await this.pool.query(
        `SELECT q.id, q.text, q.status, json_build_object('id', r.id, 'displayName', r.display_name, ${personJsonSql('r')}) AS requester, ${UNDER_REVIEW_SQL('q', 'question')},
                COALESCE((SELECT json_agg(json_build_object('answer', a.answer, 'author', au.display_name, ${personJsonSql('au')}, 'at', a.at) ORDER BY a.at, a.id)
                            FROM question_answers a JOIN users au ON au.id = a.author_id WHERE a.question_id = q.id), '[]') AS answers
           FROM questions q JOIN users r ON r.id = q.requester_id WHERE q.project_id = $1 AND ${liveRecordSql('q')} ORDER BY q.authorised_at, q.id`,
        [ctx.project.id],
      )
    ).rows.map((q) => {
      const actor = { isRequester: q.requester.id === user.id, roles: ctx.roles, active: isActiveIn(ctx, user.id) };
      const actions: QuestionAction[] = ['answer', 'resolve', 'reopen', 'withdraw'];
      return { ...q, mayAct: ctx.roles.length === 0 ? [] : actions.filter((action) => questionTransition({ action, status: q.status, actor, projectStatus: ctx.project.status, note: 'x' }).allowed) };
    });
    const risks = (
      await this.pool.query(
        `SELECT k.id, k.description, k.severity, k.status, k.mitigation, to_char(k.review_on, 'YYYY-MM-DD') AS "reviewOn", ${UNDER_REVIEW_SQL('k', 'risk')},
                CASE WHEN r.id IS NULL THEN NULL ELSE json_build_object('id', r.id, 'displayName', r.display_name, ${personJsonSql('r')}) END AS responsible,
                (SELECT json_build_object('projectId', e.detail->>'fromProjectId', 'name', e.detail->>'fromProjectName') FROM record_events e
                  WHERE e.record_kind = 'risk' AND e.record_id = k.id AND e.kind = 'handed_over_from' ORDER BY e.at DESC, e.id DESC LIMIT 1) AS "handedOverFrom",
                (SELECT json_build_object('projectId', e.detail->>'toProjectId', 'name', e.detail->>'toProjectName') FROM record_events e
                  WHERE e.record_kind = 'risk' AND e.record_id = k.id AND e.kind = 'handed_over_to' ORDER BY e.at DESC, e.id DESC LIMIT 1) AS "handedOverTo"
           FROM risks k LEFT JOIN users r ON r.id = k.responsible_id WHERE k.project_id = $1 AND ${liveRecordSql('k')} ORDER BY k.authorised_at, k.id`,
        [ctx.project.id],
      )
    ).rows.map((k) => {
      const actor = { isResponsible: k.responsible?.id === user.id, roles: ctx.roles };
      const actions: RiskAction[] = ['mitigate', 'update', 'accept', 'resolve', 'reopen'];
      const mayAct = ctx.roles.length === 0 ? [] : actions.filter(
        (action) => riskTransition({ action, status: k.status, actor, projectStatus: ctx.project.status, note: 'x', responsibleSet: true, reviewOnSet: true }).allowed,
      );
      return { ...k, mayAct };
    });
    return {
      hoursPerDay: (await loadTaskSettings(this.pool)).hoursPerDay,
      tasks: ordered,
      decisions: decisions.map((x) => ({ ...x, proposal: links.get(x.id) ?? null })),
      questions: questions.map((x) => ({ ...x, proposal: links.get(x.id) ?? null, reviewFlags: flagsOf('question', x.id) })),
      risks: risks.map((x) => ({ ...x, proposal: links.get(x.id) ?? null, reviewFlags: flagsOf('risk', x.id) })),
    };
  }
}
