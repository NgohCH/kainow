/**
 * Contract history and the obligations made by Kainow: the Renewal decision (D167, design §9, §13) and the Review
 * (D186). Shared by the contracts service, the writing steps and the daily job. Plain functions inside the caller's
 * transaction. An obligation marked `auto` is one of the two; its type says which.
 */
import type { Pool, PoolClient } from 'pg';
import { uuidv7 } from '../common/uuid7';
import { todayUtc8 } from '../projects/membership';
import { isContractReview, needsRenewalDecision, needsReview, renewalDecisionDue } from './rules';

export interface ContractEvent {
  contractId: string;
  obligationId?: string | null;
  kind: string;
  actorId: string | null;
  reason?: string | null;
  detail?: unknown;
}

/** Rows of the append-only history, in this order, in one statement. */
export async function writeContractEvents(c: PoolClient, at: Date, events: ContractEvent[]): Promise<void> {
  await c.query(
    `INSERT INTO contract_events (id, contract_id, obligation_id, kind, actor_id, at, reason, detail)
     SELECT e.id, e.contract_id, e.obligation_id, e.kind, e.actor_id, $1, e.reason, e.detail::jsonb
       FROM unnest($2::uuid[], $3::uuid[], $4::uuid[], $5::text[], $6::uuid[], $7::text[], $8::text[])
            WITH ORDINALITY AS e(id, contract_id, obligation_id, kind, actor_id, reason, detail, n)
      ORDER BY e.n`,
    [
      at, events.map(() => uuidv7(at.getTime())), events.map((e) => e.contractId), events.map((e) => e.obligationId ?? null), events.map((e) => e.kind),
      events.map((e) => e.actorId), events.map((e) => e.reason ?? null), events.map((e) => (e.detail === undefined ? null : JSON.stringify(e.detail))),
    ],
  );
}

/** One row of the contract's append-only history. */
export const writeContractEvent = (c: PoolClient, at: Date, e: ContractEvent): Promise<void> => writeContractEvents(c, at, [e]);

const NOT_NEEDED = 'No longer needed after the contract was edited';

/** Cancels one open obligation made by Kainow, with its event. */
async function cancelMade(c: PoolClient, at: Date, contractId: string, obligationId: string, actorId: string | null, reason: string): Promise<void> {
  await c.query(`UPDATE contract_obligations SET status = 'cancelled', reason = $2, closed_by = $3, closed_at = $4 WHERE id = $1`, [obligationId, reason, actorId, at]);
  await writeContractEvent(c, at, { contractId, obligationId, kind: 'obligation_cancelled', actorId, reason });
}

export interface RenewalDecisionSource {
  id: string;
  termKind: string;
  renewal: string | null;
  noticeDays: number | null;
  endOn: string | null;
  picId: string;
}

/**
 * The Kainow-made Renewal decision (design §9), for a fixed period renewed by decision or with a notice period. Used
 * at signing, at a renewal and at an automatic renewal (the daily job).
 */
export async function makeRenewalDecision(c: PoolClient, at: Date, row: RenewalDecisionSource, termNo: number): Promise<void> {
  if (row.endOn === null || !needsRenewalDecision(row)) return;
  const id = uuidv7(at.getTime());
  // A due date already past (signed or renewed late) is due today.
  const due = renewalDecisionDue(row.endOn, row.noticeDays);
  const today = todayUtc8(at);
  const dueOn = due < today ? today : due;
  await c.query(
    `INSERT INTO contract_obligations (id, contract_id, type, title, due_on, pic_id, series_id, occurrence_no, auto, term_no, status, created_by, created_at)
     VALUES ($1, $2, 'renewal_decision', 'Renewal decision', $3, $4, $1, 1, true, $5, 'open', NULL, $6)`,
    [id, row.id, dueOn, row.picId, termNo, at],
  );
  await writeContractEvent(c, at, { contractId: row.id, obligationId: id, kind: 'obligation_added', actorId: null, detail: { type: 'renewal_decision', dueOn, auto: true, termNo } });
}

/**
 * After an edit of a signed contract's dates or renewal terms: the open Kainow-made Renewal decision follows them. It
 * moves to the new due date (today when that is already past), or is cancelled when the contract no longer needs one;
 * a contract that needs one and has none for its current term (none open, done or waived) gets one. The dates are
 * looked at only with `termChanged`. After a change of the contract's PIC, an open one still held by `previousPicId`
 * goes to the new PIC; one given to someone else stays theirs. Each change is recorded with the editor as actor.
 */
export async function followRenewalDecision(
  c: PoolClient,
  at: Date,
  row: RenewalDecisionSource & { status: string; termNo: number; picId: string },
  actorId: string,
  reason: string | null,
  opts: { termChanged?: boolean; previousPicId?: string } = {},
): Promise<void> {
  // An Expired or Terminated contract has no open one: it was cancelled then.
  if (row.status !== 'active' && row.status !== 'pending_conditions') return;
  const open = (
    await c.query<{ id: string; dueOn: string; picId: string }>(
      `SELECT id, due_on::text AS "dueOn", pic_id AS "picId" FROM contract_obligations WHERE contract_id = $1 AND auto AND type = 'renewal_decision' AND status = 'open' ORDER BY due_on, id`,
      [row.id],
    )
  ).rows;
  if (!opts.termChanged) {
    await moveRenewalDecisions(c, at, row, open, actorId, reason, { previousPicId: opts.previousPicId });
    return;
  }
  if (!needsRenewalDecision(row)) {
    for (const o of open) await cancelMade(c, at, row.id, o.id, actorId, NOT_NEEDED);
    return;
  }
  const due = renewalDecisionDue(row.endOn as string, row.noticeDays);
  const today = todayUtc8(at);
  const dueOn = due < today ? today : due;
  if (open.length === 0) {
    const had = (
      await c.query(
        `SELECT 1 FROM contract_obligations WHERE contract_id = $1 AND auto AND type = 'renewal_decision' AND term_no = $2 AND status <> 'cancelled' LIMIT 1`,
        [row.id, row.termNo],
      )
    ).rows.length;
    if (had === 0) await makeRenewalDecision(c, at, row, row.termNo);
    return;
  }
  await moveRenewalDecisions(c, at, row, open, actorId, reason, { dueOn, previousPicId: opts.previousPicId });
}

/** Gives each open Renewal decision the new due date (when given) and, if still held by `previousPicId`, the new PIC. */
async function moveRenewalDecisions(
  c: PoolClient,
  at: Date,
  row: { id: string; picId: string },
  open: Array<{ id: string; dueOn: string; picId: string }>,
  actorId: string,
  reason: string | null,
  to: { dueOn?: string; previousPicId?: string },
): Promise<void> {
  for (const o of open) {
    const next = { dueOn: to.dueOn ?? o.dueOn, picId: o.picId === to.previousPicId ? row.picId : o.picId };
    const fields = (['dueOn', 'picId'] as const).filter((f) => next[f] !== o[f]);
    if (fields.length === 0) continue;
    await c.query(`UPDATE contract_obligations SET due_on = $2, pic_id = $3 WHERE id = $1`, [o.id, next.dueOn, next.picId]);
    const pick = (from: typeof next) => Object.fromEntries(fields.map((f) => [f, from[f]]));
    await writeContractEvent(c, at, {
      contractId: row.id,
      obligationId: o.id,
      kind: 'obligation_edited',
      actorId,
      reason,
      detail: { previous: pick(o), next: pick(next), auto: true },
    });
  }
}

/**
 * Brings the Review made by Kainow into line with the contract (D186); safe to call twice. A signed, open-ended contract
 * with a Review date has one open review: a person's own due on that date, otherwise one made here for the contract's
 * PIC, due that day (today when it is already past). Any other contract has none made by Kainow. The due date of an open
 * one moves only with `dateChanged`, so one made "due today" does become overdue. After a change of the contract's PIC,
 * one still held by `previousPicId` goes to the new PIC; one given to someone else stays theirs. The caller holds the
 * contract's lock.
 */
export async function ensureReview(
  c: PoolClient,
  at: Date,
  k: { id: string; status: string; termKind: string; reviewOn: string | null; picId: string; termNo: number },
  actorId: string | null,
  opts: { dateChanged?: boolean; previousPicId?: string } = {},
): Promise<void> {
  const open = (
    await c.query<{ id: string; type: string; dueOn: string; picId: string; auto: boolean }>(
      `SELECT id, type, due_on::text AS "dueOn", pic_id AS "picId", auto FROM contract_obligations WHERE contract_id = $1 AND type = 'review' AND status = 'open' ORDER BY due_on, id`,
      [k.id],
    )
  ).rows;
  const made = open.filter((o) => o.auto);
  if (!needsReview(k) || open.some((o) => !o.auto && isContractReview(k, o))) {
    const reason = needsReview(k) ? 'Another review is due on the Review date' : NOT_NEEDED;
    for (const o of made) await cancelMade(c, at, k.id, o.id, actorId, reason);
    return;
  }
  const today = todayUtc8(at);
  const reviewOn = k.reviewOn as string;
  const dueOn = reviewOn < today ? today : reviewOn;
  if (made.length === 0) {
    const id = uuidv7(at.getTime());
    await c.query(
      `INSERT INTO contract_obligations (id, contract_id, type, title, due_on, pic_id, series_id, occurrence_no, auto, term_no, status, created_by, created_at)
       VALUES ($1, $2, 'review', 'Review', $3, $4, $1, 1, true, $5, 'open', NULL, $6)`,
      [id, k.id, dueOn, k.picId, k.termNo, at],
    );
    await writeContractEvent(c, at, { contractId: k.id, obligationId: id, kind: 'obligation_added', actorId, detail: { type: 'review', dueOn, auto: true, termNo: k.termNo } });
    return;
  }
  for (const o of made) {
    const next = { dueOn: opts.dateChanged ? dueOn : o.dueOn, picId: o.picId === opts.previousPicId ? k.picId : o.picId };
    const fields = (['dueOn', 'picId'] as const).filter((f) => next[f] !== o[f]);
    if (fields.length === 0) continue;
    await c.query(`UPDATE contract_obligations SET due_on = $2, pic_id = $3 WHERE id = $1`, [o.id, next.dueOn, next.picId]);
    const pick = (from: typeof next) => Object.fromEntries(fields.map((f) => [f, from[f]]));
    await writeContractEvent(c, at, {
      contractId: k.id,
      obligationId: o.id,
      kind: 'obligation_edited',
      actorId,
      detail: { previous: pick(o), next: pick(next), auto: true },
    });
  }
}

/**
 * The start of the contract's current term: `contracts.start_on` for term 1, otherwise the start of its term row.
 * Automatic renewal uses `renewedEnd(currentTermStart, contracts.end_on)`.
 */
export async function currentTermStart(c: Pool | PoolClient, contractId: string): Promise<string | null> {
  const r = (await c.query<{ start: string }>(
    `SELECT CASE WHEN k.term_no = 1 THEN k.start_on::text ELSE coalesce(t.start_on::text, k.start_on::text) END AS start
       FROM contracts k LEFT JOIN contract_terms t ON t.contract_id = k.id AND t.term_no = k.term_no
      WHERE k.id = $1`,
    [contractId],
  )).rows[0];
  return r?.start ?? null;
}
