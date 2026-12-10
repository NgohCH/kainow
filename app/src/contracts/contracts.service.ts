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
import { todayUtc8 } from '../projects/membership';
import { loadResourceSettings } from '../resources/settings.service';
import { handles, loadViewer, type Viewer, visibilityFor, type Visibility } from './access';
import { isUuid } from './admin.service';
import { type ContractEvent, ensureReview, followRenewalDecision, makeRenewalDecision, type RenewalDecisionSource, writeContractEvent } from './events';

export { currentTermStart } from './events';
import { amount, type ContractFields, type ObligationFields, OWNER, PIC, readContract, readObligation, refuseFutureSigning, text } from './fields';
import { writeContractNotice } from './notices';
import { addDays, contractNo, isContractReview, isDate, nextOccurrence, readRepeat } from './rules';
import { requireRegisterOn } from './settings';
import { cancelRenewalDecision, contractFailure, contractWriteError, insertContract, insertObligations, signContract } from './steps';

export const NOT_FOUND = 'Not found.';
export const HANDLER_ONLY = 'Only a handler of this category can do this.';
export const EDIT_REASON = 'Give a reason for the change (up to 1,000 characters).';
const DONE_BY = "Only a handler, the contract's owner or the obligation's PIC can mark it done.";
const CLOSED = "A closed or withdrawn contract can't be changed.";
const NOT_OPEN = 'This obligation is no longer open.';
const CURRENCY = 'Choose a currency that is turned on for the organisation.';

/** Fields whose change after Draft needs a reason (design §8). */
const NEEDS_REASON = new Set(['ownerId', 'picId', 'startOn', 'endOn', 'reviewOn', 'signedOn', 'valueAmount', 'valueCurrency']);
/** Fields that decide the Kainow-made Renewal decision and its due date. */
const RENEWAL_DECISION_FIELDS = new Set(['termKind', 'endOn', 'renewal', 'noticeDays']);
/** Fields that decide the Kainow-made Review, its due date and its PIC. */
const REVIEW_FIELDS = new Set(['termKind', 'reviewOn', 'picId']);

const FIELD_KEYS: Array<keyof ContractFields> = [
  'reference', 'title', 'categoryId', 'counterparty', 'departmentId', 'ownerId', 'picId', 'termKind', 'startOn', 'endOn', 'reviewOn',
  'signedOn', 'renewal', 'noticeDays', 'conditional', 'valueAmount', 'valueCurrency', 'documentRef', 'notes',
];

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
      throw contractFailure(err);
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
    // A share lock, so a change of the person's mark to outside (which looks for contract roles) can't cross this.
    const u = (await c.query<{ status: string; outside: boolean }>(`SELECT status, outside FROM users WHERE id = $1 FOR SHARE`, [userId])).rows[0];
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
      // Handle on the named category is checked before the category itself (403 before 400); none named is a 400.
      if (b.categoryId === undefined || b.categoryId === null || b.categoryId === '') throw new BadRequestException('Choose an active category.');
      if (!isUuid(b.categoryId) || !handles(viewer, b.categoryId)) throw new ForbiddenException(HANDLER_ONLY);
      await this.activeCategory(c, b.categoryId);
      const f = readContract(b, {});
      await this.activePerson(c, f.ownerId, OWNER);
      await this.activePerson(c, f.picId, PIC);
      await this.activeDepartment(c, f.departmentId);
      await this.enabledCurrency(c, f.valueCurrency);
      const { id, number } = await insertContract(c, at, user.id, f);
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
        if (!handles(viewer, next.categoryId)) throw new ForbiddenException(HANDLER_ONLY);
        await this.activeCategory(c, next.categoryId);
      }
      const signed = row.status !== 'draft';
      const reason = signed && fields.some((k) => NEEDS_REASON.has(k))
        ? readReason(b.reason, 'a reason', { refusal: EDIT_REASON })
        : readOptionalReason(b.reason, 'a reason', { refusal: EDIT_REASON });
      if (fields.includes('signedOn') && next.signedOn !== null) refuseFutureSigning(next.signedOn, todayUtc8(at));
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
        throw contractWriteError(err);
      }
      // Draft edits are not history (design §8: "Edits after Draft are recorded").
      if (signed) {
        const pick = (o: ContractFields) => Object.fromEntries(fields.map((k) => [k, o[k]]));
        await this.event(c, at, { contractId: id, kind: 'edited', actorId: user.id, reason, detail: { previous: pick(base), next: pick(next) } });
        // The Kainow-made Renewal decision follows the new end date, notice period and PIC.
        const termChanged = fields.some((k) => RENEWAL_DECISION_FIELDS.has(k));
        if (termChanged || fields.includes('picId')) {
          await followRenewalDecision(c, at, { ...next, id, status: row.status, termNo: row.termNo }, user.id, reason, {
            termChanged,
            previousPicId: row.picId,
          });
        }
        // The Kainow-made Review follows the new Review date and PIC.
        if (fields.some((k) => REVIEW_FIELDS.has(k))) {
          await ensureReview(c, at, { ...next, id, status: row.status, termNo: row.termNo }, user.id, {
            dateChanged: fields.includes('reviewOn'),
            previousPicId: row.picId,
          });
        }
      }
      return { id };
    });
  }

  async sign(user: AuthUser, id: string, b: Record<string, unknown>): Promise<{ id: string; status: string }> {
    return this.tx(async (c, at) => {
      const { row } = await this.forHandler(c, user, id);
      if (row.status !== 'draft') throw new ConflictException('Only a draft can be marked signed.');
      let signedOn: string | null = null;
      if (b.dateNotKnown === true) {
        if (b.signedOn !== undefined && b.signedOn !== null && b.signedOn !== '') {
          throw new BadRequestException("Give the signing date, or say it isn't known, not both.");
        }
      } else {
        if (!isDate(b.signedOn)) throw new BadRequestException('Give the date it was signed.');
        refuseFutureSigning(b.signedOn, todayUtc8(at));
        signedOn = b.signedOn;
      }
      if (row.conditional) {
        const has = (await c.query(`SELECT 1 FROM contract_obligations WHERE contract_id = $1 AND type = 'condition' AND status <> 'cancelled' LIMIT 1`, [id])).rows.length;
        if (has === 0) throw new BadRequestException('Add the conditions before marking it signed.');
      }
      const status = await signContract(c, at, user.id, row, signedOn);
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
      const givenDoc = text(b.documentRef, 'Document reference', 300, 'The document reference can be up to 300 characters.', true);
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
      await cancelRenewalDecision(c, at, user.id, id, 'Replaced by the renewal');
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
      const closingNote = kind === 'closed' ? text(b.closingNote, 'Closing note', 2000, 'The closing note can be up to 2,000 characters.', true) : null;
      await c.query(`UPDATE contracts SET status = $2, status_reason = $3, closing_note = coalesce($4, closing_note), updated_at = $5 WHERE id = $1`, [
        id, kind, reason, closingNote, at,
      ]);
      // An ended contract has no renewal to decide, no review to make and no conditions to meet (its other obligations stay owed, Call 6).
      if (kind === 'terminated') await cancelRenewalDecision(c, at, user.id, id, 'The contract was terminated', { terminated: true });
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
      const [oid] = await insertObligations(c, at, user.id, id, [f]);
      // A person's own review on the Review date takes the place of Kainow's.
      if (f.type === 'review') await ensureReview(c, at, row, user.id);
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
      if (ob.auto && fields.includes('type')) {
        throw new BadRequestException(`The type of a ${ob.type === 'review' ? 'review' : 'renewal decision'} made by Kainow can't be changed.`);
      }
      if (ob.auto && ob.type === 'review' && (fields.includes('dueOn') || fields.includes('repeat'))) {
        throw new BadRequestException('Change the Review date on the contract instead.');
      }
      const reason = readOptionalReason(b.reason, 'a reason');
      await this.checkObligation(c, row, next, fields);
      await c.query(
        `UPDATE contract_obligations SET type = $2, title = $3, due_on = $4, pic_id = $5, amount = $6, currency = $7, repeat = $8 WHERE id = $1`,
        [oid, next.type, next.title, next.dueOn, next.picId, next.amount, next.currency, next.repeat === null ? null : JSON.stringify(next.repeat)],
      );
      const pick = (o: ObligationFields) => Object.fromEntries(fields.map((k) => [k, o[k]]));
      await this.event(c, at, { contractId: id, obligationId: oid, kind: 'obligation_edited', actorId: user.id, reason, detail: { previous: pick(base), next: pick(next) } });
      if (ob.type === 'condition') await this.conditionsCheck(c, at, user, row);
      // A person's own review may now be due on the Review date, or no longer be.
      if (ob.type === 'review' || next.type === 'review') await ensureReview(c, at, row, user.id);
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
      // Cancelling Kainow's Review ends the reviews; cancelling a person's own keeps the Review date and its reminders.
      await this.afterReview(c, at, user, row, ob, ob.auto ? null : row.reviewOn, reason);
      return { id: oid, status: 'cancelled' };
    });
  }

  async waiveObligation(user: AuthUser, id: string, oid: string, b: Record<string, unknown>): Promise<{ id: string; status: string; nextId: string | null }> {
    return this.tx(async (c, at) => {
      const { row, ob } = await this.obligationForHandler(c, user, id, oid);
      this.refuseClosed(row);
      if (ob.status !== 'open') throw new ConflictException(NOT_OPEN);
      const reason = readReason(b.reason, 'a reason');
      const nextReviewOn = this.nextReviewDate(at, row, ob, b.nextReviewOn);
      await c.query(`UPDATE contract_obligations SET status = 'waived', reason = $2, closed_by = $3, closed_at = $4 WHERE id = $1`, [oid, reason, user.id, at]);
      await this.event(c, at, { contractId: id, obligationId: oid, kind: 'obligation_waived', actorId: user.id, reason });
      const next = await this.repeatNext(c, at, user, ob, id);
      if (ob.type === 'condition') await this.conditionsCheck(c, at, user, row);
      await this.afterReview(c, at, user, row, ob, nextReviewOn ?? next?.dueOn ?? null, reason);
      return { id: oid, status: 'waived', nextId: next?.id ?? null };
    });
  }

  /** The next review date given when an obligation is done or waived: after today, and only for the contract's review. */
  private nextReviewDate(at: Date, row: ContractRow, ob: ObligationRow, v: unknown): string | null {
    if (v === undefined || v === null || v === '') return null;
    if (!isContractReview(row, ob)) throw new BadRequestException("Only a contract's review has a next review date.");
    if (!isDate(v) || v <= todayUtc8(at)) throw new BadRequestException('The next review date must be after today.');
    return v;
  }

  /**
   * After a review is done, waived or cancelled (D186). When it was the contract's, the Review date becomes `nextOn` (null
   * clears it), recorded as an edit by whoever closed the review: the one field its PIC can change without being a handler.
   */
  private async afterReview(c: PoolClient, at: Date, user: AuthUser, row: ContractRow, ob: ObligationRow, nextOn: string | null, reason: string | null) {
    if (ob.type !== 'review') return;
    const reviewOn = isContractReview(row, ob) ? nextOn : row.reviewOn;
    const dateChanged = reviewOn !== row.reviewOn;
    if (dateChanged) {
      await c.query(`UPDATE contracts SET review_on = $2, updated_at = $3 WHERE id = $1`, [row.id, reviewOn, at]);
      await this.event(c, at, { contractId: row.id, kind: 'edited', actorId: user.id, reason, detail: { previous: { reviewOn: row.reviewOn }, next: { reviewOn } } });
    }
    await ensureReview(c, at, { ...row, reviewOn }, user.id, { dateChanged });
  }

  /**
   * Done by a handler, the contract's owner or the obligation's PIC (design §15), with the date and an optional note; for
   * the contract's review, whoever marks it done may set the next review date.
   */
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
      const note = text(b.note, 'Note', 2000, 'The note can be up to 2,000 characters.', true);
      const evidenceRef = text(b.evidenceRef, 'Evidence reference', 300, 'The evidence reference can be up to 300 characters.', true);
      const nextReviewOn = this.nextReviewDate(at, row, ob, b.nextReviewOn);
      await c.query(
        `UPDATE contract_obligations SET status = 'done', done_on = $2, note = $3, evidence_ref = $4, closed_by = $5, closed_at = $6 WHERE id = $1`,
        [oid, b.doneOn, note, evidenceRef, user.id, at],
      );
      await this.event(c, at, { contractId: id, obligationId: oid, kind: 'obligation_done', actorId: user.id, detail: { doneOn: b.doneOn } });
      const next = await this.repeatNext(c, at, user, ob, id);
      if (ob.type === 'condition') await this.conditionsCheck(c, at, user, row);
      await this.afterReview(c, at, user, row, ob, nextReviewOn ?? next?.dueOn ?? null, null);
      return { id: oid, status: 'done', nextId: next?.id ?? null };
    });
  }

  /** After a repeating occurrence is done or waived, the next one (same series, one open at a time); null at the end. */
  private async repeatNext(c: PoolClient, at: Date, user: AuthUser, ob: ObligationRow, contractId: string): Promise<{ id: string; dueOn: string } | null> {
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
    return { id: nid, dueOn };
  }
}
