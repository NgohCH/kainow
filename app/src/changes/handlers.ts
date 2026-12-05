import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import type { AuthUser } from '../auth/tokens';
import type { ExtractionService } from '../extraction/extraction.service';
import { AUTHORISED_MESSAGE } from '../extraction/extraction.service';
import { type ProjectContext } from '../projects/access.service';
import { decide } from '../projects/matrix';
import { liveRecordSql } from '../history/deleted-sql';
import type { Created, RecordsService } from '../records/records.service';
import { NO_TASKS_ON_PARENT } from '../records/parent-rule';
import { ESTIMATE_FOR_ACTIONS, readEffortHours } from '../records/estimate';
import { DESCRIPTION_FOR_ACTIONS, readTaskDescription } from '../records/task-description';
import type { ChangeKind } from './rules';

export type TargetKind =
  | 'extraction_item' | 'human_proposal' | 'task' | 'decision' | 'risk' | 'output_version' | 'project_budget' | 'expenditure' | 'shared_item' | 'task_series';

/** The target of a request as loaded (and locked) by ChangesService: its columns, camel-cased where named, plus projectId. */
export type Row = Record<string, any>;

/** One change_requests row. */
export interface RequestRow {
  id: string;
  projectId: string;
  kind: ChangeKind;
  targetKind: TargetKind;
  targetId: string;
  batchId: string | null;
  version: number;
  requiredApprovals: number;
  status: 'pending' | 'authorised' | 'rejected' | 'withdrawn' | 'superseded';
  submittedBy: string;
  submittedAt: Date;
  decidedBy: string | null;
  decidedAt: Date | null;
  reason: string | null;
}

/**
 * One kind of change. `validate` checks the terms against the target as it is now and returns them normalised (it
 * changes nothing); `apply` makes the change, in the transaction of the approval that completes the count, with the
 * request already marked authorised (`request.decidedBy` is that approver). `mayPropose` returns null when this
 * person may propose it, else the refusal.
 */
export interface ChangeHandler {
  kind: ChangeKind;
  targetKind: TargetKind;
  validate(c: PoolClient, ctx: ProjectContext, target: Row, terms: Record<string, unknown>, user: AuthUser, at: Date): Promise<Record<string, unknown>>;
  apply(
    c: PoolClient,
    ctx: ProjectContext,
    target: Row,
    terms: Record<string, unknown>,
    request: RequestRow,
    at: Date,
  ): Promise<{ record?: Created['record']; deliver?: () => Promise<boolean> }>;
  mayPropose(ctx: ProjectContext, target: Row, user: AuthUser): string | null;
  /** True when an approver may change the terms while approving (risk hand-over only). */
  editableOnApproval?: boolean;
  /** Which target kinds this handler accepts, when more than its `targetKind`. */
  targetKinds?: readonly TargetKind[];
  /** True when the target belongs to another project than the request (risk hand-over: the closing project's risk). */
  targetInOtherProject?: boolean;
  /**
   * Runs in the submitting transaction once the request exists (and before any approval given with it), whichever route
   * submitted it: for what must be recorded whenever this kind of change is asked for.
   */
  afterSubmit?(c: PoolClient, ctx: ProjectContext, target: Row, request: RequestRow, at: Date): Promise<void>;
  /**
   * `validate` for the moment just before `apply`, in the same transaction (the approval that completes the count):
   * it may leave out the checks `apply` makes anyway with the same words (authorising: building the record twice).
   */
  validateBeforeApply?(c: PoolClient, ctx: ProjectContext, target: Row, terms: Record<string, unknown>, user: AuthUser, at: Date): Promise<Record<string, unknown>>;
  /** The refusal (400) when the terms are not complete enough to approve, else null. Checked on every approval. */
  readyToApprove?(terms: Record<string, unknown>): string | null;
  /**
   * Why nobody can approve this kind of change in the project now, from the project's own state (finance changes while
   * Financial Tracking is not Enabled), else null. Added to the shared approval blocks: refused with 409 on approve and
   * shown as the request's `why` (with `mayApprove` false) in the list.
   */
  approvalBlockedBy?(db: Pool | PoolClient, ctx: ProjectContext): Promise<string | null>;
}

/**
 * Handlers that need nothing but the transaction. Handlers that need application services are registered on
 * ChangesService by the module that owns those services (see RecordsService), so each running application uses
 * its own services.
 */
export const HANDLERS = {} as Record<ChangeKind, ChangeHandler>;

/** The proposal already has its record (a repeated click): 2a answers 200 with it. */
export class AlreadyAuthorised extends ConflictException {
  constructor(readonly record: Created['record']) {
    super(AUTHORISED_MESSAGE);
  }
}

/** 2a's authorise body: what the authoriser chose. */
const AUTHORISE_TERMS = [
  'assigneeId', 'inviteEmail', 'dueOn', 'subtasks', 'responsibleId', 'severity', 'reviewOn', 'requesterId', 'rationale', 'sourceVersionId', 'occurrence', 'description',
  // A shared item's stage on a parent (D144).
  'stageId',
  // A task's planned start and the tasks it starts after (11a.4): they override the proposal's.
  'plannedStart', 'startsAfter',
  // A milestone (D159): the authoriser may mark or unmark it.
  'isMilestone',
  // An estimate in hours (D160): the authoriser may set, change or remove it.
  'effortHours',
] as const;

/** The person who decided a request, as an AuthUser read in full (the outside mark too), for the work done on approval. */
export async function decidedBy(c: PoolClient, request: RequestRow): Promise<AuthUser> {
  const { rows } = await c.query(`SELECT id, email, display_name AS "displayName", role, outside FROM users WHERE id = $1`, [request.decidedBy]);
  return (rows[0] as AuthUser | undefined) ?? ({ id: request.decidedBy as string, email: '', displayName: '', role: 'member', outside: false } as AuthUser);
}

/** Runs `work` and undoes whatever it wrote, keeping its refusal. */
export async function dryRun<T>(c: PoolClient, work: () => Promise<T>): Promise<T> {
  await c.query('SAVEPOINT change_validate');
  try {
    return await work();
  } finally {
    await c.query('ROLLBACK TO SAVEPOINT change_validate');
    await c.query('RELEASE SAVEPOINT change_validate');
  }
}

/** A people's proposal that was withdrawn (an import taken back, D161) is not authorised. */
export const PROPOSAL_WITHDRAWN = 'This proposal was withdrawn.';
/** An imported row whose row it starts after has no task yet (D161, call 8). */
export const waitsForRow = (line: number | string): string => `Waits for row ${line}`;

/**
 * An imported proposal's terms, read from its own row (D161: the file's values are the terms, never the client's): the
 * assignee, due date, planned start, milestone mark, estimate, description and subtasks. Its links are not here: they
 * are proposal ids, resolved by `importedLinks` only when the task is made.
 */
export async function importedTerms(c: PoolClient, proposalId: string): Promise<Record<string, unknown>> {
  const p = (
    await c.query(
      `SELECT assignee_id AS "assigneeId", invite_email AS "inviteEmail", to_char(due_on, 'YYYY-MM-DD') AS "dueOn", to_char(planned_start, 'YYYY-MM-DD') AS "plannedStart",
              is_milestone AS "isMilestone", effort_hours::float8 AS "effortHours", description, proposed_subtasks AS "subtasks"
         FROM human_proposals WHERE id = $1`,
      [proposalId],
    )
  ).rows[0];
  if (!p) throw new ConflictException('This proposal is no longer there.');
  const who = (x: { assigneeId?: string | null; inviteEmail?: string | null }) => (x.assigneeId ? { assigneeId: x.assigneeId } : x.inviteEmail ? { inviteEmail: x.inviteEmail } : {});
  const subs = (Array.isArray(p.subtasks) ? p.subtasks : []) as Array<Record<string, unknown>>;
  return {
    ...who(p),
    dueOn: p.dueOn,
    plannedStart: p.plannedStart,
    isMilestone: p.isMilestone === true,
    effortHours: p.effortHours,
    description: p.description,
    subtasks: subs.map((s) => ({
      title: s.title,
      description: s.description ?? null,
      dueOn: s.dueOn ?? s.due ?? null,
      ...who(s as { assigneeId?: string; inviteEmail?: string }),
      ...(s.effortHours !== undefined && s.effortHours !== null ? { effortHours: s.effortHours } : {}),
    })),
  };
}

/**
 * The tasks an imported proposal starts after: each linked row's task, by `tasks.origin_proposal_id` (call 8). A linked
 * row with no task yet refuses with "Waits for row N"; a link that names no row of the batch refuses too, so no task is
 * ever made with a link silently dropped (spec §7).
 */
export async function importedLinks(c: PoolClient, proposalId: string): Promise<string[]> {
  const { rows } = await c.query<{ after: string; line: number | null; taskId: string | null; batch: string | null; own: string | null }>(
    `SELECT a.after, h.import_line AS line, h.import_batch_id AS batch, me.import_batch_id AS own,
            (SELECT t.id FROM tasks t WHERE t.origin_proposal_id = a.after AND t.depth = 0 AND ${liveRecordSql('t')} LIMIT 1) AS "taskId"
       FROM human_proposals me CROSS JOIN LATERAL unnest(me.starts_after) WITH ORDINALITY AS a(after, n)
       LEFT JOIN human_proposals h ON h.id = a.after
      WHERE me.id = $1 ORDER BY a.n`,
    [proposalId],
  );
  return rows.map((r) => {
    if (r.batch === null || r.batch !== r.own) throw new ConflictException('A row this one starts after is not in its import. Correct or withdraw it.');
    if (r.taskId === null) throw new ConflictException(waitsForRow(r.line ?? '?'));
    return r.taskId;
  });
}

/** Authorising an AI proposal (extraction_item) or a people's proposal (human_proposal) into its record (spec §3.3). */
export function authoriseProposalHandler(deps: { records: RecordsService; extraction: ExtractionService }): ChangeHandler {
  const imported = (target: Row): boolean => target.targetKind === 'human_proposal' && !!target.importBatchId;
  const origin = (target: Row) => (target.targetKind === 'extraction_item' ? { itemId: target.id as string } : { proposalId: target.id as string });

  const make = async (c: PoolClient, ctx: ProjectContext, target: Row, terms: Record<string, unknown>, by: AuthUser, at: Date, requestId: string | null = null) => {
    if (target.targetKind === 'extraction_item') {
      const approved = await deps.extraction.approveInTx(c, target.runId, target.id, { sourceVersionId: terms.sourceVersionId, occurrence: terms.occurrence }, by.id, at);
      return deps.records.createFrom(c, ctx, { itemId: target.id }, approved, terms, by, at);
    }
    const made = await deps.records.createFrom(c, ctx, { proposalId: target.id }, { kind: target.kind, text: target.text, owner: target.owner }, terms, by, at, requestId);
    await c.query(`UPDATE human_proposals SET review_status = 'approved', reviewed_by = $2, reviewed_at = $3 WHERE id = $1`, [target.id, by.id, at]);
    return made;
  };

  /** The checks of authorising; `build` also builds the record and undoes it, so its refusal comes before any approval. */
  const check = async (c: PoolClient, ctx: ProjectContext, target: Row, terms: Record<string, unknown>, user: AuthUser, at: Date, build: boolean) => {
    const existing = await deps.records.existingRecord(c, origin(target));
    if (existing) throw new AlreadyAuthorised(existing);
    // A people's proposal stays rejected; an Owner may change their mind on a rejected AI proposal (2a).
    if (target.targetKind === 'human_proposal' && target.reviewStatus === 'rejected') throw new ConflictException('This proposal was rejected.');
    if (target.targetKind === 'human_proposal' && target.reviewStatus === 'withdrawn') throw new ConflictException(PROPOSAL_WITHDRAWN);
    if (imported(target)) {
      // An imported row is a task, never a parent's shared item: a project that became a parent takes none (D144).
      if (ctx.project.isParent) throw new ConflictException(NO_TASKS_ON_PARENT);
      // Everything is checked but the links: a row it starts after may get its task later in the same batch.
      const own = await importedTerms(c, target.id);
      if (build) await dryRun(c, () => make(c, ctx, target, { ...own, startsAfter: [] }, user, at));
      return own;
    }
    const out: Record<string, unknown> = {};
    for (const k of AUTHORISE_TERMS) if (terms[k] !== undefined) out[k] = terms[k];
    if (out.description !== undefined) {
      out.description = readTaskDescription(out.description);
      if (out.description !== null && target.kind !== 'action') throw new BadRequestException(DESCRIPTION_FOR_ACTIONS);
    }
    if (readEffortHours(out.effortHours) !== null && target.kind !== 'action') throw new BadRequestException(ESTIMATE_FOR_ACTIONS);
    // The same checks as creating the record, with nothing kept: the refusal and its wording are exactly 2a's.
    if (build) await dryRun(c, () => make(c, ctx, target, out, user, at));
    return out;
  };

  return {
    kind: 'authorise_proposal',
    targetKind: 'extraction_item',
    targetKinds: ['extraction_item', 'human_proposal'],
    mayPropose(ctx) {
      const v = decide({ action: 'proposal.review', roles: ctx.roles, status: ctx.project.status });
      return v.allowed ? null : v.reason;
    },
    validate(c, ctx, target, terms, user, at) {
      return check(c, ctx, target, terms, user, at, true);
    },
    // Apply builds the record right after, in the same transaction, with the same refusals: no dry run first.
    validateBeforeApply(c, ctx, target, terms, user, at) {
      return check(c, ctx, target, terms, user, at, false);
    },
    async apply(c, ctx, target, terms, request, at) {
      const by = await decidedBy(c, request);
      // An imported row is made from its row as it is now, its links resolved to the tasks made from the rows it starts after.
      if (imported(target) && ctx.project.isParent) throw new ConflictException(NO_TASKS_ON_PARENT);
      const chosen = imported(target) ? { ...(await importedTerms(c, target.id)), startsAfter: await importedLinks(c, target.id) } : terms;
      const made = await make(c, ctx, target, chosen, by, at, request.id);
      return { record: made.record, ...(made.deliver ? { deliver: made.deliver } : {}) };
    },
  };
}
