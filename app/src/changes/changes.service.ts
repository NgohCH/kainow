import { liveRecordRefSql, liveRecordSql, notHeldSql } from '../history/deleted-sql';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { writeAudit } from '../audit/audit';
import { CLOCK, type AuthUser, type Clock } from '../auth/tokens';
import { readOptionalReason, readReason, refuseSecretsIn } from '../common/reason';
import { UUID, uuidv7 } from '../common/uuid7';
import { PG_POOL } from '../db/database.module';
import { KIND_IN_FORCE, LATEST_EDIT } from '../extraction/extraction.service';
import { activeManagerSql, audienceVisibleSql } from '../discussion/audience';
import { FINANCE_KINDS, financeRequestVisibleSql, loadProjectFinanceSettings, mayReadFinance } from '../finance/readers';
import { type ProjectContext, ProjectAccess, canReadContent } from '../projects/access.service';
import { GRANT_READ_ONLY, type ProjectStatus } from '../projects/matrix';
import { membershipState } from '../projects/membership';
import { type PersonMark, NOT_OUTSIDE, personSql, rowMark } from '../people/person-sql';
import { DOES_NOT_APPROVE_COMMITMENTS } from '../outputs/approval-handler';
import { loadOutputAccessRow, readsOutput } from '../outputs/readers';
import type { Created } from '../records/records.service';
import { type ChangeHandler, HANDLERS, type RequestRow, type Row, type TargetKind } from './handlers';
import { PolicyService } from './policy.service';
import { type ChangeKind, approvalOutcome, kindAllowedIn } from './rules';
import { forgetFanOutNudge, releaseWithNudge } from '../shared-items/fan-out';
import { importWaitingLabel } from '../imports/labels';
import { RESCHEDULE_NO_REVISE, causeOrNull, shownCauses, shownParentCauses } from '../forecast/reschedule-cause';

export const MISSING_ACCOUNTABILITY = 'The project is missing a required role, so proposals cannot be approved until it is repaired.';
export const NOT_ELIGIBLE = 'Only an Owner or Sponsor of this project can approve.';
export const STALE_VERSION = 'This change was revised; review the new version.';
export const NOT_PENDING = 'This change is no longer waiting for authorisation.';
export const NOT_EDITABLE = 'This change cannot be edited while approving.';
export const HANDOVER_WITHDRAW = 'Only the person who offered this risk can withdraw the hand-over; the receiving project declines it.';
export const notEnough = (need: number, have: number) => `Not enough approvers: needs ${need}, the project has ${have}.`;

const KINDS: readonly ChangeKind[] = [
  'authorise_proposal', 'amend_task', 'cancel_task', 'supersede_decision', 'withdraw_decision', 'deadline_review', 'reconcile_completion', 'risk_handover', 'approve_output',
  'set_budget', 'finance_adjustment', 'amend_shared_item', 'remove_shared_item', 'set_own_dates',
  'reschedule_task', 'amend_series', 'stop_series',
];
const STATUSES: readonly RequestRow['status'][] = ['pending', 'authorised', 'rejected', 'withdrawn', 'superseded'];
const TARGET_KINDS: readonly TargetKind[] = ['extraction_item', 'human_proposal', 'task', 'decision', 'risk', 'output_version', 'project_budget', 'expenditure', 'shared_item', 'task_series'];
const NOUN: Record<TargetKind, string> = {
  extraction_item: 'proposal', human_proposal: 'proposal', task: 'task', decision: 'decision', risk: 'risk', output_version: 'output', project_budget: 'budget', expenditure: 'spending entry',
  shared_item: 'shared item', task_series: 'repeating task',
};
const STATUS_LABEL: Record<ProjectStatus, string> = { draft: 'Draft', planned: 'Planned', active: 'Active', deferred: 'Deferred', closed: 'Closed' };

/** How each kind of target is loaded and locked (its project in "projectId"). */
export const TARGET_SQL: Record<TargetKind, string> = {
  // The type in force (D130). The record is made from approveInTx, which reads it again after this lock.
  extraction_item: `SELECT i.id, i.run_id AS "runId", ${KIND_IN_FORCE} AS kind, i.review_status AS "reviewStatus", s.project_id AS "projectId"
                      FROM extraction_items i JOIN extraction_runs r ON r.id = i.run_id
                      JOIN source_versions v ON v.id = r.source_version_id JOIN sources s ON s.id = v.source_id
                      ${LATEST_EDIT}
                     WHERE i.id = $1 AND ${notHeldSql('i')} FOR UPDATE OF i`,
  human_proposal: `SELECT id, project_id AS "projectId", kind, text, owner, review_status AS "reviewStatus", import_batch_id AS "importBatchId" FROM human_proposals h WHERE id = $1 AND ${notHeldSql('h')} FOR UPDATE`,
  // A Deleted or held record (or a held proposal, history spec 7.2) is not a target: changes to it answer as for a
  // missing record (history spec 4.3), as they always have for records.
  task: `SELECT x.*, x.project_id AS "projectId", to_char(x.due_on, 'YYYY-MM-DD') AS "dueOn", to_char(x.planned_start, 'YYYY-MM-DD') AS "plannedStart", x.effort_hours::float8 AS "effortHours" FROM tasks x WHERE x.id = $1 AND ${liveRecordSql('x')} FOR UPDATE`,
  decision: `SELECT x.*, x.project_id AS "projectId" FROM decisions x WHERE x.id = $1 AND ${liveRecordSql('x')} FOR UPDATE`,
  risk: `SELECT x.*, x.project_id AS "projectId", to_char(x.review_on, 'YYYY-MM-DD') AS "reviewOn" FROM risks x WHERE x.id = $1 AND ${liveRecordSql('x')} FOR UPDATE`,
  // An output version: its project is the output's. A held version (history spec 7.2) is not a target. The output is
  // locked before its version (outputs, then versions, then stored files).
  output_version: `SELECT v.id, v.output_id AS "outputId", v.version_no AS "versionNo", v.status, v.stored_file_id AS "storedFileId", o.project_id AS "projectId"
                     FROM outputs o JOIN output_versions v ON v.output_id = o.id
                    WHERE v.id = $1 AND ${notHeldSql('v')} AND o.deleted_at IS NULL FOR UPDATE OF o, v`,
  // A budget's target is its project (target id = project id).
  project_budget: `SELECT p.id, p.id AS "projectId" FROM projects p WHERE p.id = $1 FOR UPDATE`,
  expenditure: `SELECT x.id, x.project_id AS "projectId", x.amount::text AS amount, x.currency FROM expenditures x WHERE x.id = $1 FOR UPDATE`,
  // A parent's shared item (D144): its project is the parent.
  shared_item: `SELECT x.*, x.parent_id AS "projectId", to_char(x.due_on, 'YYYY-MM-DD') AS "dueOn", to_char(x.planned_start, 'YYYY-MM-DD') AS "plannedStart" FROM shared_items x WHERE x.id = $1 FOR UPDATE`,
  // A repeating task (D163): the series' rule and end are read back as the terms of a change.
  task_series: `SELECT x.*, x.project_id AS "projectId", to_char(x.first_due, 'YYYY-MM-DD') AS "firstDue", to_char(x.until_on, 'YYYY-MM-DD') AS "untilOn", to_char(x.last_due, 'YYYY-MM-DD') AS "lastDue", x.effort_hours::float8 AS "effortHours" FROM task_series x WHERE x.id = $1 FOR UPDATE`,
};

const REQUEST_COLUMNS = `id, project_id AS "projectId", kind, target_kind AS "targetKind", target_id AS "targetId", batch_id AS "batchId", version,
  required_approvals AS "requiredApprovals", status, submitted_by AS "submittedBy", submitted_at AS "submittedAt",
  decided_by AS "decidedBy", decided_at AS "decidedAt", reason`;

export interface AppliedResult {
  record?: Created['record'];
  delivered?: boolean;
}

export interface RequestView {
  id: string;
  kind: ChangeKind;
  target: { kind: TargetKind; id: string };
  version: number;
  status: RequestRow['status'];
  requiredApprovals: number;
  /** Who approved this version so far, each with the outside mark (spec 4.5). */
  approvals: Array<{ name: string; at: Date } & PersonMark>;
  terms: Record<string, unknown>;
  currentTerms?: Record<string, unknown>;
  /** The proposer's reason for the current version. */
  reason: string | null;
  /** Why it was rejected or withdrawn. */
  outcomeReason: string | null;
  submittedBy: string;
  submittedByOutside: boolean;
  submittedByOutsideDomain: string | null;
  submittedAt: Date;
  /** For a risk hand-over: where the risk comes from and what it says. */
  offer?: { fromProject: { id: string; name: string }; risk: { id: string; description: string; severity: string } };
  /** For an output approval: which output version, and that approving it does not approve what the text mentions. */
  output?: { id: string; title: string; versionNo: number };
  /** For an AI proposal: its type in force now (D130: a reviewer may have corrected the model's). */
  proposal?: { kind: string };
  notice?: string;
  mayApprove: boolean;
  mayRevise: boolean;
  mayWithdraw: boolean;
  why: string | null;
  batchId: string | null;
  /** The one line naming the request's batch (an import, a many-task change), or null (call 10). */
  batchLabel: string | null;
  /** What kind of batch it is: an import (approved with Review import on the Proposals tab) or a many-task change. */
  batchKind: 'import' | 'bulk' | null;
  /** For a reschedule: why it differs, worded for this reader (the task it starts after named only while visible). */
  rescheduleReason?: string;
}

export type Deliver = () => Promise<boolean>;

/**
 * What a caller that submits or approves many requests of one project in one transaction loads once (an import
 * batch, D161): the project's context, already loaded and locked by it in that transaction, and the approval count.
 */
export interface Prepared {
  ctx: ProjectContext;
  required: number;
}

/** A project's closure batch is identified by the project's own id (one batch per project). */
export const isClosureBatch = (batchId: string | null | undefined, projectId: string) => !!batchId && batchId.toLowerCase() === projectId.toLowerCase();

/** Text in a body field, trimmed; '' when absent. */
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const objectOf = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** Terms as a client wrote them, without what only the server works out (the work dropped since it was chosen). */
const clientTerms = (terms: Record<string, unknown>): Record<string, unknown> => {
  const { dropped: _serverOnly, ...rest } = terms;
  return rest;
};

/** People holding an Active Owner or Sponsor membership today: the ones who may approve (each counts once). */
export const eligibleApprovers = (ctx: ProjectContext): string[] => [
  ...new Set(ctx.rows.filter((m) => (m.role === 'owner' || m.role === 'sponsor') && membershipState(m, ctx.today) === 'active').map((m) => m.userId)),
];

/**
 * Why nobody can approve this request now (null when they can, subject to who is asking). `handlerBlock` is what the
 * kind's handler says about the project (`approvalBlockedBy`), worked out by the caller; checked after the shared rules.
 */
function approvalBlocked(ctx: ProjectContext, request: RequestRow, handlerBlock: string | null = null): string | null {
  if (request.status !== 'pending') return null;
  if (ctx.missingAccountability) return MISSING_ACCOUNTABILITY;
  if (!kindAllowedIn(request.kind, ctx.project.status, 'approve', { closureBatch: isClosureBatch(request.batchId, request.projectId) })) {
    return `This change cannot be approved while the project is ${STATUS_LABEL[ctx.project.status]}.`;
  }
  const eligible = eligibleApprovers(ctx).length;
  if (eligible < request.requiredApprovals) return notEnough(request.requiredApprovals, eligible);
  return handlerBlock;
}

/**
 * Whether `userId` may approve the request now: it is pending, they are an eligible approver, nothing blocks approval,
 * and they have not already approved its current version (`givenApproverIds`). The list view and the personal
 * dashboard's "Needs you" both use this one check.
 */
export function changeMayApprove(ctx: ProjectContext, request: RequestRow, givenApproverIds: string[], userId: string, handlerBlock: string | null = null): boolean {
  return (
    request.status === 'pending' &&
    eligibleApprovers(ctx).includes(userId) &&
    approvalBlocked(ctx, request, handlerBlock) === null &&
    !givenApproverIds.includes(userId)
  );
}

/**
 * The rows of `change_requests` (unaliased) a viewer may see listed: not about a Deleted record or a held human
 * proposal, and a proposal from a note only when the viewer can read that note. `readable` is canReadContent for the
 * project; `userParam` and `todayParam` are placeholders for the viewer's id and today (UTC+8). Finance requests
 * (`set_budget`, `finance_adjustment`) only for those who may read the project's finance (spec 3.6). Used by the list
 * view and by the personal dashboard.
 */
export function listedRequestSql(readable: boolean, userParam: string, todayParam: string): string {
  return `${liveRecordRefSql('change_requests.target_kind', 'change_requests.target_id')}
          -- Nor do requests about a held human proposal (history spec 7.2).
          AND (target_kind <> 'human_proposal' OR EXISTS (SELECT 1 FROM human_proposals hp WHERE hp.id = change_requests.target_id AND ${notHeldSql('hp')}))
          -- A proposal from a note the viewer cannot see is not listed (the same rule as AudienceService.canSeeSource).
          AND (target_kind <> 'extraction_item' OR (${readable ? 'true' : 'false'} AND EXISTS (
                 SELECT 1 FROM extraction_items xi
                   JOIN source_versions xv ON xv.id = xi.source_version_id
                   JOIN sources xs ON xs.id = xv.source_id
                   LEFT JOIN audiences xa ON xa.id = xs.audience_id
                  WHERE xi.id = change_requests.target_id AND ${notHeldSql('xi')}
                    AND CASE WHEN xs.publication = 'published' THEN COALESCE(${audienceVisibleSql('xa', userParam, todayParam)}, false)
                             ELSE xs.submitted_by = ${userParam}::uuid OR ${activeManagerSql('xs.project_id', userParam, todayParam)} END)))
          -- An output approval is listed only for someone who may read the output: not a Deleted or held one, nor one
          -- whose Restricted audience leaves the viewer out, nor one in access review (the person-by-person rule,
          -- readsOutput, is applied again where requests are listed to one person).
          AND (target_kind <> 'output_version' OR (${readable ? 'true' : 'false'} AND EXISTS (
                 SELECT 1 FROM output_versions ov JOIN outputs oo ON oo.id = ov.output_id
                  WHERE ov.id = change_requests.target_id AND ov.held_case_id IS NULL AND oo.deleted_at IS NULL AND oo.held_case_id IS NULL
                    AND (oo.review_state <> 'review_required' OR change_requests.status <> 'pending')
                    AND (NOT EXISTS (SELECT 1 FROM audiences oa WHERE oa.id = oo.audience_id AND oa.mode = 'restricted')
                         OR EXISTS (SELECT 1 FROM audience_members om WHERE om.audience_id = oo.audience_id AND om.user_id = ${userParam}::uuid)))))
          -- A finance request is financial detail: only its project's finance readers see it, or a count of it (spec 3.6).
          AND ${financeRequestVisibleSql('change_requests', userParam, todayParam)}`;
}

/**
 * Change requests: anything that needs Owner/Sponsor authorisation is submitted as a request, approved by a
 * configurable number of distinct approvers in any order, and applied by the approval that completes the count, in
 * that approval's transaction (spec §3).
 */
/** Terms are equal when they hold the same values, whatever order the keys come in (jsonb returns them in its own order). */
function sameTerms(a: unknown, b: unknown): boolean {
  const canonical = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(canonical) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([x], [y]) => (x < y ? -1 : 1)).map(([k, x]) => [k, canonical(x)])) : v;
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

@Injectable()
export class ChangesService {
  private readonly registered = new Map<ChangeKind, ChangeHandler>();

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CLOCK) private readonly now: Clock,
    private readonly access: ProjectAccess,
    private readonly policy: PolicyService,
  ) {}

  /** Adds a handler that needs this application's services (overrides HANDLERS for its kind). */
  register(handler: ChangeHandler): void {
    this.registered.set(handler.kind, handler);
  }

  private handler(kind: ChangeKind): ChangeHandler | undefined {
    return this.registered.get(kind) ?? HANDLERS[kind];
  }

  private async tx<T>(work: (c: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const out = await work(client);
      await client.query('COMMIT');
      return out;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      forgetFanOutNudge(client);
      throw err;
    } finally {
      releaseWithNudge(client);
    }
  }

  /** Runs a write and then, after it commits, delivers any email it prepared. */
  private async withDelivery(work: (c: PoolClient, later: (d: Deliver) => void) => Promise<{ request: RequestView; applied?: AppliedResult }>) {
    let deliver: Deliver | null = null;
    const out = await this.tx((c) => work(c, (d) => (deliver = d)));
    if (deliver && out.applied) out.applied.delivered = await (deliver as Deliver)();
    return out;
  }

  /** A refused rule: 400 (missing input), 403 (not this person's) or 409 (state). */
  private static refuse(reason: string): never {
    if (reason.startsWith('Write ') || reason === 'A reason is required.') throw new BadRequestException(reason);
    if (reason.startsWith('Only ') || reason === GRANT_READ_ONLY) throw new ForbiddenException(reason);
    throw new ConflictException(reason);
  }

  /** The project, locked, for someone with a role in it (a grant holder reads but never changes: 403). */
  private async actor(c: PoolClient, user: AuthUser, projectId: string): Promise<ProjectContext> {
    const ctx = await this.access.load(projectId, user, c, true);
    if (!ctx) throw new NotFoundException();
    if (ctx.roles.length === 0) {
      if (ctx.grantKinds.length === 0) throw new NotFoundException();
      throw new ForbiddenException(GRANT_READ_ONLY);
    }
    return ctx;
  }

  /** The target, locked. It belongs to `projectId`, unless the kind of change is made in another project (risk hand-over). */
  private async lockTarget(c: PoolClient, targetKind: TargetKind, targetId: string, projectId: string, otherProject = false): Promise<Row> {
    const row = UUID.test(targetId) ? (await c.query(TARGET_SQL[targetKind], [targetId])).rows[0] : undefined;
    if (!row || (!otherProject && row.projectId !== projectId)) throw new NotFoundException();
    return { ...row, targetKind };
  }

  private async lockRequest(c: PoolClient, id: string): Promise<RequestRow> {
    const r = (await c.query(`SELECT ${REQUEST_COLUMNS} FROM change_requests WHERE id = $1 FOR UPDATE`, [id])).rows[0];
    if (!r) throw new NotFoundException();
    return r as RequestRow;
  }

  private async termsOf(c: PoolClient | Pool, requestId: string, version: number): Promise<Record<string, unknown>> {
    return (await c.query(`SELECT terms FROM change_request_versions WHERE request_id = $1 AND version = $2`, [requestId, version])).rows[0].terms;
  }

  private async approverIds(c: PoolClient, request: RequestRow): Promise<string[]> {
    const { rows } = await c.query(`SELECT approver_id FROM approvals WHERE request_id = $1 AND version = $2`, [request.id, request.version]);
    return rows.map((r) => r.approver_id as string);
  }

  /** Why nobody can approve this request now (null when they can, subject to who is asking). */
  private static blocked(ctx: ProjectContext, request: RequestRow, handlerBlock: string | null = null): string | null {
    return approvalBlocked(ctx, request, handlerBlock);
  }

  private async audit(c: PoolClient, at: Date, action: string, actor: string, request: { id: string; projectId: string }, detail: Record<string, unknown> = {}) {
    await writeAudit(c, { at, action: `change.${action}`, actorUserId: actor, subjectType: 'change_request', subjectId: request.id, detail: { projectId: request.projectId, ...detail } });
  }

  /**
   * Sets the request authorised by `by` and applies it: the terms are checked again against the target as it is
   * now, so a change that no longer fits is refused (and the caller's approval rolled back with it). The check is
   * the handler's `validateBeforeApply` when it has one (apply, which follows at once, gives the rest of the refusals),
   * and is skipped for a submission that is its own completing approval: it was checked a moment ago in this transaction.
   */
  private async complete(
    c: PoolClient, ctx: ProjectContext, request: RequestRow, target: Row, handler: ChangeHandler, user: AuthUser, at: Date, later: (d: Deliver) => void,
    checked?: Record<string, unknown>,
  ) {
    // `checked`: the terms validate() returned a moment ago in this transaction (a submission that is its own approval).
    const check = handler.validateBeforeApply ?? handler.validate;
    const terms = checked ?? (await check.call(handler, c, ctx, target, await this.termsOf(c, request.id, request.version), user, at));
    await c.query(`UPDATE change_requests SET status = 'authorised', decided_by = $2, decided_at = $3 WHERE id = $1`, [request.id, user.id, at]);
    const done: RequestRow = { ...request, status: 'authorised', decidedBy: user.id, decidedAt: at };
    const out = await handler.apply(c, ctx, target, terms, done, at);
    if (out.deliver) later(out.deliver);
    await this.audit(c, at, 'applied', user.id, request, { kind: request.kind, version: request.version, ...(out.record ? { record: out.record } : {}) });
    return out.record ? { record: out.record } : {};
  }

  /**
   * Proposes a change. With `approveNow` and an eligible submitter, the submission is also their approval, and it
   * applies the change when that completes the count (2a's one-click authorise when the count is 1).
   */
  async submit(
    user: AuthUser,
    projectId: string,
    input: { kind: ChangeKind; targetKind: TargetKind; targetId: string; terms: Record<string, unknown>; batchId?: string | null; reason?: string | null },
    opts: { approveNow?: boolean } = {},
  ): Promise<{ request: RequestView; applied?: AppliedResult }> {
    return this.withDelivery((c, later) => this.submitWithin(c, user, projectId, input, opts, later));
  }

  /**
   * submit() inside the caller's transaction (closure prepares a disposition and its cancellation together). Any
   * email the applied change prepares is handed to `later`, to be delivered after the caller commits.
   */
  async submitWithin(
    c: PoolClient,
    user: AuthUser,
    projectId: string,
    input: { kind: ChangeKind; targetKind: TargetKind; targetId: string; terms: Record<string, unknown>; batchId?: string | null; reason?: string | null },
    opts: { approveNow?: boolean },
    later: (d: Deliver) => void,
  ): Promise<{ request: RequestView; applied?: AppliedResult }> {
    const out = await this.submitBare(c, user, projectId, input, opts, later);
    return { request: await this.view(c, out.ctx, user, await this.lockRequest(c, out.requestId)), ...(out.applied ? { applied: out.applied } : {}) };
  }

  /**
   * submitWithin() without the request's view: for a caller that submits many in one transaction and shows none of
   * them (an import batch, D161), so each row costs no more queries than it must.
   */
  async submitBare(
    c: PoolClient,
    user: AuthUser,
    projectId: string,
    input: { kind: ChangeKind; targetKind: TargetKind; targetId: string; terms: Record<string, unknown>; batchId?: string | null; reason?: string | null },
    opts: { approveNow?: boolean },
    later: (d: Deliver) => void,
    prepared?: Prepared,
  ): Promise<{ ctx: ProjectContext; requestId: string; applied?: AppliedResult }> {
    if (!KINDS.includes(input.kind)) throw new BadRequestException('Choose a kind of change.');
    if (!TARGET_KINDS.includes(input.targetKind)) throw new BadRequestException('Choose what the change is for.');
    const handler = this.handler(input.kind);
    if (!handler || !(handler.targetKinds ?? [handler.targetKind]).includes(input.targetKind)) throw new BadRequestException('This kind of change cannot be proposed here.');
    const terms = clientTerms(objectOf(input.terms) ?? {});
    refuseSecretsIn(terms);
    const reason = readOptionalReason(input.reason);
    const at = this.now();
    const ctx = prepared?.ctx ?? (await this.actor(c, user, projectId));
    const target = await this.lockTarget(c, input.targetKind, input.targetId, projectId);
    const refusal = handler.mayPropose(ctx, target, user);
    if (refusal) ChangesService.refuse(refusal);
    if (!kindAllowedIn(input.kind, ctx.project.status, 'submit', { closureBatch: isClosureBatch(input.batchId, projectId) })) {
      throw new ConflictException(`This change cannot be proposed while the project is ${STATUS_LABEL[ctx.project.status]}.`);
    }
    const approving = !!opts.approveNow && eligibleApprovers(ctx).includes(user.id);
    if (approving && ctx.missingAccountability) throw new ConflictException(MISSING_ACCOUNTABILITY);
    const open = await c.query(`SELECT 1 FROM change_requests WHERE target_kind = $1 AND target_id = $2 AND status = 'pending'`, [input.targetKind, target.id]);
    if (open.rowCount) throw new ConflictException(`This ${NOUN[input.targetKind]} already has a change waiting for authorisation.`);
    const required = prepared?.required ?? (await this.policy.effectiveFor(c, projectId));
    // When this submission is also the approval that completes the count, apply follows at once in this transaction:
    // the handler's lighter check is enough (apply gives the rest of the refusals, with the same words).
    const completesNow = approving && required <= 1 && !handler.afterSubmit;
    const check = completesNow && handler.validateBeforeApply ? handler.validateBeforeApply : handler.validate;
    const normalised = await check.call(handler, c, ctx, target, terms, user, at);
    const id = uuidv7(at.getTime());
    await c.query(
      `INSERT INTO change_requests (id, project_id, kind, target_kind, target_id, batch_id, version, required_approvals, status, submitted_by, submitted_at)
       VALUES ($1, $2, $3, $4, $5, $6, 1, $7, 'pending', $8, $9)`,
      [id, projectId, input.kind, input.targetKind, target.id, input.batchId ?? null, required, user.id, at],
    );
    await c.query(`INSERT INTO change_request_versions (request_id, version, terms, reason, author_id, at) VALUES ($1, 1, $2, $3, $4, $5)`, [
      id, JSON.stringify(normalised), reason, user.id, at,
    ]);
    const request = await this.lockRequest(c, id);
    await this.audit(c, at, 'submitted', user.id, request, { kind: input.kind, targetKind: input.targetKind, targetId: target.id, required });
    if (handler.afterSubmit) await handler.afterSubmit(c, ctx, target, request, at);
    let applied: AppliedResult | undefined;
    // Checked just above in this transaction: not checked a second time when this approval completes the count.
    if (approving) applied = await this.recordApproval(c, ctx, request, target, handler, user, at, later, handler.afterSubmit ? undefined : JSON.parse(JSON.stringify(normalised)));
    return { ctx, requestId: id, ...(applied ? { applied } : {}) };
  }

  /** Records one approval on the current version and applies the change when it completes the count. */
  private async recordApproval(
    c: PoolClient, ctx: ProjectContext, request: RequestRow, target: Row, handler: ChangeHandler, user: AuthUser, at: Date, later: (d: Deliver) => void,
    checked?: Record<string, unknown>,
  ) {
    const ins = await c.query(
      `INSERT INTO approvals (id, request_id, version, approver_id, at) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT ON CONSTRAINT approvals_once_per_version DO NOTHING`,
      [uuidv7(at.getTime()), request.id, request.version, user.id, at],
    );
    if (!ins.rowCount) return undefined;
    await this.audit(c, at, 'approved', user.id, request, { version: request.version });
    const outcome = approvalOutcome({ required: request.requiredApprovals, approverIds: await this.approverIds(c, request), eligibleIds: eligibleApprovers(ctx) });
    if (outcome.state !== 'authorised') return undefined;
    return this.complete(c, ctx, request, target, handler, user, at, later, checked);
  }

  /**
   * The request's project, locked, then the request itself, locked. A finance request is not found (404) by anyone who
   * may not read the project's finance, as if it did not exist (spec 3.6).
   */
  private async load(c: PoolClient, user: AuthUser, requestId: string, needRole: boolean) {
    if (!UUID.test(requestId)) throw new NotFoundException();
    const peek = (await c.query(`SELECT project_id, kind FROM change_requests WHERE id = $1`, [requestId])).rows[0];
    if (!peek) throw new NotFoundException();
    if ((FINANCE_KINDS as readonly string[]).includes(peek.kind)) {
      const ctx = await this.access.load(peek.project_id, user, c);
      if (!ctx || !mayReadFinance(ctx, await loadProjectFinanceSettings(c, peek.project_id))) throw new NotFoundException();
    }
    const ctx = needRole ? await this.actor(c, user, peek.project_id) : await this.access.context(user, peek.project_id, c, true);
    const request = await this.lockRequest(c, requestId);
    return { ctx, request };
  }

  /** The request, locked, in a project the caller already loaded and locked in this transaction (an import batch). */
  private async loadPrepared(c: PoolClient, prepared: Prepared, requestId: string) {
    if (!UUID.test(requestId)) throw new NotFoundException();
    const request = await this.lockRequest(c, requestId);
    if (request.projectId !== prepared.ctx.project.id) throw new NotFoundException();
    return { ctx: prepared.ctx, request };
  }

  /**
   * What the kind's handler says about approving in this project now (`approvalBlockedBy`), or null. For callers that
   * decide "may approve" outside this service (the personal dashboard), so they use the same check as the list.
   */
  async handlerBlock(db: Pool | PoolClient, ctx: ProjectContext, kind: ChangeKind): Promise<string | null> {
    return (await this.handler(kind)?.approvalBlockedBy?.(db, ctx)) ?? null;
  }

  /** { version, terms? } by an Owner or Sponsor. Approving an already authorised request changes nothing. */
  async approve(user: AuthUser, requestId: string, input: { version?: unknown; terms?: unknown }): Promise<{ request: RequestView; applied?: AppliedResult }> {
    return this.withDelivery((c, later) => this.approveWithin(c, user, requestId, input.version, later, input.terms));
  }

  /**
   * approve() inside the caller's transaction (an import batch approves each of its rows in one transaction, D161).
   * Any email the applied change prepares is handed to `later`, to be delivered after the caller commits.
   */
  async approveWithin(
    c: PoolClient,
    user: AuthUser,
    requestId: string,
    version: unknown,
    later: (d: Deliver) => void,
    terms?: unknown,
  ): Promise<{ request: RequestView; applied?: AppliedResult }> {
    const out = await this.approveBare(c, user, requestId, version, later, terms);
    return { request: await this.view(c, out.ctx, user, await this.lockRequest(c, requestId)), ...(out.applied ? { applied: out.applied } : {}) };
  }

  /** approveWithin() without the request's view (see submitBare). */
  async approveBare(
    c: PoolClient,
    user: AuthUser,
    requestId: string,
    version: unknown,
    later: (d: Deliver) => void,
    terms?: unknown,
    prepared?: Prepared,
  ): Promise<{ ctx: ProjectContext; applied?: AppliedResult }> {
    const input = { version, terms };
    const at = this.now();
    const { ctx, request } = prepared ? await this.loadPrepared(c, prepared, requestId) : await this.load(c, user, requestId, false);
    if (!eligibleApprovers(ctx).includes(user.id)) throw new ForbiddenException(NOT_ELIGIBLE);
    if (request.status === 'authorised') return { ctx };
    if (request.status !== 'pending') throw new ConflictException(NOT_PENDING);
    if (input.version !== request.version) throw new ConflictException(STALE_VERSION);
    const handler = this.handler(request.kind);
    if (!handler) throw new ConflictException('This kind of change cannot be approved yet.');
    if (input.terms !== undefined && !handler.editableOnApproval) throw new BadRequestException(NOT_EDITABLE);
    const why = ChangesService.blocked(ctx, request, (await handler.approvalBlockedBy?.(c, ctx)) ?? null);
    if (why) throw new ConflictException(why);
    const target = await this.lockTarget(c, request.targetKind, request.targetId, request.projectId, handler.targetInOtherProject);
    let current = request;
    if (input.terms !== undefined) current = await this.reviseOnApproval(c, ctx, request, target, handler, user, input.terms, at);
    if (handler.readyToApprove) {
      const refusal = handler.readyToApprove(await this.termsOf(c, current.id, current.version));
      if (refusal) throw new BadRequestException(refusal);
    }
    const applied = await this.recordApproval(c, ctx, current, target, handler, user, at, later);
    return { ctx, ...(applied ? { applied } : {}) };
  }

  /**
   * The approver's own terms (the responsible person and review date of an accepted hand-over) change the request
   * as a new version, written by the approver and approved in the same step; the proposer's reason carries over.
   */
  private async reviseOnApproval(c: PoolClient, ctx: ProjectContext, request: RequestRow, target: Row, handler: ChangeHandler, user: AuthUser, supplied: unknown, at: Date): Promise<RequestRow> {
    const given = objectOf(supplied);
    if (!given) throw new BadRequestException('Write the revised terms.');
    refuseSecretsIn(given);
    const before = await this.termsOf(c, request.id, request.version);
    const normalised = await handler.validate(c, ctx, target, { ...before, ...given }, user, at);
    if (sameTerms(normalised, before)) return request;
    const reason = (await c.query(`SELECT reason FROM change_request_versions WHERE request_id = $1 AND version = $2`, [request.id, request.version])).rows[0].reason as string | null;
    const next = request.version + 1;
    await c.query(`INSERT INTO change_request_versions (request_id, version, terms, reason, author_id, at) VALUES ($1, $2, $3, $4, $5, $6)`, [
      request.id, next, JSON.stringify(normalised), reason, user.id, at,
    ]);
    await c.query(`UPDATE change_requests SET version = $2 WHERE id = $1`, [request.id, next]);
    await this.audit(c, at, 'revised', user.id, request, { version: next, byApprover: true });
    return { ...request, version: next };
  }

  /**
   * Offers a risk of a closing project to another project (called by closure in its transaction, with the closing
   * project and the risk already locked): a pending risk_handover request in the receiving project.
   */
  async offerHandover(c: PoolClient, user: AuthUser, input: { riskId: string; fromProjectId: string; toProjectId: string; reason: string }, at: Date) {
    const required = await this.policy.effectiveFor(c, input.toProjectId);
    const id = uuidv7(at.getTime());
    await c.query(
      `INSERT INTO change_requests (id, project_id, kind, target_kind, target_id, batch_id, version, required_approvals, status, submitted_by, submitted_at)
       VALUES ($1, $2, 'risk_handover', 'risk', $3, NULL, 1, $4, 'pending', $5, $6)`,
      [id, input.toProjectId, input.riskId, required, user.id, at],
    );
    await c.query(`INSERT INTO change_request_versions (request_id, version, terms, reason, author_id, at) VALUES ($1, 1, $2, $3, $4, $5)`, [
      id, JSON.stringify({ fromProjectId: input.fromProjectId }), input.reason, user.id, at,
    ]);
    await this.audit(c, at, 'submitted', user.id, { id, projectId: input.toProjectId }, {
      kind: 'risk_handover', targetKind: 'risk', targetId: input.riskId, required, fromProjectId: input.fromProjectId,
    });
    return { id, kind: 'risk_handover' as const, status: 'pending' as const, projectId: input.toProjectId };
  }

  /** Withdraws the waiting hand-over offers for a risk (the closer chose something else). Returns how many. */
  async withdrawHandovers(c: PoolClient, user: AuthUser, riskId: string, reason: string, at: Date): Promise<number> {
    const { rows } = await c.query(
      `UPDATE change_requests SET status = 'withdrawn', decided_by = $2, decided_at = $3, reason = $4
        WHERE kind = 'risk_handover' AND target_id = $1 AND status = 'pending' RETURNING id, project_id AS "projectId", version`,
      [riskId, user.id, at, reason],
    );
    for (const r of rows) await this.audit(c, at, 'withdrawn', user.id, r, { version: r.version, cause: 'disposition_changed' });
    return rows.length;
  }

  /** { reason } by an Owner or Sponsor: ends the request. */
  async reject(user: AuthUser, requestId: string, input: { reason?: unknown }) {
    const reason = readReason(input.reason, 'a reason', { refusal: 'A reason is required.' });
    const at = this.now();
    return this.tx(async (c) => {
      const { ctx, request } = await this.load(c, user, requestId, false);
      if (!eligibleApprovers(ctx).includes(user.id)) throw new ForbiddenException('Only an Owner or Sponsor of this project can reject.');
      if (request.status !== 'pending') throw new ConflictException(NOT_PENDING);
      await c.query(`UPDATE change_requests SET status = 'rejected', decided_by = $2, decided_at = $3, reason = $4 WHERE id = $1`, [request.id, user.id, at, reason]);
      await this.audit(c, at, 'rejected', user.id, request, { version: request.version });
      return { request: await this.view(c, ctx, user, await this.lockRequest(c, requestId)) };
    });
  }

  /** { reason } by the submitter or the project's PM while pending. */
  async withdraw(user: AuthUser, requestId: string, input: { reason?: unknown }) {
    const reason = readReason(input.reason, 'a reason', { refusal: 'A reason is required.' });
    const at = this.now();
    return this.tx(async (c) => {
      const { ctx, request } = await this.load(c, user, requestId, true);
      if (request.kind === 'risk_handover' && request.submittedBy !== user.id) throw new ForbiddenException(HANDOVER_WITHDRAW);
      if (request.submittedBy !== user.id && !ctx.roles.includes('pm')) {
        throw new ForbiddenException('Only the person who proposed this change or the Project Manager can withdraw it.');
      }
      if (request.status !== 'pending') throw new ConflictException(NOT_PENDING);
      await c.query(`UPDATE change_requests SET status = 'withdrawn', decided_by = $2, decided_at = $3, reason = $4 WHERE id = $1`, [request.id, user.id, at, reason]);
      await this.audit(c, at, 'withdrawn', user.id, request, { version: request.version });
      return { request: await this.view(c, ctx, user, await this.lockRequest(c, requestId)) };
    });
  }

  /** { terms, reason } by the submitter while pending: a new version; earlier approvals no longer count. */
  async revise(user: AuthUser, requestId: string, input: { terms?: unknown; reason?: unknown }) {
    const given = objectOf(input.terms);
    if (!given) throw new BadRequestException('Write the revised terms.');
    const terms = clientTerms(given);
    const reason = readReason(input.reason, 'a reason', { refusal: 'Write a reason for the change.' });
    refuseSecretsIn(terms);
    const at = this.now();
    return this.tx(async (c) => {
      const { ctx, request } = await this.load(c, user, requestId, true);
      if (request.submittedBy !== user.id) throw new ForbiddenException('Only the person who proposed this change can revise it.');
      if (request.status !== 'pending') throw new ConflictException(NOT_PENDING);
      if (!kindAllowedIn(request.kind, ctx.project.status, 'submit', { closureBatch: isClosureBatch(request.batchId, request.projectId) })) {
        throw new ConflictException(`This change cannot be proposed while the project is ${STATUS_LABEL[ctx.project.status]}.`);
      }
      // A reschedule's dates and cause are the server's (11a.4): it is withdrawn and sent again, never revised, and a
      // plain amendment is not turned into one.
      if (request.kind === 'reschedule_task') throw new ConflictException(RESCHEDULE_NO_REVISE);
      if (request.kind === 'amend_shared_item') {
        const now = (await c.query(`SELECT terms ? 'cause' AS caused FROM change_request_versions WHERE request_id = $1 AND version = $2`, [request.id, request.version])).rows[0];
        if (now?.caused || terms.cause !== undefined) throw new ConflictException(RESCHEDULE_NO_REVISE);
      }
      const handler = this.handler(request.kind);
      if (!handler) throw new ConflictException('This kind of change cannot be revised yet.');
      const target = await this.lockTarget(c, request.targetKind, request.targetId, request.projectId, handler.targetInOtherProject);
      const normalised = await handler.validate(c, ctx, target, terms, user, at);
      const next = request.version + 1;
      await c.query(`INSERT INTO change_request_versions (request_id, version, terms, reason, author_id, at) VALUES ($1, $2, $3, $4, $5, $6)`, [
        request.id, next, JSON.stringify(normalised), reason, user.id, at,
      ]);
      await c.query(`UPDATE change_requests SET version = $2 WHERE id = $1`, [request.id, next]);
      await this.audit(c, at, 'revised', user.id, request, { version: next });
      return { request: await this.view(c, ctx, user, await this.lockRequest(c, requestId)) };
    });
  }

  /** The project's requests (all, or those with one status), most recent first, with what the viewer may do. */
  async list(user: AuthUser, projectId: string, status?: string): Promise<RequestView[]> {
    if (status !== undefined && !STATUSES.includes(status as RequestRow['status'])) throw new BadRequestException('Choose a status: pending, authorised, rejected, withdrawn or superseded.');
    const ctx = await this.access.authorize(user, 'project.view', projectId);
    const { rows } = await this.pool.query(
      `SELECT ${REQUEST_COLUMNS} FROM change_requests
        WHERE project_id = $1 AND ($2::text IS NULL OR status = $2)
          -- Requests about a Deleted record leave the list with it (history spec 4.3).
          AND ${listedRequestSql(canReadContent(ctx), '$3', '$4')}
        ORDER BY submitted_at DESC, id DESC`,
      [projectId, status ?? null, user.id, ctx.today],
    );
    // An output approval is listed to someone who may read that output (readsOutput, person by person).
    const readable = await this.readableOutputs(this.pool, ctx, (rows as RequestRow[]).filter((r) => r.kind === 'approve_output').map((r) => r.targetId));
    return this.views(this.pool, ctx, user, (rows as RequestRow[]).filter((r) => r.kind !== 'approve_output' || readable.has(r.targetId)));
  }

  /** The output versions (by id) whose output the viewer may read now, with what an approval request shows of them. */
  private async readableOutputs(db: Pool | PoolClient, ctx: ProjectContext, versionIds: string[]): Promise<Map<string, NonNullable<RequestView['output']>>> {
    const out = new Map<string, NonNullable<RequestView['output']>>();
    if (versionIds.length === 0) return out;
    const { rows } = await db.query(
      `SELECT v.id AS "versionId", o.id, o.title, v.version_no AS "versionNo" FROM output_versions v JOIN outputs o ON o.id = v.output_id
        WHERE v.id = ANY($1::uuid[]) AND v.held_case_id IS NULL`,
      [[...new Set(versionIds)]],
    );
    for (const o of rows) {
      const access = await loadOutputAccessRow(db, o.id);
      if (access && (await readsOutput(db, ctx, access))) out.set(o.versionId, { id: o.id, title: o.title, versionNo: o.versionNo });
    }
    return out;
  }

  /** One request as the viewer sees it. */
  async view(db: Pool | PoolClient, ctx: ProjectContext, user: AuthUser, r: RequestRow): Promise<RequestView> {
    return (await this.views(db, ctx, user, [r]))[0];
  }

  /** Requests as the viewer sees them: their current versions, approvals, submitters and hand-over offers, one query each. */
  private async views(db: Pool | PoolClient, ctx: ProjectContext, user: AuthUser, rows: RequestRow[]): Promise<RequestView[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const versions = new Map<string, { terms: Record<string, unknown>; reason: string | null }>();
    for (const v of (
      await db.query(
        `SELECT v.request_id AS "requestId", v.terms, v.reason FROM change_request_versions v JOIN change_requests r ON r.id = v.request_id AND r.version = v.version
          WHERE v.request_id = ANY($1::uuid[])`,
        [ids],
      )
    ).rows) versions.set(v.requestId, { terms: v.terms, reason: v.reason });
    const approvals = new Map<string, Array<{ userId: string; name: string; at: Date } & PersonMark>>();
    for (const a of (
      await db.query(
        `SELECT a.request_id AS "requestId", a.approver_id AS "userId", u.display_name AS name, ${personSql('u')}, a.at
           FROM approvals a JOIN change_requests r ON r.id = a.request_id AND r.version = a.version JOIN users u ON u.id = a.approver_id
          WHERE a.request_id = ANY($1::uuid[]) ORDER BY a.at, a.id`,
        [ids],
      )
    ).rows) {
      const list = approvals.get(a.requestId) ?? [];
      list.push({ userId: a.userId, name: a.name, at: a.at, ...rowMark(a) });
      approvals.set(a.requestId, list);
    }
    const people = new Map<string, { name: string } & PersonMark>(
      (await db.query(`SELECT u.id, u.display_name, ${personSql('u')} FROM users u WHERE u.id = ANY($1::uuid[])`, [[...new Set(rows.map((r) => r.submittedBy))]])).rows.map((u) => [
        u.id,
        { name: u.display_name, ...rowMark(u) },
      ]),
    );
    const riskIds = [...new Set(rows.filter((r) => r.kind === 'risk_handover').map((r) => r.targetId))];
    const offers = new Map<string, NonNullable<RequestView['offer']>>();
    if (riskIds.length > 0) {
      for (const o of (
        await db.query(
          `SELECT p.id AS "projectId", p.name, k.id AS "riskId", k.description, k.severity FROM risks k JOIN projects p ON p.id = k.project_id WHERE k.id = ANY($1::uuid[])`,
          [riskIds],
        )
      ).rows) offers.set(o.riskId, { fromProject: { id: o.projectId, name: o.name }, risk: { id: o.riskId, description: o.description, severity: o.severity } });
    }
    const outputs = await this.readableOutputs(db, ctx, rows.filter((r) => r.kind === 'approve_output').map((r) => r.targetId));
    const itemIds = [...new Set(rows.filter((r) => r.targetKind === 'extraction_item').map((r) => r.targetId))];
    const proposalKinds = new Map<string, string>(
      itemIds.length === 0
        ? []
        : (await db.query(`SELECT i.id, ${KIND_IN_FORCE} AS kind FROM extraction_items i ${LATEST_EDIT} WHERE i.id = ANY($1::uuid[])`, [itemIds])).rows.map((x) => [x.id, x.kind]),
    );
    // A reschedule's cause is stored as data and worded as this reader may see it now (11a.4).
    const rescheduleRows = rows.filter((r) => r.kind === 'reschedule_task');
    const causes = new Map(
      (await shownCauses(db, rescheduleRows.map((r) => ({ cause: causeOrNull(versions.get(r.id)?.terms.cause), projectId: r.projectId })))).map((c, i) => [rescheduleRows[i].id, c]),
    );
    // On a parent, a shared item's reschedule names a sub-project by id; one that is not this parent's is passed on as null.
    const parentRows = rows.filter((r) => r.kind === 'amend_shared_item' && versions.get(r.id)?.terms.cause !== undefined);
    const parentCauses = new Map(
      (await shownParentCauses(db, ctx.project.id, parentRows.map((r) => versions.get(r.id)?.terms.cause))).map((c, i) => [parentRows[i].id, c]),
    );
    // The one line naming each batch (call 10).
    const batchIds = [...new Set(rows.map((r) => r.batchId).filter((b): b is string => !!b))];
    // An import's line counts the tasks still waiting for approval in it, so it stays right as rows are authorised; once
    // none waits, it is the line it was given ("Imported from <file> · N tasks").
    const batchLabels = new Map<string, { label: string; kind: 'import' | 'bulk' }>(
      batchIds.length === 0
        ? []
        : (
            await db.query(
              `SELECT cb.id, cb.kind, cb.label, b.file_name AS "fileName",
                      (SELECT count(*)::int FROM change_requests r WHERE r.batch_id = cb.id AND r.status = 'pending') AS waiting
                 FROM change_batches cb LEFT JOIN import_batches b ON b.id = cb.id AND cb.kind = 'import'
                WHERE cb.id = ANY($1::uuid[])`,
              [batchIds],
            )
          ).rows.map((b) => [b.id, { label: b.kind === 'import' && b.fileName !== null && b.waiting > 0 ? importWaitingLabel(b.fileName, b.waiting) : b.label, kind: b.kind }]),
    );
    // What each pending kind's handler says about the project, asked once per kind.
    const handlerBlocks = new Map<ChangeKind, string | null>();
    for (const kind of new Set(rows.filter((r) => r.status === 'pending').map((r) => r.kind))) {
      handlerBlocks.set(kind, await this.handlerBlock(db, ctx, kind));
    }
    return rows.map((r) => {
      const version = versions.get(r.id) as { terms: Record<string, unknown>; reason: string | null };
      const given = approvals.get(r.id) ?? [];
      const pending = r.status === 'pending';
      const handlerBlock = handlerBlocks.get(r.kind) ?? null;
      const why = ChangesService.blocked(ctx, r, handlerBlock);
      const offer = r.kind === 'risk_handover' ? offers.get(r.targetId) : undefined;
      const cause = causes.get(r.id) ?? null;
      return {
        id: r.id,
        kind: r.kind,
        target: { kind: r.targetKind, id: r.targetId },
        version: r.version,
        status: r.status,
        requiredApprovals: r.requiredApprovals,
        approvals: given.map((a) => ({ name: a.name, at: a.at, outside: a.outside, outsideDomain: a.outsideDomain })),
        terms: cause ? { ...version.terms, cause: cause.cause } : parentCauses.has(r.id) ? { ...version.terms, cause: parentCauses.get(r.id) } : version.terms,
        reason: version.reason,
        outcomeReason: r.reason,
        submittedBy: people.get(r.submittedBy)?.name as string,
        // The proposer's mark as sibling keys of the plain-string name (the page reads them with markOfField).
        submittedByOutside: (people.get(r.submittedBy) ?? NOT_OUTSIDE).outside,
        submittedByOutsideDomain: (people.get(r.submittedBy) ?? NOT_OUTSIDE).outsideDomain,
        submittedAt: r.submittedAt,
        ...(offer ? { offer } : {}),
        ...(proposalKinds.has(r.targetId) && r.targetKind === 'extraction_item' ? { proposal: { kind: proposalKinds.get(r.targetId) as string } } : {}),
        ...(r.kind === 'approve_output' ? { ...(outputs.get(r.targetId) ? { output: outputs.get(r.targetId) } : {}), notice: DOES_NOT_APPROVE_COMMITMENTS } : {}),
        mayApprove: changeMayApprove(ctx, r, given.map((a) => a.userId), user.id, handlerBlock),
        // A reschedule (and a parent's, an amend_shared_item with a cause) is withdrawn and sent again, never revised.
        mayRevise: pending && r.submittedBy === user.id && r.kind !== 'reschedule_task' && !parentCauses.has(r.id),
        // The receiving project declines a hand-over (an Owner or Sponsor rejects it); only the offerer withdraws it.
        mayWithdraw: pending && (r.submittedBy === user.id || (r.kind !== 'risk_handover' && ctx.roles.includes('pm'))),
        why,
        batchId: r.batchId,
        batchLabel: (r.batchId && batchLabels.get(r.batchId)?.label) || null,
        batchKind: (r.batchId && batchLabels.get(r.batchId)?.kind) || null,
        ...(cause ? { rescheduleReason: cause.reason } : {}),
      };
    });
  }
}
