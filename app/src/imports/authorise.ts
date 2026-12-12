import { BadRequestException, ConflictException, ForbiddenException, HttpException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { writeAudit } from '../audit/audit';
import { CLOCK, type AuthUser, type Clock } from '../auth/tokens';
import { readReason, refuseSecretsIn } from '../common/reason';
import { UUID, uuidv7 } from '../common/uuid7';
import { PG_POOL } from '../db/database.module';
import { type Deliver, type Prepared, ChangesService, NOT_ELIGIBLE, eligibleApprovers } from '../changes/changes.service';
import { AlreadyAuthorised, waitsForRow } from '../changes/handlers';
import { PolicyService } from '../changes/policy.service';
import { isCalendarDate } from '../extraction/due';
import { checkStartBeforeDue, readPlannedStart } from '../forecast/links';
import { liveRecordSql, notHeldSql, refuseHeld } from '../history/deleted-sql';
import { type ProjectContext, ProjectAccess } from '../projects/access.service';
import { decide } from '../projects/matrix';
import { membershipState } from '../projects/membership';
import { readEffortHours } from '../records/estimate';
import { checkMilestone, readMilestone } from '../records/milestone';
import { NEEDS_ASSIGNEE, NO_TASKS_ON_PARENT } from '../records/records.service';
import { readTaskDescription } from '../records/task-description';
import { importLabel } from './labels';

export const ONLY_IMPORTED = 'Only an imported proposal waiting for approval can be corrected here.';
export const ONLY_IMPORTED_WITHDRAW = 'Only an imported proposal waiting for approval can be withdrawn here.';
export const NOT_WITHDRAWER = 'Only the person who imported these tasks, the Project Manager or a Deputy can withdraw them.';
export const NOTHING_WAITING = 'Nothing in this import is waiting for approval.';
export const DRAFT_WAITS = 'Imported tasks are authorised once the project is Planned or Active.';
export const approvalsReset = (n: number) => `This import changed after ${n} approval${n === 1 ? '' : 's'}. It needs approving again.`;
export { importLabel } from './labels';

const EMAIL = /^[^\s@]+@[^\s@][^\s@.]*\.[^\s@]+$/;
const MAX_TITLE = 2000;
const FIELDS = ['title', 'description', 'assigneeId', 'inviteEmail', 'dueOn', 'plannedStart', 'effortHours', 'isMilestone'] as const;

export type RowOutcome = 'created' | 'waiting' | 'held' | 'left_out';
export interface RowResult {
  proposalId: string;
  line: number;
  outcome: RowOutcome;
  reason?: string;
  taskId?: string;
}

type Pending = { id: string; line: number; startsAfter: string[] };
type BatchRow = { id: string; projectId: string; fileName: string; rowCount: number; importedBy: string; status: string };

const isManager = (ctx: ProjectContext) => ctx.roles.includes('pm') || ctx.roles.includes('deputy_pm');
const isProjectPerson = (ctx: ProjectContext, userId: string): boolean =>
  ctx.rows.some((m) => m.userId === userId && ['scheduled', 'active'].includes(membershipState(m, ctx.today)));

/**
 * Rows in the order they can be made: each after the rows it starts after (within the set), ties by line. A row in a
 * circle (the parser refuses those) comes last, and is then held because what it starts after has no task.
 */
export function linkOrder(rows: Pending[]): Pending[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const waitingOn = new Map(rows.map((r) => [r.id, new Set(r.startsAfter.filter((a) => byId.has(a) && a !== r.id))]));
  const out: Pending[] = [];
  const done = new Set<string>();
  while (out.length < rows.length) {
    const ready = rows.filter((r) => !done.has(r.id) && [...(waitingOn.get(r.id) ?? [])].every((a) => done.has(a)));
    const next = (ready.length > 0 ? ready : rows.filter((r) => !done.has(r.id))).sort((a, b) => a.line - b.line)[0];
    out.push(next);
    done.add(next.id);
  }
  return out;
}

/** A refusal in its own words; a failure that has none says what to do (never a value in the log). */
const reasonOf = (err: unknown): string => {
  if (err instanceof HttpException) {
    const said = (err.getResponse() as { message?: unknown } | string);
    const message = typeof said === 'string' ? said : Array.isArray(said.message) ? said.message.join(' ') : typeof said.message === 'string' ? said.message : err.message;
    if (message && message !== 'Not Found') return message;
  } else {
    new Logger('Imports').error(`An imported row could not be authorised (${(err as { code?: string }).code ?? (err as Error).name})`);
  }
  return 'This row could not be authorised. Load the page again and try it on its own.';
};

/** Authorising, correcting and withdrawing an imported batch of proposals (D161, spec §7). */
@Injectable()
export class ImportBatchesService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CLOCK) private readonly now: Clock,
    private readonly access: ProjectAccess,
    private readonly changes: ChangesService,
    private readonly policy: PolicyService,
  ) {}

  private async tx<T>(work: (c: PoolClient) => Promise<T>): Promise<T> {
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

  private async batch(db: Pool | PoolClient, projectId: string, batchId: string, lock: boolean): Promise<BatchRow> {
    const b = UUID.test(batchId)
      ? (
          await db.query(
            `SELECT id, project_id AS "projectId", file_name AS "fileName", row_count AS "rowCount", imported_by AS "importedBy", status
               FROM import_batches WHERE id = $1 AND project_id = $2 ${lock ? 'FOR UPDATE' : ''}`,
            [batchId, projectId],
          )
        ).rows[0]
      : undefined;
    if (!b) throw new NotFoundException();
    return b as BatchRow;
  }

  /** A line in the project's history: ids and counts in `detail`, a person's reason beside it. */
  private async event(c: PoolClient, projectId: string, kind: string, detail: Record<string, unknown>, actor: string, at: Date, reason: string | null = null) {
    await c.query(`INSERT INTO project_events (id, project_id, kind, detail, actor_id, at, reason) VALUES ($1, $2, $3, $4, $5, $6, $7)`, [
      uuidv7(at.getTime()), projectId, kind, JSON.stringify(detail), actor, at, reason,
    ]);
  }

  /** The batch is done once none of its rows waits, or withdrawn when every row was taken back. */
  private async settle(c: PoolClient, batchId: string): Promise<void> {
    await c.query(
      `UPDATE import_batches b SET status = CASE WHEN NOT EXISTS (SELECT 1 FROM human_proposals h WHERE h.import_batch_id = b.id AND h.review_status <> 'withdrawn') THEN 'withdrawn' ELSE 'done' END
        WHERE b.id = $1 AND b.status = 'pending' AND NOT EXISTS (SELECT 1 FROM human_proposals h WHERE h.import_batch_id = b.id AND h.review_status = 'pending')`,
      [batchId],
    );
  }

  /** The project's imports, most recent first, with what each still needs and what the viewer may do. */
  async list(user: AuthUser, projectId: string) {
    const ctx = await this.access.authorize(user, 'project.view', projectId);
    const required = await this.policy.effectiveFor(this.pool, projectId);
    const { rows } = await this.pool.query(
      `SELECT b.id, b.file_name AS "fileName",
              -- The import's tasks (its subtask rows are inside them): the count every line about an import uses.
              (SELECT count(*)::int FROM human_proposals h WHERE h.import_batch_id = b.id) AS "rowCount", b.imported_by AS "importedById", u.display_name AS "importedBy", b.imported_at AS "importedAt",
              b.status, b.skipped_rows AS "skippedRows", b.approvals_reset AS "approvalsReset",
              (SELECT count(*)::int FROM human_proposals h WHERE h.import_batch_id = b.id AND h.review_status = 'pending' AND ${notHeldSql('h')}) AS pending,
              (SELECT count(*)::int FROM human_proposals h JOIN tasks t ON t.origin_proposal_id = h.id AND t.depth = 0 WHERE h.import_batch_id = b.id) AS created,
              (SELECT count(*)::int FROM human_proposals h WHERE h.import_batch_id = b.id AND h.review_status = 'pending'
                  AND EXISTS (SELECT 1 FROM change_requests r WHERE r.target_kind = 'human_proposal' AND r.target_id = h.id AND r.status = 'pending')) AS waiting,
              (SELECT count(DISTINCT a.approver_id)::int FROM human_proposals h
                 JOIN change_requests r ON r.target_kind = 'human_proposal' AND r.target_id = h.id AND r.status = 'pending'
                 JOIN approvals a ON a.request_id = r.id AND a.version = r.version
                WHERE h.import_batch_id = b.id) AS approvals,
              EXISTS (SELECT 1 FROM human_proposals h JOIN change_requests r ON r.target_kind = 'human_proposal' AND r.target_id = h.id AND r.status = 'pending'
                        JOIN approvals a ON a.request_id = r.id AND a.version = r.version AND a.approver_id = $2
                       WHERE h.import_batch_id = b.id) AS "approvedByMe"
         FROM import_batches b JOIN users u ON u.id = b.imported_by
        WHERE b.project_id = $1 ORDER BY b.imported_at DESC, b.id DESC`,
      [projectId, user.id],
    );
    const reviewer = decide({ action: 'proposal.review', roles: ctx.roles, status: ctx.project.status }).allowed && eligibleApprovers(ctx).includes(user.id) && !ctx.missingAccountability;
    // Correct is the Project Manager's, an Owner's or a Sponsor's (proposal.edit): never offered to a Deputy, who is refused.
    const corrector = decide({ action: 'proposal.edit', roles: ctx.roles, status: ctx.project.status }).allowed;
    return rows.map(({ importedById, approvedByMe, ...b }) => ({
      ...b,
      required,
      mayAuthorise: reviewer && b.status === 'pending' && b.pending > 0,
      mayWithdraw: ctx.roles.length > 0 && (importedById === user.id || isManager(ctx)) && b.status === 'pending' && b.pending > 0,
      mayCorrect: corrector && b.status === 'pending' && b.pending > 0,
      approvedByMe: approvedByMe as boolean,
    }));
  }

  /**
   * Authorises every waiting row of the batch but those left out, in one transaction (call 7): rows in link order, each
   * in its own savepoint, so one that is refused (held, with its reason) undoes none of the others. A row that starts
   * after a held or left-out row, directly or through others, is held "Waits for row N" and not tried. Each row is
   * approved through its own authorise_proposal request, sharing the batch id; emails go after the commit.
   */
  async authorise(user: AuthUser, projectId: string, batchId: string, input: { leaveOut?: unknown }): Promise<{ results: RowResult[] }> {
    const given = input.leaveOut ?? [];
    if (!Array.isArray(given) || given.some((x) => typeof x !== 'string')) throw new BadRequestException('Choose the rows to leave out by their proposal ids.');
    const leaveOut = new Set(given as string[]);
    const delivers: Deliver[] = [];
    const at = this.now();
    const results = await this.tx(async (c) => {
      const loaded = await this.access.context(user, projectId, c, true);
      if (loaded.project.status === 'draft' && (loaded.roles.includes('owner') || loaded.roles.includes('sponsor'))) throw new ConflictException(DRAFT_WAITS);
      const ctx = this.access.allow(loaded, 'proposal.review');
      if (!eligibleApprovers(ctx).includes(user.id)) throw new ForbiddenException(NOT_ELIGIBLE);
      // A project that became a parent after the import takes no tasks (D144): the whole call is refused, nothing made.
      if (ctx.project.isParent) throw new ConflictException(NO_TASKS_ON_PARENT);
      const batch = await this.batch(c, projectId, batchId, true);
      const pending = (
        await c.query(
          `SELECT id, import_line AS line, starts_after AS "startsAfter" FROM human_proposals h
            WHERE h.import_batch_id = $1 AND h.review_status = 'pending' AND ${notHeldSql('h')} ORDER BY h.import_line, h.id`,
          [batch.id],
        )
      ).rows as Pending[];
      // A row to leave out that is not one of the batch's waiting rows is a mistake, never ignored.
      const unknown = [...leaveOut].filter((id) => !pending.some((p) => p.id === id));
      if (unknown.length > 0) throw new BadRequestException('Some rows to leave out are not waiting rows of this import. Load the import again and choose again.');
      if (pending.length === 0) return [];
      // Loaded once for the whole call: the project (locked above) and the approval count (call 7).
      const prepared: Prepared = { ctx, required: await this.policy.effectiveFor(c, projectId) };
      // Each row's waiting request, if it has one, read once.
      const openOf = new Map<string, { id: string; version: number }>(
        (
          await c.query(
            `SELECT r.target_id AS "proposalId", r.id, r.version FROM change_requests r JOIN human_proposals h ON h.id = r.target_id
              WHERE r.target_kind = 'human_proposal' AND r.status = 'pending' AND h.import_batch_id = $1`,
            [batch.id],
          )
        ).rows.map((r) => [r.proposalId, { id: r.id, version: r.version }]),
      );
      await c.query(
        `INSERT INTO change_batches (id, project_id, kind, label, created_by, created_at) VALUES ($1, $2, 'import', $3, $4, $5) ON CONFLICT (id) DO NOTHING`,
        [batch.id, projectId, importLabel(batch.fileName, batch.rowCount), user.id, at],
      );
      // The line of every row of the batch, for "Waits for row N" about a row that is no longer waiting.
      const lineOf = new Map<string, number>(
        (await c.query(`SELECT id, import_line AS line FROM human_proposals WHERE import_batch_id = $1`, [batch.id])).rows.map((r) => [r.id, r.line]),
      );
      // Rows of the batch already made into tasks (authorised earlier): a link to one of them is resolved when applied.
      const made = new Set(
        (
          await c.query(
            `SELECT t.origin_proposal_id AS id FROM tasks t JOIN human_proposals h ON h.id = t.origin_proposal_id
              WHERE h.import_batch_id = $1 AND t.depth = 0 AND ${liveRecordSql('t')}`,
            [batch.id],
          )
        ).rows.map((r) => r.id as string),
      );
      const inSet = new Set(pending.map((p) => p.id));
      const blocked = new Set<string>();
      const out: RowResult[] = [];
      const faults: unknown[] = [];
      for (const row of linkOrder(pending)) {
        const base = { proposalId: row.id, line: row.line };
        if (leaveOut.has(row.id)) {
          out.push({ ...base, outcome: 'left_out' });
          blocked.add(row.id);
          continue;
        }
        // A row it starts after that is held, left out, or neither waiting nor made (rejected, withdrawn, not in the batch).
        const waitsOn = row.startsAfter.find((a) => blocked.has(a) || (!inSet.has(a) && !made.has(a)));
        if (waitsOn !== undefined) {
          out.push({ ...base, outcome: 'held', reason: lineOf.has(waitsOn) ? waitsForRow(lineOf.get(waitsOn) as number) : 'A row this one starts after is not in its import. Correct or withdraw it.' });
          blocked.add(row.id);
          continue;
        }
        const mine: Deliver[] = [];
        await c.query('SAVEPOINT import_row');
        try {
          const open = openOf.get(row.id);
          const done = open
            ? await this.changes.approveBare(c, user, open.id, open.version, (d) => mine.push(d), undefined, prepared)
            : await this.changes.submitBare(
                c, user, projectId,
                { kind: 'authorise_proposal', targetKind: 'human_proposal', targetId: row.id, terms: {}, batchId: batch.id },
                { approveNow: true }, (d) => mine.push(d), prepared,
              );
          await c.query('RELEASE SAVEPOINT import_row');
          delivers.push(...mine);
          const record = done.applied?.record;
          out.push(record ? { ...base, outcome: 'created', taskId: record.id } : { ...base, outcome: 'waiting' });
        } catch (err) {
          await c.query('ROLLBACK TO SAVEPOINT import_row');
          await c.query('RELEASE SAVEPOINT import_row');
          if (err instanceof AlreadyAuthorised) {
            out.push({ ...base, outcome: 'created', taskId: err.record.id });
            continue;
          }
          if (!(err instanceof HttpException)) faults.push(err);
          out.push({ ...base, outcome: 'held', reason: reasonOf(err) });
          blocked.add(row.id);
        }
      }
      // Every row tried failed with a fault, not a refusal: a failure of the call (rolled back), not N held rows.
      const tried = out.filter((r) => r.outcome !== 'left_out' && !(r.outcome === 'held' && r.reason?.startsWith('Waits for row'))).length;
      if (faults.length > 0 && faults.length === tried) throw faults[0];
      await this.settle(c, batch.id);
      const count = (o: RowOutcome) => out.filter((r) => r.outcome === o).length;
      const tally = { created: count('created'), waiting: count('waiting'), held: count('held'), leftOut: count('left_out') };
      await this.event(c, projectId, 'import_authorised', { batchId: batch.id, ...tally }, user.id, at);
      await writeAudit(c, { at, action: 'import.authorised', actorUserId: user.id, subjectType: 'project', subjectId: projectId, detail: { batchId: batch.id, ...tally } });
      return out.sort((a, b) => a.line - b.line);
    });
    // The emails were queued in the outbox inside the transaction; each Deliver only nudges the email worker (a
    // singleton job), so they run together and never one after another.
    await Promise.allSettled(delivers.map((d) => d()));
    return { results };
  }

  /** The importer, the Project Manager or a Deputy: the project (locked) and the batch, else 404/403. */
  private async withdrawer(c: PoolClient, user: AuthUser, projectId: string, importedBy: () => Promise<string>): Promise<ProjectContext> {
    const ctx = await this.access.context(user, projectId, c, true);
    if (ctx.roles.length === 0) throw new ForbiddenException(NOT_WITHDRAWER);
    if (!isManager(ctx) && (await importedBy()) !== user.id) throw new ForbiddenException(NOT_WITHDRAWER);
    return ctx;
  }

  /** Withdraws the given pending rows and their waiting requests, with the reason. */
  private async withdrawRows(c: PoolClient, ids: string[], user: AuthUser, reason: string, at: Date, projectId: string): Promise<void> {
    await c.query(`UPDATE human_proposals SET review_status = 'withdrawn', reviewed_by = $2, reviewed_at = $3, reject_reason = $4 WHERE id = ANY($1::uuid[])`, [ids, user.id, at, reason]);
    const ended = await c.query(
      `UPDATE change_requests SET status = 'withdrawn', decided_by = $2, decided_at = $3, reason = $4
        WHERE target_kind = 'human_proposal' AND target_id = ANY($1::uuid[]) AND status = 'pending' RETURNING id, version`,
      [ids, user.id, at, reason],
    );
    for (const r of ended.rows) {
      await writeAudit(c, { at, action: 'change.withdrawn', actorUserId: user.id, subjectType: 'change_request', subjectId: r.id, detail: { projectId, version: r.version, cause: 'import_withdrawn' } });
    }
  }

  /** "Withdraw this import": every waiting row of the batch, and its waiting requests, by the importer, PM or a Deputy. */
  async withdrawBatch(user: AuthUser, projectId: string, batchId: string, input: { reason?: unknown }) {
    const reason = readReason(input.reason, 'a reason', { refusal: 'A reason is required.' });
    const at = this.now();
    return this.tx(async (c) => {
      const peek = await this.batch(c, projectId, batchId, false);
      await this.withdrawer(c, user, projectId, async () => peek.importedBy);
      const batch = await this.batch(c, projectId, batchId, true);
      const ids = (
        await c.query(`SELECT id FROM human_proposals h WHERE h.import_batch_id = $1 AND h.review_status = 'pending' AND ${notHeldSql('h')} FOR UPDATE`, [batch.id])
      ).rows.map((r) => r.id as string);
      if (batch.status !== 'pending' || ids.length === 0) throw new ConflictException(NOTHING_WAITING);
      await this.withdrawRows(c, ids, user, reason, at, projectId);
      await c.query(`UPDATE import_batches SET status = 'withdrawn' WHERE id = $1`, [batch.id]);
      await this.event(c, projectId, 'import_withdrawn', { batchId: batch.id, rows: ids.length }, user.id, at, reason);
      await writeAudit(c, { at, action: 'import.withdrawn', actorUserId: user.id, subjectType: 'project', subjectId: projectId, detail: { batchId: batch.id, rows: ids.length } });
      return { batchId: batch.id, status: 'withdrawn', withdrawn: ids.length };
    });
  }

  /** An imported row, locked, with its batch; 404 when unknown. */
  private async importedRow(c: PoolClient, proposalId: string) {
    if (!UUID.test(proposalId)) throw new NotFoundException();
    const p = (
      await c.query(
        `SELECT h.id, h.project_id AS "projectId", h.kind, h.review_status AS "reviewStatus", h.held_case_id, h.import_batch_id AS "batchId", h.import_line AS line,
                h.text, to_char(h.due_on, 'YYYY-MM-DD') AS "dueOn", to_char(h.planned_start, 'YYYY-MM-DD') AS "plannedStart", h.is_milestone AS "isMilestone",
                (jsonb_typeof(h.proposed_subtasks) = 'array' AND jsonb_array_length(h.proposed_subtasks) > 0) AS "hasSubtasks", b.imported_by AS "importedBy"
           FROM human_proposals h LEFT JOIN import_batches b ON b.id = h.import_batch_id WHERE h.id = $1`,
        [proposalId],
      )
    ).rows[0];
    if (!p) throw new NotFoundException();
    return p as {
      id: string; projectId: string; kind: string; reviewStatus: string; held_case_id: string | null; batchId: string | null; line: number | null; text: string;
      dueOn: string | null; plannedStart: string | null; isMilestone: boolean; hasSubtasks: boolean | null; importedBy: string | null;
    };
  }

  /**
   * Corrects a pending imported row's terms (call 5): the Project Manager, Owner or a Sponsor. Approvals already given
   * to the batch are set aside (its waiting requests superseded), so the corrected batch is approved again.
   */
  async correct(user: AuthUser, proposalId: string, input: { terms?: unknown; reason?: unknown }) {
    const at = this.now();
    return this.tx(async (c) => {
      const p = await this.importedRow(c, proposalId);
      const ctx = await this.access.authorize(user, 'proposal.edit', p.projectId, c, true);
      refuseHeld(p);
      await c.query(`SELECT 1 FROM human_proposals WHERE id = $1 FOR UPDATE`, [proposalId]);
      const row = await this.importedRow(c, proposalId);
      if (!row.batchId || row.reviewStatus !== 'pending') throw new ConflictException(ONLY_IMPORTED);
      const terms = input.terms && typeof input.terms === 'object' && !Array.isArray(input.terms) ? (input.terms as Record<string, unknown>) : null;
      if (!terms || !FIELDS.some((k) => terms[k] !== undefined)) throw new BadRequestException('Write the corrected terms.');
      const reason = readReason(input.reason, 'a reason', { refusal: 'A reason is required.' });
      refuseSecretsIn(terms);
      const set: Record<string, unknown> = {};
      if (terms.title !== undefined) {
        const title = typeof terms.title === 'string' ? terms.title.trim() : '';
        if (title === '' || title.length > MAX_TITLE) throw new BadRequestException('Write the proposal (up to 2000 characters).');
        set.text = title;
      }
      if (terms.description !== undefined) set.description = readTaskDescription(terms.description);
      if (terms.assigneeId !== undefined && terms.inviteEmail !== undefined) throw new BadRequestException(NEEDS_ASSIGNEE);
      if (terms.assigneeId !== undefined) {
        if (typeof terms.assigneeId !== 'string' || !isProjectPerson(ctx, terms.assigneeId)) throw new BadRequestException(NEEDS_ASSIGNEE);
        Object.assign(set, { assignee_id: terms.assigneeId, invite_email: null });
      }
      if (terms.inviteEmail !== undefined) {
        const email = typeof terms.inviteEmail === 'string' ? terms.inviteEmail.trim().toLowerCase() : '';
        if (!EMAIL.test(email)) throw new BadRequestException(NEEDS_ASSIGNEE);
        Object.assign(set, { assignee_id: null, invite_email: email });
      }
      if (terms.dueOn !== undefined) {
        if (!isCalendarDate(terms.dueOn)) throw new BadRequestException('Dates must be in the form YYYY-MM-DD.');
        Object.assign(set, { due_on: terms.dueOn, due: terms.dueOn });
      }
      if (terms.plannedStart !== undefined) set.planned_start = readPlannedStart(terms.plannedStart);
      if (terms.effortHours !== undefined) set.effort_hours = readEffortHours(terms.effortHours);
      if (terms.isMilestone !== undefined) set.is_milestone = readMilestone(terms.isMilestone);
      const plannedStart = (set.planned_start !== undefined ? set.planned_start : row.plannedStart) as string | null;
      const dueOn = (set.due_on ?? row.dueOn) as string | null;
      const isMilestone = (set.is_milestone ?? row.isMilestone) as boolean;
      checkMilestone({ isMilestone, depth: 0, plannedStart, hasSubtasks: row.hasSubtasks === true });
      if (dueOn) checkStartBeforeDue(plannedStart, dueOn);
      const cols = Object.keys(set);
      await c.query(`UPDATE human_proposals SET ${cols.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1`, [proposalId, ...cols.map((k) => set[k])]);
      const fields = FIELDS.filter((k) => terms[k] !== undefined);
      await this.event(c, p.projectId, 'import_row_corrected', { batchId: row.batchId, proposalId, line: row.line, fields }, user.id, at, reason);
      await writeAudit(c, { at, action: 'proposal.edited', actorUserId: user.id, subjectType: 'project', subjectId: p.projectId, detail: { proposalId, batchId: row.batchId, fields } });
      // Approvals were given to the batch as it was: its waiting requests that carry any are set aside (spec §7).
      const given = (
        await c.query(
          `SELECT r.id, r.version, array_agg(DISTINCT a.approver_id) AS approvers
             FROM human_proposals h JOIN change_requests r ON r.target_kind = 'human_proposal' AND r.target_id = h.id AND r.status = 'pending'
             JOIN approvals a ON a.request_id = r.id AND a.version = r.version
            WHERE h.import_batch_id = $1 GROUP BY r.id, r.version`,
          [row.batchId],
        )
      ).rows as Array<{ id: string; version: number; approvers: string[] }>;
      const setAside = new Set(given.flatMap((g) => g.approvers)).size;
      if (given.length > 0) {
        await c.query(`UPDATE change_requests SET status = 'superseded', decided_by = $2, decided_at = $3 WHERE id = ANY($1::uuid[])`, [given.map((g) => g.id), user.id, at]);
        for (const g of given) {
          await writeAudit(c, { at, action: 'change.superseded', actorUserId: user.id, subjectType: 'change_request', subjectId: g.id, detail: { projectId: p.projectId, proposalId, cause: 'import_corrected' } });
        }
        await c.query(`UPDATE import_batches SET approvals_reset = approvals_reset + $2 WHERE id = $1`, [row.batchId, setAside]);
      }
      return { proposal: { id: proposalId, corrected: fields }, ...(setAside > 0 ? { notice: approvalsReset(setAside), approvalsReset: setAside } : {}) };
    });
  }

  /** Withdraws one pending imported row (and its waiting request): the importer, the Project Manager or a Deputy. */
  async withdrawOne(user: AuthUser, proposalId: string, input: { reason?: unknown }) {
    const reason = readReason(input.reason, 'a reason', { refusal: 'A reason is required.' });
    const at = this.now();
    return this.tx(async (c) => {
      const p = await this.importedRow(c, proposalId);
      await this.withdrawer(c, user, p.projectId, async () => p.importedBy ?? '');
      refuseHeld(p);
      await c.query(`SELECT 1 FROM human_proposals WHERE id = $1 FOR UPDATE`, [proposalId]);
      const row = await this.importedRow(c, proposalId);
      if (!row.batchId || row.reviewStatus !== 'pending') throw new ConflictException(ONLY_IMPORTED_WITHDRAW);
      await this.withdrawRows(c, [proposalId], user, reason, at, p.projectId);
      await this.settle(c, row.batchId);
      await this.event(c, p.projectId, 'import_row_withdrawn', { batchId: row.batchId, proposalId, line: row.line }, user.id, at, reason);
      await writeAudit(c, { at, action: 'proposal.withdrawn', actorUserId: user.id, subjectType: 'project', subjectId: p.projectId, detail: { proposalId, batchId: row.batchId } });
      return { proposal: { id: proposalId, reviewStatus: 'withdrawn' } };
    });
  }
}
