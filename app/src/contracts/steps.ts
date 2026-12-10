/**
 * The writing steps of a contract's life (D167, design §8, §9, §10), in one place: the contracts service and the daily
 * job call them. Plain functions inside the caller's transaction: the caller has checked the rights and the fields,
 * holds the lock on an existing contract, and sends any notice.
 */
import { ConflictException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { uuidv7 } from '../common/uuid7';
import { currentTermStart, ensureReview, makeRenewalDecision, type RenewalDecisionSource, writeContractEvent } from './events';
import type { ContractFields, ObligationFields } from './fields';
import { addDays, contractNo, renewedEnd } from './rules';

const REFERENCE_CLASH = 'Another contract already has this reference.';
/** Automatic renewals made in one go for one contract, at most (a register Off for years, or a very short term). */
const MAX_RENEWALS = 1000;

/** The error to throw for a failed write of a contract: a reference already taken is a 409 in plain words. */
export const contractWriteError = (err: unknown): unknown => ((err as { code?: string }).code === '23505' ? new ConflictException(REFERENCE_CLASH) : err);

/** A new Draft and its `created` event. A draft has no term rows: they start when it is marked signed. */
export async function insertContract(c: PoolClient, at: Date, actorId: string, f: ContractFields): Promise<{ id: string; number: number }> {
  const id = uuidv7(at.getTime());
  let number: number;
  try {
    number = (
      await c.query<{ number: number }>(
        `INSERT INTO contracts (id, number, reference, title, category_id, counterparty, department_id, owner_id, pic_id, term_kind, start_on, end_on,
                                review_on, signed_on, renewal, notice_days, conditional, value_amount, value_currency, document_ref, notes,
                                status, term_no, created_by, created_at, updated_at)
         VALUES ($1, nextval('contract_number_seq'), $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20,
                 'draft', 1, $21, $22, $22)
         RETURNING number`,
        [id, f.reference, f.title, f.categoryId, f.counterparty, f.departmentId, f.ownerId, f.picId, f.termKind, f.startOn, f.endOn, f.reviewOn,
          f.signedOn, f.renewal, f.noticeDays, f.conditional, f.valueAmount, f.valueCurrency, f.documentRef, f.notes, actorId, at],
      )
    ).rows[0].number;
  } catch (err) {
    throw contractWriteError(err);
  }
  await writeContractEvent(c, at, { contractId: id, kind: 'created', actorId, detail: { number: contractNo(number) } });
  return { id, number };
}

/** A new open obligation, the first of its series, and its event. Returns its id. */
export async function insertObligation(c: PoolClient, at: Date, actorId: string, contractId: string, f: ObligationFields): Promise<string> {
  const id = uuidv7(at.getTime());
  await c.query(
    `INSERT INTO contract_obligations (id, contract_id, type, title, due_on, pic_id, amount, currency, repeat, series_id, occurrence_no, auto, status, created_by, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $1, 1, false, 'open', $10, $11)`,
    [id, contractId, f.type, f.title, f.dueOn, f.picId, f.amount, f.currency, f.repeat === null ? null : JSON.stringify(f.repeat), actorId, at],
  );
  await writeContractEvent(c, at, { contractId, obligationId: id, kind: 'obligation_added', actorId, detail: { type: f.type, title: f.title, dueOn: f.dueOn } });
  return id;
}

export type SignSource = RenewalDecisionSource & Pick<ContractFields, 'startOn' | 'reviewOn' | 'valueAmount' | 'valueCurrency' | 'documentRef' | 'conditional'>;

/**
 * A Draft marked signed: its status, its current term from the values at signing, the event, and the Renewal decision
 * or Review made by Kainow.
 * `signedOn` is null when the date isn't known: the term row, not the date, is what says a contract is signed. With a
 * `currentTermStart` later than the effective date (a contract already renewed), the time before it is term 1, "Before
 * Kainow", and the current term is term 2. Returns the new status; whether a conditional contract's conditions are
 * already met is the caller's to look at.
 */
export async function signContract(
  c: PoolClient,
  at: Date,
  actorId: string,
  row: SignSource,
  signedOn: string | null,
  opts: { currentTermStart?: string } = {},
): Promise<'active' | 'pending_conditions'> {
  const status = row.conditional ? 'pending_conditions' : 'active';
  const renewedOn = opts.currentTermStart !== undefined && opts.currentTermStart > row.startOn ? opts.currentTermStart : null;
  const termNo = renewedOn === null ? 1 : 2;
  await c.query(`UPDATE contracts SET status = $2, signed_on = $3, term_no = $4, updated_at = $5 WHERE id = $1`, [row.id, status, signedOn, termNo, at]);
  if (renewedOn !== null) {
    // No value or document reference: only the current term's are known.
    await c.query(
      `INSERT INTO contract_terms (id, contract_id, term_no, start_on, end_on, kind, actor_id, at) VALUES ($1, $2, 1, $3, $4, 'before', $5, $6)`,
      [uuidv7(at.getTime()), row.id, row.startOn, addDays(renewedOn, -1), actorId, at],
    );
  }
  await c.query(
    `INSERT INTO contract_terms (id, contract_id, term_no, start_on, end_on, value_amount, value_currency, document_ref, kind, actor_id, at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'initial', $9, $10)`,
    [uuidv7(at.getTime()), row.id, termNo, renewedOn ?? row.startOn, row.endOn, row.valueAmount, row.valueCurrency, row.documentRef, actorId, at],
  );
  await writeContractEvent(c, at, { contractId: row.id, kind: 'signed', actorId, detail: { signedOn, previous: 'draft', next: status } });
  await makeRenewalDecision(c, at, row, termNo);
  await ensureReview(c, at, { ...row, status, termNo }, actorId);
  return status;
}

/**
 * Cancels the contract's open Kainow-made Renewal decision, with a reason; when `terminated`, its Kainow-made Review and
 * its open conditions too. The actor is null when Kainow did it.
 */
export async function cancelRenewalDecision(
  c: PoolClient,
  at: Date,
  actorId: string | null,
  contractId: string,
  reason: string,
  opts: { terminated: boolean } = { terminated: false },
): Promise<void> {
  const cancelled = (
    await c.query<{ id: string }>(
      `UPDATE contract_obligations SET status = 'cancelled', reason = $2, closed_by = $3, closed_at = $4
        WHERE contract_id = $1 AND status = 'open'
          AND ((auto AND type = 'renewal_decision') OR ($5 AND (auto OR type = 'condition'))) RETURNING id`,
      [contractId, reason, actorId, at, opts.terminated],
    )
  ).rows;
  for (const o of cancelled) await writeContractEvent(c, at, { contractId, obligationId: o.id, kind: 'obligation_cancelled', actorId, reason });
}

/**
 * A fixed-period contract past its end date that renews automatically: a new term after each one that ended, until one
 * ends today or later. It stops after MAX_RENEWALS; the next run goes on from there. Returns the end date and number of
 * the term it is now in.
 */
export async function renewUpToToday(c: PoolClient, at: Date, today: string, k: RenewalDecisionSource & { termNo: number }): Promise<{ endOn: string; termNo: number }> {
  // The open Kainow-made Renewal decision of the term that ended is replaced by the next term's.
  await cancelRenewalDecision(c, at, null, k.id, 'Replaced by the automatic renewal');
  let start = (await currentTermStart(c, k.id)) as string;
  let end = k.endOn as string;
  let termNo = k.termNo;
  for (let i = 0; end < today && i < MAX_RENEWALS; i++) {
    const nextStart = addDays(end, 1);
    const nextEnd = renewedEnd(start, end);
    termNo += 1;
    await c.query(
      `INSERT INTO contract_terms (id, contract_id, term_no, start_on, end_on, value_amount, value_currency, document_ref, kind, actor_id, at)
       SELECT $1, id, $2, $3, $4, value_amount, value_currency, document_ref, 'automatic', NULL, $5 FROM contracts WHERE id = $6`,
      [uuidv7(at.getTime()), termNo, nextStart, nextEnd, at, k.id],
    );
    await writeContractEvent(c, at, {
      contractId: k.id,
      kind: 'renewed_automatically',
      actorId: null,
      detail: { termNo, previous: { startOn: start, endOn: end }, next: { startOn: nextStart, endOn: nextEnd } },
    });
    start = nextStart;
    end = nextEnd;
  }
  await c.query(`UPDATE contracts SET end_on = $2, term_no = $3, updated_at = $4 WHERE id = $1`, [k.id, end, termNo, at]);
  await makeRenewalDecision(c, at, { ...k, endOn: end }, termNo);
  return { endOn: end, termNo };
}

/** A contract past its end date becomes Expired, with its event. No notice: that is the caller's. */
export async function expireContract(c: PoolClient, at: Date, k: { id: string; status: string; endOn: string }): Promise<void> {
  await c.query(`UPDATE contracts SET status = 'expired', updated_at = $2 WHERE id = $1`, [k.id, at]);
  await writeContractEvent(c, at, { contractId: k.id, kind: 'expired', actorId: null, detail: { previous: k.status, next: 'expired', endOn: k.endOn } });
  // As at termination: the Renewal decision goes; the other obligations stay owed.
  await cancelRenewalDecision(c, at, null, k.id, 'The contract expired');
}
