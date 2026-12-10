/**
 * The writing steps of a contract's life (D167, design §8, §9, §10), in one place: the contracts service, the upload
 * (D185) and the daily job call them. Plain functions inside the caller's transaction: the caller has checked the rights
 * and the fields, holds the lock on an existing contract, and sends any notice.
 */
import { ConflictException, HttpException, InternalServerErrorException, Logger } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { uuidv7 } from '../common/uuid7';
import { todayUtc8 } from '../projects/membership';
import { currentTermStart, ensureReview, makeRenewalDecision, type RenewalDecisionSource, writeContractEvent, writeContractEvents } from './events';
import type { ContractFields, ObligationFields } from './fields';
import { addDays, contractNo, pastEnd, renewalsUpTo, signedStatus } from './rules';

const REFERENCE_CLASH = 'Another contract already has this reference.';

/** The error to throw for a failed write of a contract: a reference already taken is a 409 in plain words. */
export const contractWriteError = (err: unknown): unknown => ((err as { code?: string }).code === '23505' ? new ConflictException(REFERENCE_CLASH) : err);

/**
 * The "at …" lines of an error's stack, without the message before them. A message can have lines that look like frames,
 * so it is cut off as a whole; when the stack doesn't start with exactly that message, there are none.
 */
function stackFrames(err: { code?: string; name?: string; message?: string; stack?: string }): string | undefined {
  const { code, name, message, stack } = err;
  if (typeof stack !== 'string') return undefined;
  // The name may have been given after the stack was written, and Node adds the code to its own errors.
  const start = [name, 'Error', `${name} [${code}]`].map((n) => `${n}${message ? `: ${message}` : ''}\n`).find((s) => stack.startsWith(s));
  if (start === undefined) return undefined;
  return stack.slice(start.length).split('\n').filter((line) => /^\s+at /.test(line)).join('\n') || undefined;
}

/**
 * The error to throw from a failed transaction that writes contracts. A refusal stays as it is. Anything else becomes the
 * usual 500 and is logged here by its code, constraint and stack frames only: the database's own error quotes the whole row.
 */
export function contractFailure(err: unknown): HttpException {
  if (err instanceof HttpException) return err;
  const { code, constraint, name } = err as { code?: string; constraint?: string; name?: string };
  new Logger('Contracts').error(`A contract change failed (${[code ?? name, constraint].filter(Boolean).join(', ')})`, stackFrames(err as Error));
  return new InternalServerErrorException({ statusCode: 500, message: 'Internal server error' });
}

/** A new Draft, with the upload it came in, and its `created` event. A draft has no term rows: they start when it is marked signed. */
export async function insertContract(
  c: PoolClient,
  at: Date,
  actorId: string,
  f: ContractFields,
  opts?: { uploadId: string },
): Promise<{ id: string; number: number }> {
  const id = uuidv7(at.getTime());
  let number: number;
  try {
    number = (
      await c.query<{ number: number }>(
        `INSERT INTO contracts (id, number, reference, title, category_id, counterparty, department_id, owner_id, pic_id, term_kind, start_on, end_on,
                                review_on, signed_on, renewal, notice_days, conditional, value_amount, value_currency, document_ref, notes,
                                status, term_no, created_by, created_at, updated_at, upload_id)
         VALUES ($1, nextval('contract_number_seq'), $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20,
                 'draft', 1, $21, $22, $22, $23)
         RETURNING number`,
        [id, f.reference, f.title, f.categoryId, f.counterparty, f.departmentId, f.ownerId, f.picId, f.termKind, f.startOn, f.endOn, f.reviewOn,
          f.signedOn, f.renewal, f.noticeDays, f.conditional, f.valueAmount, f.valueCurrency, f.documentRef, f.notes, actorId, at, opts?.uploadId ?? null],
      )
    ).rows[0].number;
  } catch (err) {
    throw contractWriteError(err);
  }
  await writeContractEvent(c, at, { contractId: id, kind: 'created', actorId, detail: { number: contractNo(number), ...opts } });
  return { id, number };
}

/** New open obligations of one contract, each the first of its series, and their events. Returns their ids, in the same order. */
export async function insertObligations(c: PoolClient, at: Date, actorId: string, contractId: string, list: ObligationFields[]): Promise<string[]> {
  if (list.length === 0) return [];
  const ids = list.map(() => uuidv7(at.getTime()));
  await c.query(
    `INSERT INTO contract_obligations (id, contract_id, type, title, due_on, pic_id, amount, currency, repeat, series_id, occurrence_no, auto, status, created_by, created_at)
     SELECT o.id, $1, o.type, o.title, o.due_on, o.pic_id, o.amount, o.currency, o.repeat::jsonb, o.id, 1, false, 'open', $2, $3
       FROM unnest($4::uuid[], $5::text[], $6::text[], $7::date[], $8::uuid[], $9::numeric[], $10::text[], $11::text[])
            AS o(id, type, title, due_on, pic_id, amount, currency, repeat)`,
    [
      contractId, actorId, at, ids, list.map((f) => f.type), list.map((f) => f.title), list.map((f) => f.dueOn), list.map((f) => f.picId), list.map((f) => f.amount),
      list.map((f) => f.currency), list.map((f) => (f.repeat === null ? null : JSON.stringify(f.repeat))),
    ],
  );
  await writeContractEvents(
    c,
    at,
    list.map((f, i) => ({ contractId, obligationId: ids[i], kind: 'obligation_added', actorId, detail: { type: f.type, title: f.title, dueOn: f.dueOn } })),
  );
  return ids;
}

export type SignSource = RenewalDecisionSource & Pick<ContractFields, 'startOn' | 'reviewOn' | 'valueAmount' | 'valueCurrency' | 'documentRef' | 'conditional'>;

/**
 * A Draft marked signed: its status, its current term from the values at signing, the event, and the Renewal decision
 * or Review made by Kainow.
 * `signedOn` is null when the date isn't known: the term row, not the date, is what says a contract is signed. With a
 * `currentTermStart` later than the effective date (a contract already renewed), the time before it is term 1, "Before
 * Kainow", and the current term is term 2. With `settlePast`, a contract past its end date gets no Renewal decision:
 * the caller renews or expires it next. Returns the new status; whether a conditional contract's conditions are already
 * met is the caller's to look at.
 */
export async function signContract(
  c: PoolClient,
  at: Date,
  actorId: string,
  row: SignSource,
  signedOn: string | null,
  opts: { currentTermStart?: string; settlePast?: boolean } = {},
): Promise<'active' | 'pending_conditions'> {
  const status = signedStatus(row.conditional);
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
  if (!opts.settlePast || pastEnd(row, todayUtc8(at)) === null) await makeRenewalDecision(c, at, row, termNo);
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
 * Contracts whose upload is undone (D185, upload design §9): each becomes Withdrawn and its open obligations are
 * cancelled, all with the same reason. A few statements for all of them: an upload holds up to 500.
 */
export async function withdrawContracts(c: PoolClient, at: Date, actorId: string, contracts: Array<{ id: string; status: string }>, reason: string): Promise<void> {
  const ids = contracts.map((k) => k.id);
  const cancelled = (
    await c.query<{ id: string; contractId: string }>(
      `UPDATE contract_obligations SET status = 'cancelled', reason = $2, closed_by = $3, closed_at = $4
        WHERE contract_id = ANY($1::uuid[]) AND status = 'open' RETURNING id, contract_id AS "contractId"`,
      [ids, reason, actorId, at],
    )
  ).rows;
  await c.query(`UPDATE contracts SET status = 'withdrawn', status_reason = $2, updated_at = $3 WHERE id = ANY($1::uuid[])`, [ids, reason, at]);
  await writeContractEvents(c, at, [
    ...cancelled.map((o) => ({ contractId: o.contractId, obligationId: o.id, kind: 'obligation_cancelled', actorId, reason })),
    ...contracts.map((k) => ({ contractId: k.id, kind: 'withdrawn', actorId, reason, detail: { previous: k.status, next: 'withdrawn' } })),
  ]);
}

/**
 * A fixed-period contract past its end date that renews automatically: a new term after each one that ended, until one
 * ends today or later. It stops at the most `renewalsUpTo` gives; the next run goes on from there. Returns the end date
 * and number of the term it is now in.
 */
export async function renewUpToToday(c: PoolClient, at: Date, today: string, k: RenewalDecisionSource & { termNo: number }): Promise<{ endOn: string; termNo: number }> {
  // The open Kainow-made Renewal decision of the term that ended is replaced by the next term's.
  await cancelRenewalDecision(c, at, null, k.id, 'Replaced by the automatic renewal');
  const ended = { startOn: (await currentTermStart(c, k.id)) as string, endOn: k.endOn as string };
  const terms = renewalsUpTo(today, ended.startOn, ended.endOn);
  // All in two statements: a short term years past its end has hundreds.
  await c.query(
    `INSERT INTO contract_terms (id, contract_id, term_no, start_on, end_on, value_amount, value_currency, document_ref, kind, actor_id, at)
     SELECT t.id, k.id, t.term_no, t.start_on, t.end_on, k.value_amount, k.value_currency, k.document_ref, 'automatic', NULL, $2
       FROM contracts k, unnest($3::uuid[], $4::int[], $5::date[], $6::date[]) AS t(id, term_no, start_on, end_on)
      WHERE k.id = $1`,
    [k.id, at, terms.map(() => uuidv7(at.getTime())), terms.map((_t, i) => k.termNo + 1 + i), terms.map((t) => t.startOn), terms.map((t) => t.endOn)],
  );
  await writeContractEvents(
    c,
    at,
    terms.map((next, i) => ({ contractId: k.id, kind: 'renewed_automatically', actorId: null, detail: { termNo: k.termNo + 1 + i, previous: terms[i - 1] ?? ended, next } })),
  );
  const { endOn } = terms.at(-1) ?? ended;
  const termNo = k.termNo + terms.length;
  await c.query(`UPDATE contracts SET end_on = $2, term_no = $3, updated_at = $4 WHERE id = $1`, [k.id, endOn, termNo, at]);
  await makeRenewalDecision(c, at, { ...k, endOn }, termNo);
  return { endOn, termNo };
}

/** A contract past its end date becomes Expired, with its event. No notice: that is the caller's. */
export async function expireContract(c: PoolClient, at: Date, k: { id: string; status: string; endOn: string }): Promise<void> {
  await c.query(`UPDATE contracts SET status = 'expired', updated_at = $2 WHERE id = $1`, [k.id, at]);
  await writeContractEvent(c, at, { contractId: k.id, kind: 'expired', actorId: null, detail: { previous: k.status, next: 'expired', endOn: k.endOn } });
  // As at termination: the Renewal decision goes; the other obligations stay owed.
  await cancelRenewalDecision(c, at, null, k.id, 'The contract expired');
}
