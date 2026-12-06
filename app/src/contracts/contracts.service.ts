/**
 * Contracts, their terms and obligations (D167, design §8, §9, §13). Every write runs in one transaction that first checks
 * the register is On (404 while Off), then locks the contract row, then refuses a caller who can't see it fully (404, the
 * same as a missing contract) or doesn't handle its category (403), and only then reads the body (400).
 * History goes to the append-only `contract_events`; terms to the append-only `contract_terms`. Nothing is deleted.
 */
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { CLOCK, type AuthUser, type Clock } from '../auth/tokens';
import { readOptionalReason, readReason } from '../common/reason';
import { uuidv7 } from '../common/uuid7';
import { PG_POOL } from '../db/database.module';
import { refuseSecrets } from '../discussion/messages';
import { parseAmount, toDecimalString } from '../finance/money';
import { todayUtc8 } from '../projects/membership';
import { loadResourceSettings } from '../resources/settings.service';
import { handles, loadViewer, type Viewer, visibilityFor, type Visibility } from './access';
import { isUuid } from './admin.service';
import { writeContractNotice } from './notices';
import { addDays, contractNo, isDate, nextOccurrence, readRepeat, renewalDecisionDue, type Repeat } from './rules';
import { requireRegisterOn } from './settings';

export const NOT_FOUND = 'Not found.';
export const HANDLER_ONLY = 'Only a handler of this category can do this.';
export const EDIT_REASON = 'Give a reason for the change (up to 1,000 characters).';
const DONE_BY = "Only a handler, the contract's owner or the obligation's PIC can mark it done.";
const REFERENCE_CLASH = 'Another contract already has this reference.';
const OWNER = 'The owner must be an active user from the organisation.';
const PIC = 'The PIC must be an active user from the organisation.';
const CLOSED = "A closed or withdrawn contract can't be changed.";
const NOT_OPEN = 'This obligation is no longer open.';
const CURRENCY = 'Choose a currency that is turned on for the organisation.';

const TERM_KINDS = ['fixed', 'open', 'one_off'] as const;
const RENEWALS = ['none', 'auto', 'decision'] as const;
const TYPES = ['payment', 'stamp_duty', 'deliverable', 'condition', 'review', 'renewal_decision', 'notice', 'other'] as const;
const WITH_AMOUNT = new Set(['payment', 'stamp_duty']);
/** Fields whose change after Draft needs a reason (design §8). */
const NEEDS_REASON = new Set(['ownerId', 'picId', 'startOn', 'endOn', 'reviewOn', 'signedOn', 'valueAmount', 'valueCurrency']);

/** The editable fields of a contract, as the API names them. */
export interface ContractFields {
  reference: string | null;
  title: string;
  categoryId: string;
  counterparty: string;
  departmentId: string | null;
  ownerId: string;
  picId: string;
  termKind: (typeof TERM_KINDS)[number];
  startOn: string;
  endOn: string | null;
  reviewOn: string | null;
  signedOn: string | null;
  renewal: (typeof RENEWALS)[number] | null;
  noticeDays: number | null;
  conditional: boolean;
  valueAmount: string | null;
  valueCurrency: string | null;
  documentRef: string | null;
  notes: string | null;
}
const FIELD_KEYS: Array<keyof ContractFields> = [
  'reference', 'title', 'categoryId', 'counterparty', 'departmentId', 'ownerId', 'picId', 'termKind', 'startOn', 'endOn', 'reviewOn',
  'signedOn', 'renewal', 'noticeDays', 'conditional', 'valueAmount', 'valueCurrency', 'documentRef', 'notes',
];

interface ObligationFields {
  type: (typeof TYPES)[number];
  title: string;
  dueOn: string;
  picId: string;
  amount: string | null;
  currency: string | null;
  repeat: Repeat | null;
}
const OBLIGATION_KEYS: Array<keyof ObligationFields> = ['type', 'title', 'dueOn', 'picId', 'amount', 'currency', 'repeat'];

interface ContractRow extends ContractFields {
  id: string;
  number: number;
  status: string;
  termNo: number;
}

interface ObligationRow extends ObligationFields {
  id: string;
  status: string;
  seriesId: string;
  occurrenceNo: number;
  auto: boolean;
  termNo: number | null;
}

const CONTRACT_COLUMNS = `id, number, reference, title, category_id AS "categoryId", counterparty, department_id AS "departmentId",
  owner_id AS "ownerId", pic_id AS "picId", term_kind AS "termKind", start_on::text AS "startOn", end_on::text AS "endOn",
  review_on::text AS "reviewOn", signed_on::text AS "signedOn", renewal, notice_days AS "noticeDays", conditional,
  value_amount::text AS "valueAmount", value_currency AS "valueCurrency", document_ref AS "documentRef", notes, status, term_no AS "termNo"`;

const OBLIGATION_COLUMNS = `id, type, title, due_on::text AS "dueOn", pic_id AS "picId", amount::text AS amount, currency, repeat, status,
  series_id AS "seriesId", occurrence_no AS "occurrenceNo", auto, term_no AS "termNo"`;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const isClash = (err: unknown) => (err as { code?: string }).code === '23505';

/** Trimmed text of up to `max` characters; required unless `optional` (then empty is null). */
function text(v: unknown, max: number, message: string, optional = false): string | null {
  if (optional && (v === undefined || v === null || (typeof v === 'string' && v.trim() === ''))) return null;
  const s = typeof v === 'string' ? v.trim() : '';
  if (s === '' || s.length > max) throw new BadRequestException(message);
  refuseSecrets(s);
  return s;
}

function optionalDate(v: unknown, message: string): string | null {
  if (v === undefined || v === null || v === '') return null;
  if (!isDate(v)) throw new BadRequestException(message);
  return v;
}

/** A money amount (0 or more, up to 2 decimals) as a decimal string, or null. */
function amount(v: unknown): string | null {
  if (v === undefined || v === null || v === '') return null;
  return toDecimalString(parseAmount(typeof v === 'number' ? String(v) : v, { allowZero: true }));
}

/**
 * The contract's fields after applying `src` over `base`, checked and normalised (design §8). Fields that don't belong to
 * the term kind are cleared. Checks needing the database (people, category, department, currency) are the caller's.
 */
function readContract(src: Record<string, unknown>, base: Partial<ContractFields>): ContractFields {
  const pick = (k: keyof ContractFields) => (Object.prototype.hasOwnProperty.call(src, k) ? src[k] : base[k]);
  const termKind = pick('termKind');
  if (!TERM_KINDS.includes(termKind as never)) throw new BadRequestException('Choose the term: fixed period, open-ended or one-off.');
  const kind = termKind as ContractFields['termKind'];
  const categoryId = pick('categoryId');
  if (!isUuid(categoryId)) throw new BadRequestException('Choose an active category.');
  const departmentId = pick('departmentId');
  if (departmentId !== undefined && departmentId !== null && departmentId !== '' && !isUuid(departmentId)) throw new BadRequestException('Choose a department from the list.');
  const ownerId = pick('ownerId');
  if (!isUuid(ownerId)) throw new BadRequestException(OWNER);
  const picId = pick('picId');
  if (!isUuid(picId)) throw new BadRequestException(PIC);
  const startOn = pick('startOn');
  if (!isDate(startOn)) throw new BadRequestException(kind === 'one_off' ? 'Give the date.' : 'Give the start date.');
  let endOn: string | null = null;
  let renewal: ContractFields['renewal'] = null;
  let noticeDays: number | null = null;
  if (kind === 'fixed') {
    const e = pick('endOn');
    if (!isDate(e) || e < startOn) throw new BadRequestException('Give an end date on or after the start date.');
    endOn = e;
    const r = pick('renewal');
    if (!RENEWALS.includes(r as never)) throw new BadRequestException('Choose how it renews: not at all, automatically or by decision.');
    renewal = r as ContractFields['renewal'];
    const n = pick('noticeDays');
    if (n !== undefined && n !== null && n !== '') {
      if (!(typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 3650)) throw new BadRequestException('The notice period must be 1 to 3,650 days.');
      noticeDays = n;
    }
  }
  const reviewOn = kind === 'open' ? optionalDate(pick('reviewOn'), 'Give a valid review date.') : null;
  const signedOn = optionalDate(pick('signedOn'), 'Give a valid signed date.');
  const conditional = pick('conditional') ?? false;
  if (typeof conditional !== 'boolean') throw new BadRequestException('Say whether the contract is conditional.');
  const valueAmount = amount(pick('valueAmount'));
  const cur = pick('valueCurrency');
  const valueCurrency = cur === undefined || cur === null || cur === '' ? null : cur;
  if ((valueAmount === null) !== (valueCurrency === null) || (valueCurrency !== null && typeof valueCurrency !== 'string')) {
    throw new BadRequestException('Give both the value and its currency, or neither.');
  }
  return {
    reference: text(pick('reference'), 100, 'The reference can be up to 100 characters.', true),
    title: text(pick('title'), 200, 'Give a title (up to 200 characters).') as string,
    categoryId,
    counterparty: text(pick('counterparty'), 200, 'Give the counterparty (up to 200 characters).') as string,
    departmentId: (departmentId || null) as string | null,
    ownerId,
    picId,
    termKind: kind,
    startOn,
    endOn,
    reviewOn,
    signedOn,
    renewal,
    noticeDays,
    conditional,
    valueAmount,
    valueCurrency: valueCurrency as string | null,
    documentRef: text(pick('documentRef'), 300, 'The document reference can be up to 300 characters.', true),
    notes: text(pick('notes'), 2000, 'Notes can be up to 2,000 characters.', true),
  };
}

function readObligation(src: Record<string, unknown>, base: Partial<ObligationFields>): ObligationFields {
  const pick = (k: keyof ObligationFields) => (Object.prototype.hasOwnProperty.call(src, k) ? src[k] : base[k]);
  const type = pick('type');
  if (!TYPES.includes(type as never)) throw new BadRequestException('Choose the obligation type.');
  const title = text(pick('title'), 200, 'Give the obligation a title (up to 200 characters).') as string;
  const dueOn = pick('dueOn');
  if (!isDate(dueOn)) throw new BadRequestException('Give the due date.');
  const picId = pick('picId');
  if (!isUuid(picId)) throw new BadRequestException(PIC);
  const amt = amount(pick('amount'));
  const c = pick('currency');
  const currency = c === undefined || c === null || c === '' ? null : c;
  if ((amt === null) !== (currency === null) || (currency !== null && typeof currency !== 'string')) {
    throw new BadRequestException('Give both the amount and its currency, or neither.');
  }
  if (amt !== null && !WITH_AMOUNT.has(type as string)) throw new BadRequestException('Only a payment or stamp duty has an amount.');
  const repeat = readRepeat(pick('repeat'));
  if (repeat && type === 'condition') throw new BadRequestException("A condition can't repeat.");
  if (repeat?.end && 'until' in repeat.end && repeat.end.until < dueOn) throw new BadRequestException('Choose an end date on or after the due date.');
  return { type: type as ObligationFields['type'], title, dueOn, picId, amount: amt, currency: currency as string | null, repeat };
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

export interface ContractEvent {
  contractId: string;
  obligationId?: string | null;
  kind: string;
  actorId: string | null;
  reason?: string | null;
  detail?: unknown;
}

/** One row of the contract's append-only history. */
export async function writeContractEvent(c: PoolClient, at: Date, e: ContractEvent): Promise<void> {
  await c.query(
    `INSERT INTO contract_events (id, contract_id, obligation_id, kind, actor_id, at, reason, detail) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [uuidv7(at.getTime()), e.contractId, e.obligationId ?? null, e.kind, e.actorId, at, e.reason ?? null, e.detail === undefined ? null : JSON.stringify(e.detail)],
  );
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
  if (row.termKind !== 'fixed' || row.endOn === null || !(row.renewal === 'decision' || row.noticeDays !== null)) return;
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

@Injectable()
export class ContractsService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CLOCK) private readonly now: Clock,
  ) {}

  /** One transaction; the register must be On (404 before anything else is looked at). */
  private async tx<T>(work: (c: PoolClient, at: Date) => Promise<T>): Promise<T> {
    const at = this.now();
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      await requireRegisterOn(c);
      const out = await work(c, at);
      await c.query('COMMIT');
      return out;
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
  }

  private async event(c: PoolClient, at: Date, e: ContractEvent) {
    await writeContractEvent(c, at, e);
  }

  /** The contract, locked, and what this viewer sees of it; 404 for a missing contract or one the viewer can't see. */
  private async lock(c: PoolClient, viewer: Viewer, id: string): Promise<{ row: ContractRow; vis: NonNullable<Visibility> }> {
    if (!viewer.active || viewer.outside || !isUuid(id)) throw new NotFoundException(NOT_FOUND);
    const row = (await c.query<ContractRow>(`SELECT ${CONTRACT_COLUMNS} FROM contracts WHERE id = $1 FOR UPDATE`, [id])).rows[0];
    if (!row) throw new NotFoundException(NOT_FOUND);
    const pics = (await c.query<{ picId: string }>(`SELECT DISTINCT pic_id AS "picId" FROM contract_obligations WHERE contract_id = $1`, [id])).rows;
    const vis = visibilityFor(viewer, { categoryId: row.categoryId, ownerId: row.ownerId, picId: row.picId, obligationPicIds: pics.map((p) => p.picId) });
    if (!vis) throw new NotFoundException(NOT_FOUND);
    return { row, vis };
  }

  /** A contract write: full access (else 404) and Handle on its category (else 403). */
  private async forHandler(c: PoolClient, user: AuthUser, id: string): Promise<{ row: ContractRow; viewer: Viewer }> {
    const viewer = await loadViewer(c, user.id);
    const { row, vis } = await this.lock(c, viewer, id);
    if (vis.kind !== 'full') throw new NotFoundException(NOT_FOUND);
    if (!handles(viewer, row.categoryId)) throw new ForbiddenException(HANDLER_ONLY);
    return { row, viewer };
  }

  private async obligation(c: PoolClient, contractId: string, oid: string): Promise<ObligationRow> {
    if (!isUuid(oid)) throw new NotFoundException(NOT_FOUND);
    const ob = (await c.query<ObligationRow>(`SELECT ${OBLIGATION_COLUMNS} FROM contract_obligations WHERE id = $1 AND contract_id = $2 FOR UPDATE`, [oid, contractId])).rows[0];
    if (!ob) throw new NotFoundException(NOT_FOUND);
    return ob;
  }

  /** An obligation write by a handler. A summary viewer (an obligation PIC) sees only their own obligations. */
  private async obligationForHandler(c: PoolClient, user: AuthUser, id: string, oid: string) {
    const viewer = await loadViewer(c, user.id);
    const { row, vis } = await this.lock(c, viewer, id);
    if (vis.kind !== 'full') {
      const ob = await this.obligation(c, row.id, oid);
      if (ob.picId !== user.id) throw new NotFoundException(NOT_FOUND);
      throw new ForbiddenException(HANDLER_ONLY);
    }
    if (!handles(viewer, row.categoryId)) throw new ForbiddenException(HANDLER_ONLY);
    const ob = await this.obligation(c, row.id, oid);
    return { row, ob };
  }

  private async activePerson(c: PoolClient, userId: string, message: string) {
    const u = (await c.query<{ status: string; outside: boolean }>(`SELECT status, outside FROM users WHERE id = $1`, [userId])).rows[0];
    if (!u || u.status !== 'active' || u.outside) throw new BadRequestException(message);
  }

  private async enabledCurrency(c: PoolClient, currency: string | null) {
    if (currency === null) return;
    const { enabledCurrencies } = await loadResourceSettings(c);
    if (!enabledCurrencies.includes(currency as never)) throw new BadRequestException(CURRENCY);
  }

  private async activeCategory(c: PoolClient, categoryId: string) {
    const cat = (await c.query(`SELECT status FROM contract_categories WHERE id = $1 FOR SHARE`, [categoryId])).rows[0];
    if (!cat || cat.status !== 'active') throw new BadRequestException('Choose an active category.');
  }

  private async activeDepartment(c: PoolClient, departmentId: string | null) {
    if (departmentId === null) return;
    const d = (await c.query(`SELECT status FROM departments WHERE id = $1`, [departmentId])).rows[0];
    if (!d || d.status !== 'active') throw new BadRequestException('Choose a department from the list.');
  }

  private refuseClosed(row: ContractRow) {
    if (row.status === 'closed' || row.status === 'withdrawn') throw new ConflictException(CLOSED);
  }

  private async makeRenewalDecision(c: PoolClient, at: Date, row: RenewalDecisionSource, termNo: number) {
    await makeRenewalDecision(c, at, row, termNo);
  }

  /** Cancels the open Kainow-made Renewal decision(s), and with `conditions` the open conditions too, with a reason. */
  private async cancelRenewalDecisions(c: PoolClient, at: Date, user: AuthUser, contractId: string, reason: string, conditions = false) {
    const { rows } = await c.query<{ id: string }>(
      `UPDATE contract_obligations SET status = 'cancelled', reason = $2, closed_by = $3, closed_at = $4
        WHERE contract_id = $1 AND status = 'open' AND (auto OR ($5 AND type = 'condition')) RETURNING id`,
      [contractId, reason, user.id, at, conditions],
    );
    for (const r of rows) await this.event(c, at, { contractId, obligationId: r.id, kind: 'obligation_cancelled', actorId: user.id, reason });
  }

  /** A pending contract whose condition obligations are all closed becomes Active, and its owner is told (design §9). */
  private async conditionsCheck(c: PoolClient, at: Date, user: AuthUser, row: ContractRow) {
    if (row.status !== 'pending_conditions') return;
    const open = (await c.query(`SELECT 1 FROM contract_obligations WHERE contract_id = $1 AND type = 'condition' AND status = 'open' LIMIT 1`, [row.id])).rows.length;
    if (open > 0) return;
    await c.query(`UPDATE contracts SET status = 'active', updated_at = $2 WHERE id = $1`, [row.id, at]);
    await this.event(c, at, { contractId: row.id, kind: 'conditions_met', actorId: user.id, detail: { previous: 'pending_conditions', next: 'active' } });
    await writeContractNotice(
      c,
      { userId: row.ownerId, kind: 'contract_reminder', urgent: false, summary: `${contractNo(row.number)} ${row.title}: conditions met, now Active`, contractId: row.id, obligationId: null },
      at,
    );
  }

  // ---- Contracts ----

  async create(user: AuthUser, b: Record<string, unknown>): Promise<{ id: string; number: string }> {
    return this.tx(async (c, at) => {
      const viewer = await loadViewer(c, user.id);
      if (!viewer.active || viewer.outside) throw new NotFoundException(NOT_FOUND);
      if (![...viewer.levels.values()].includes('handle')) throw new ForbiddenException(HANDLER_ONLY);
      if (!isUuid(b.categoryId)) throw new BadRequestException('Choose an active category.');
      await this.activeCategory(c, b.categoryId);
      if (!handles(viewer, b.categoryId)) throw new ForbiddenException(HANDLER_ONLY);
      const f = readContract(b, {});
      await this.activePerson(c, f.ownerId, OWNER);
      await this.activePerson(c, f.picId, PIC);
      await this.activeDepartment(c, f.departmentId);
      await this.enabledCurrency(c, f.valueCurrency);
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
              f.signedOn, f.renewal, f.noticeDays, f.conditional, f.valueAmount, f.valueCurrency, f.documentRef, f.notes, user.id, at],
          )
        ).rows[0].number;
      } catch (err) {
        if (isClash(err)) throw new ConflictException(REFERENCE_CLASH);
        throw err;
      }
      // A draft has no term rows: term 1 is written when it is marked signed.
      await this.event(c, at, { contractId: id, kind: 'created', actorId: user.id, detail: { number: contractNo(number) } });
      return { id, number: contractNo(number) };
    });
  }

  async update(user: AuthUser, id: string, b: Record<string, unknown>): Promise<{ id: string }> {
    return this.tx(async (c, at) => {
      const { row, viewer } = await this.forHandler(c, user, id);
      this.refuseClosed(row);
      if (row.status === 'draft' && b.signedOn !== undefined && b.signedOn !== null && b.signedOn !== '') {
        throw new BadRequestException('Use Mark signed to record the signing date.');
      }
      const base: ContractFields = Object.fromEntries(FIELD_KEYS.map((k) => [k, row[k]])) as unknown as ContractFields;
      const next = readContract(b, base);
      const fields = FIELD_KEYS.filter((k) => !same(base[k], next[k]));
      if (fields.length === 0) throw new BadRequestException('Nothing to change.');
      // Moving to another category needs Handle on both.
      if (fields.includes('categoryId')) {
        await this.activeCategory(c, next.categoryId);
        if (!handles(viewer, next.categoryId)) throw new ForbiddenException(HANDLER_ONLY);
      }
      const signed = row.status !== 'draft';
      const reason = signed && fields.some((k) => NEEDS_REASON.has(k))
        ? readReason(b.reason, 'a reason', { refusal: EDIT_REASON })
        : readOptionalReason(b.reason, 'a reason', { refusal: EDIT_REASON });
      if (fields.includes('ownerId')) await this.activePerson(c, next.ownerId, OWNER);
      if (fields.includes('picId')) await this.activePerson(c, next.picId, PIC);
      if (fields.includes('departmentId')) await this.activeDepartment(c, next.departmentId);
      if (fields.includes('valueAmount') || fields.includes('valueCurrency')) await this.enabledCurrency(c, next.valueCurrency);
      try {
        await c.query(
          `UPDATE contracts SET reference = $2, title = $3, category_id = $4, counterparty = $5, department_id = $6, owner_id = $7, pic_id = $8,
                  term_kind = $9, start_on = $10, end_on = $11, review_on = $12, signed_on = $13, renewal = $14, notice_days = $15,
                  conditional = $16, value_amount = $17, value_currency = $18, document_ref = $19, notes = $20, updated_at = $21
            WHERE id = $1`,
          [id, next.reference, next.title, next.categoryId, next.counterparty, next.departmentId, next.ownerId, next.picId, next.termKind, next.startOn,
            next.endOn, next.reviewOn, next.signedOn, next.renewal, next.noticeDays, next.conditional, next.valueAmount, next.valueCurrency,
            next.documentRef, next.notes, at],
        );
      } catch (err) {
        if (isClash(err)) throw new ConflictException(REFERENCE_CLASH);
        throw err;
      }
      // Draft edits are not history (design §8: "Edits after Draft are recorded").
      if (signed) {
        const pick = (o: ContractFields) => Object.fromEntries(fields.map((k) => [k, o[k]]));
        await this.event(c, at, { contractId: id, kind: 'edited', actorId: user.id, reason, detail: { previous: pick(base), next: pick(next) } });
      }
      return { id };
    });
  }

  async sign(user: AuthUser, id: string, b: Record<string, unknown>): Promise<{ id: string; status: string }> {
    return this.tx(async (c, at) => {
      const { row } = await this.forHandler(c, user, id);
      if (row.status !== 'draft') throw new ConflictException('Only a draft can be marked signed.');
      if (!isDate(b.signedOn)) throw new BadRequestException('Give the date it was signed.');
      if (b.signedOn > todayUtc8(at)) throw new BadRequestException("The signed date can't be in the future.");
      if (row.conditional) {
        const has = (await c.query(`SELECT 1 FROM contract_obligations WHERE contract_id = $1 AND type = 'condition' AND status <> 'cancelled' LIMIT 1`, [id])).rows.length;
        if (has === 0) throw new BadRequestException('Add the conditions before marking it signed.');
      }
      const status = row.conditional ? 'pending_conditions' : 'active';
      await c.query(`UPDATE contracts SET status = $2, signed_on = $3, updated_at = $4 WHERE id = $1`, [id, status, b.signedOn, at]);
      // Term 1, from the values at signing.
      await c.query(
        `INSERT INTO contract_terms (id, contract_id, term_no, start_on, end_on, value_amount, value_currency, document_ref, kind, actor_id, at)
         VALUES ($1, $2, 1, $3, $4, $5, $6, $7, 'initial', $8, $9)`,
        [uuidv7(at.getTime()), id, row.startOn, row.endOn, row.valueAmount, row.valueCurrency, row.documentRef, user.id, at],
      );
      await this.event(c, at, { contractId: id, kind: 'signed', actorId: user.id, detail: { signedOn: b.signedOn, previous: 'draft', next: status } });
      await this.makeRenewalDecision(c, at, row, row.termNo);
      // Conditions already all done or waived: Active at once.
      if (status === 'pending_conditions') await this.conditionsCheck(c, at, user, { ...row, status });
      const now = (await c.query<{ status: string }>(`SELECT status FROM contracts WHERE id = $1`, [id])).rows[0].status;
      return { id, status: now };
    });
  }

  async renew(user: AuthUser, id: string, b: Record<string, unknown>): Promise<{ id: string; status: string; termNo: number }> {
    return this.tx(async (c, at) => {
      const { row } = await this.forHandler(c, user, id);
      if (row.termKind !== 'fixed' || row.endOn === null) throw new ConflictException('Only a fixed-period contract can be renewed.');
      if (row.status !== 'active' && row.status !== 'expired') throw new ConflictException('Only an active or expired contract can be renewed.');
      const reason = readReason(b.reason, 'a reason for the renewal');
      if (!isDate(b.endOn) || b.endOn <= row.endOn) throw new BadRequestException('Give a new end date after the current end date.');
      const endOn = b.endOn;
      const givenAmount = amount(b.valueAmount);
      const givenCurrency = b.valueCurrency === undefined || b.valueCurrency === null || b.valueCurrency === '' ? null : b.valueCurrency;
      if ((givenAmount === null) !== (givenCurrency === null) || (givenCurrency !== null && typeof givenCurrency !== 'string')) {
        throw new BadRequestException('Give both the value and its currency, or neither.');
      }
      await this.enabledCurrency(c, givenCurrency as string | null);
      const givenDoc = text(b.documentRef, 300, 'The document reference can be up to 300 characters.', true);
      const valueAmount = givenAmount ?? row.valueAmount;
      const valueCurrency = (givenCurrency as string | null) ?? row.valueCurrency;
      const documentRef = givenDoc ?? row.documentRef;
      const termNo = row.termNo + 1;
      const startOn = addDays(row.endOn, 1);
      await c.query(
        `INSERT INTO contract_terms (id, contract_id, term_no, start_on, end_on, value_amount, value_currency, document_ref, kind, actor_id, at, reason)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'renewal', $9, $10, $11)`,
        [uuidv7(at.getTime()), id, termNo, startOn, endOn, valueAmount, valueCurrency, documentRef, user.id, at, reason],
      );
      await c.query(
        `UPDATE contracts SET end_on = $2, term_no = $3, status = 'active', value_amount = $4, value_currency = $5, document_ref = $6, updated_at = $7 WHERE id = $1`,
        [id, endOn, termNo, valueAmount, valueCurrency, documentRef, at],
      );
      await this.cancelRenewalDecisions(c, at, user, id, 'Replaced by the renewal');
      await this.event(c, at, {
        contractId: id,
        kind: 'renewed',
        actorId: user.id,
        reason,
        detail: {
          termNo,
          previous: { status: row.status, endOn: row.endOn, valueAmount: row.valueAmount, valueCurrency: row.valueCurrency, documentRef: row.documentRef },
          next: { status: 'active', startOn, endOn, valueAmount, valueCurrency, documentRef },
        },
      });
      await this.makeRenewalDecision(c, at, { ...row, endOn }, termNo);
      return { id, status: 'active', termNo };
    });
  }

  /** Terminate, close or withdraw: a status change from the allowed statuses, with a reason. */
  private async end(
    user: AuthUser,
    id: string,
    b: Record<string, unknown>,
    kind: 'terminated' | 'closed' | 'withdrawn',
    allowed: (row: ContractRow, today: string) => boolean,
    refusal: string,
  ): Promise<{ id: string; status: string }> {
    return this.tx(async (c, at) => {
      const { row } = await this.forHandler(c, user, id);
      if (!allowed(row, todayUtc8(at))) throw new ConflictException(refusal);
      const reason = readReason(b.reason, 'a reason');
      const closingNote = kind === 'closed' ? text(b.closingNote, 2000, 'The closing note can be up to 2,000 characters.', true) : null;
      await c.query(`UPDATE contracts SET status = $2, status_reason = $3, closing_note = coalesce($4, closing_note), updated_at = $5 WHERE id = $1`, [
        id, kind, reason, closingNote, at,
      ]);
      // An ended contract has no renewal to decide and no conditions to meet (its other obligations stay owed, Call 6).
      if (kind === 'terminated') await this.cancelRenewalDecisions(c, at, user, id, 'The contract was terminated', true);
      await this.event(c, at, { contractId: id, kind, actorId: user.id, reason, detail: { previous: row.status, next: kind, ...(closingNote ? { closingNote } : {}) } });
      return { id, status: kind };
    });
  }

  terminate(user: AuthUser, id: string, b: Record<string, unknown>) {
    return this.end(user, id, b, 'terminated', (r) => r.status === 'active' || r.status === 'pending_conditions', 'Only an active or pending contract can be terminated.');
  }

  close(user: AuthUser, id: string, b: Record<string, unknown>) {
    return this.end(
      user,
      id,
      b,
      'closed',
      (r, today) => r.status === 'expired' || r.status === 'terminated' || (r.termKind === 'one_off' && (r.status === 'active' || r.status === 'pending_conditions') && r.startOn < today),
      'Only an expired, terminated or past one-off contract can be closed.',
    );
  }

  withdraw(user: AuthUser, id: string, b: Record<string, unknown>) {
    return this.end(user, id, b, 'withdrawn', (r) => r.status === 'draft', 'Only a draft can be withdrawn.');
  }

  // ---- Obligations ----

  private async checkObligation(c: PoolClient, row: ContractRow, f: ObligationFields, changed: Array<keyof ObligationFields> | null) {
    const has = (k: keyof ObligationFields) => changed === null || changed.includes(k);
    if (has('type') && f.type === 'condition' && !(row.conditional && (row.status === 'draft' || row.status === 'pending_conditions'))) {
      throw new BadRequestException("Only a conditional contract that isn't active yet can have conditions.");
    }
    if (has('picId')) await this.activePerson(c, f.picId, PIC);
    if (has('amount') || has('currency')) await this.enabledCurrency(c, f.currency);
  }

  async addObligation(user: AuthUser, id: string, b: Record<string, unknown>): Promise<{ id: string }> {
    return this.tx(async (c, at) => {
      const { row } = await this.forHandler(c, user, id);
      this.refuseClosed(row);
      const f = readObligation(b, { picId: row.picId });
      await this.checkObligation(c, row, f, null);
      const oid = uuidv7(at.getTime());
      await c.query(
        `INSERT INTO contract_obligations (id, contract_id, type, title, due_on, pic_id, amount, currency, repeat, series_id, occurrence_no, auto, status, created_by, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $1, 1, false, 'open', $10, $11)`,
        [oid, id, f.type, f.title, f.dueOn, f.picId, f.amount, f.currency, f.repeat === null ? null : JSON.stringify(f.repeat), user.id, at],
      );
      await this.event(c, at, { contractId: id, obligationId: oid, kind: 'obligation_added', actorId: user.id, detail: { type: f.type, title: f.title, dueOn: f.dueOn } });
      return { id: oid };
    });
  }

  async updateObligation(user: AuthUser, id: string, oid: string, b: Record<string, unknown>): Promise<{ id: string }> {
    return this.tx(async (c, at) => {
      const { row, ob } = await this.obligationForHandler(c, user, id, oid);
      this.refuseClosed(row);
      if (ob.status !== 'open') throw new ConflictException(NOT_OPEN);
      const base: ObligationFields = Object.fromEntries(OBLIGATION_KEYS.map((k) => [k, ob[k]])) as unknown as ObligationFields;
      // The stored JSON's key order is not the read order: compare both in the read form.
      base.repeat = readRepeat(base.repeat);
      const next = readObligation(b, base);
      const fields = OBLIGATION_KEYS.filter((k) => !same(base[k], next[k]));
      if (fields.length === 0) throw new BadRequestException('Nothing to change.');
      if (ob.auto && fields.includes('type')) throw new BadRequestException("The type of a renewal decision made by Kainow can't be changed.");
      const reason = readOptionalReason(b.reason, 'a reason');
      await this.checkObligation(c, row, next, fields);
      await c.query(
        `UPDATE contract_obligations SET type = $2, title = $3, due_on = $4, pic_id = $5, amount = $6, currency = $7, repeat = $8 WHERE id = $1`,
        [oid, next.type, next.title, next.dueOn, next.picId, next.amount, next.currency, next.repeat === null ? null : JSON.stringify(next.repeat)],
      );
      const pick = (o: ObligationFields) => Object.fromEntries(fields.map((k) => [k, o[k]]));
      await this.event(c, at, { contractId: id, obligationId: oid, kind: 'obligation_edited', actorId: user.id, reason, detail: { previous: pick(base), next: pick(next) } });
      if (ob.type === 'condition') await this.conditionsCheck(c, at, user, row);
      return { id: oid };
    });
  }

  async cancelObligation(user: AuthUser, id: string, oid: string, b: Record<string, unknown>): Promise<{ id: string; status: string }> {
    return this.tx(async (c, at) => {
      const { row, ob } = await this.obligationForHandler(c, user, id, oid);
      this.refuseClosed(row);
      if (ob.status !== 'open') throw new ConflictException(NOT_OPEN);
      const reason = readReason(b.reason, 'a reason');
      await c.query(`UPDATE contract_obligations SET status = 'cancelled', reason = $2, closed_by = $3, closed_at = $4 WHERE id = $1`, [oid, reason, user.id, at]);
      await this.event(c, at, { contractId: id, obligationId: oid, kind: 'obligation_cancelled', actorId: user.id, reason });
      if (ob.type === 'condition') await this.conditionsCheck(c, at, user, row);
      return { id: oid, status: 'cancelled' };
    });
  }

  async waiveObligation(user: AuthUser, id: string, oid: string, b: Record<string, unknown>): Promise<{ id: string; status: string; nextId: string | null }> {
    return this.tx(async (c, at) => {
      const { row, ob } = await this.obligationForHandler(c, user, id, oid);
      this.refuseClosed(row);
      if (ob.status !== 'open') throw new ConflictException(NOT_OPEN);
      const reason = readReason(b.reason, 'a reason');
      await c.query(`UPDATE contract_obligations SET status = 'waived', reason = $2, closed_by = $3, closed_at = $4 WHERE id = $1`, [oid, reason, user.id, at]);
      await this.event(c, at, { contractId: id, obligationId: oid, kind: 'obligation_waived', actorId: user.id, reason });
      const nextId = await this.repeatNext(c, at, user, ob, id);
      if (ob.type === 'condition') await this.conditionsCheck(c, at, user, row);
      return { id: oid, status: 'waived', nextId };
    });
  }

  /** Done by a handler, the contract's owner or the obligation's PIC (design §15), with the date and an optional note. */
  async markDone(user: AuthUser, id: string, oid: string, b: Record<string, unknown>): Promise<{ id: string; status: string; nextId: string | null }> {
    return this.tx(async (c, at) => {
      const viewer = await loadViewer(c, user.id);
      const { row, vis } = await this.lock(c, viewer, id);
      const ob = await this.obligation(c, row.id, oid);
      if (vis.kind !== 'full' && ob.picId !== user.id) throw new NotFoundException(NOT_FOUND);
      if (!handles(viewer, row.categoryId) && row.ownerId !== user.id && ob.picId !== user.id) throw new ForbiddenException(DONE_BY);
      this.refuseClosed(row);
      if (ob.status !== 'open') throw new ConflictException(NOT_OPEN);
      if (!isDate(b.doneOn) || b.doneOn > todayUtc8(at)) throw new BadRequestException("Give the date it was done (it can't be in the future).");
      const note = text(b.note, 2000, 'The note can be up to 2,000 characters.', true);
      const evidenceRef = text(b.evidenceRef, 300, 'The evidence reference can be up to 300 characters.', true);
      await c.query(
        `UPDATE contract_obligations SET status = 'done', done_on = $2, note = $3, evidence_ref = $4, closed_by = $5, closed_at = $6 WHERE id = $1`,
        [oid, b.doneOn, note, evidenceRef, user.id, at],
      );
      await this.event(c, at, { contractId: id, obligationId: oid, kind: 'obligation_done', actorId: user.id, detail: { doneOn: b.doneOn } });
      const nextId = await this.repeatNext(c, at, user, ob, id);
      if (ob.type === 'condition') await this.conditionsCheck(c, at, user, row);
      return { id: oid, status: 'done', nextId };
    });
  }

  /** After a repeating occurrence is done or waived, the next one (same series, one open at a time); null at the end. */
  private async repeatNext(c: PoolClient, at: Date, user: AuthUser, ob: ObligationRow, contractId: string): Promise<string | null> {
    if (!ob.repeat) return null;
    const first = (await c.query<{ dueOn: string }>(
      `SELECT due_on::text AS "dueOn" FROM contract_obligations WHERE series_id = $1 ORDER BY occurrence_no LIMIT 1`,
      [ob.seriesId],
    )).rows[0];
    const dueOn = nextOccurrence(ob.repeat, first?.dueOn ?? ob.dueOn, ob.dueOn, ob.occurrenceNo);
    if (dueOn === null) return null;
    const nid = uuidv7(at.getTime());
    await c.query(
      `INSERT INTO contract_obligations (id, contract_id, type, title, due_on, pic_id, amount, currency, repeat, series_id, occurrence_no, auto, term_no, status, created_by, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'open', $14, $15)`,
      [nid, contractId, ob.type, ob.title, dueOn, ob.picId, ob.amount, ob.currency, JSON.stringify(ob.repeat), ob.seriesId, ob.occurrenceNo + 1, ob.auto, ob.termNo, user.id, at],
    );
    await this.event(c, at, { contractId, obligationId: nid, kind: 'obligation_repeated', actorId: user.id, detail: { seriesId: ob.seriesId, occurrenceNo: ob.occurrenceNo + 1, dueOn } });
    return nid;
  }
}
