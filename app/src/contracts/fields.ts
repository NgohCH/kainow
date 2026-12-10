/**
 * Reading and checking a contract's and an obligation's fields (D167, design §8, §9), in one place. The `check…`
 * functions return every problem with its field; the `read…` functions refuse with the first one (400). Checks needing
 * the database (people, category, department, currency) are the caller's.
 */
import { BadRequestException } from '@nestjs/common';
import { refuseSecrets } from '../discussion/messages';
import { parseAmount, toDecimalString } from '../finance/money';
import { isUuid } from './admin.service';
import { isDate, readRepeat, type Repeat } from './rules';

export const OWNER = 'The owner must be an active user from the organisation.';
export const PIC = 'The PIC must be an active user from the organisation.';

const SIGNED_FUTURE = "The signed date can't be in the future.";
/** Follows the field's name. */
export const CANT_BE_SAVED = "holds a character that can't be saved. Type the text again.";
export const REPEAT_ENDS_EARLY = 'Choose an end date on or after the due date.';

export const TERM_KINDS = ['fixed', 'open', 'one_off'] as const;
export const RENEWALS = ['none', 'auto', 'decision'] as const;
export const TYPES = ['payment', 'stamp_duty', 'deliverable', 'condition', 'review', 'renewal_decision', 'notice', 'other'] as const;
/** The obligation types that can have an amount. */
export const WITH_AMOUNT: ReadonlySet<string> = new Set(['payment', 'stamp_duty']);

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

export interface ObligationFields {
  type: (typeof TYPES)[number];
  title: string;
  dueOn: string;
  picId: string;
  amount: string | null;
  currency: string | null;
  repeat: Repeat | null;
}

/** Why a field is refused, in the words the form shows. */
export type Problem = { field: string; message: string };

/** Whether a signed date is refused for being after today. */
export const signedInFuture = (signedOn: string, today: string): boolean => signedOn > today;

export function refuseFutureSigning(signedOn: string, today: string): void {
  if (signedInFuture(signedOn, today)) throw new BadRequestException(SIGNED_FUTURE);
}

/** What the database refuses in text or in JSON: a NUL, and half of a character pair (with the `u` flag, whole pairs don't match). */
const UNSAVEABLE = /[\u0000\uD800-\uDFFF]/u;

/** Refuses text the database can't hold. `name` is the field's. */
export function refuseUnsaveable(s: string, name: string): void {
  if (UNSAVEABLE.test(s)) throw new BadRequestException(`${name} ${CANT_BE_SAVED}`);
}

/** Trimmed text of up to `max` characters; required unless `optional` (then empty is null). `name` is the field's, for a refusal. */
export function text(v: unknown, name: string, max: number, message: string, optional = false): string | null {
  if (optional && (v === undefined || v === null || (typeof v === 'string' && v.trim() === ''))) return null;
  const s = typeof v === 'string' ? v.trim() : '';
  if (s === '' || s.length > max) throw new BadRequestException(message);
  refuseUnsaveable(s, name);
  refuseSecrets(s);
  return s;
}

function optionalDate(v: unknown, message: string): string | null {
  if (v === undefined || v === null || v === '') return null;
  if (!isDate(v)) throw new BadRequestException(message);
  return v;
}

/** A money amount (0 or more, up to 2 decimals) as a decimal string, or null. */
export function amount(v: unknown): string | null {
  if (v === undefined || v === null || v === '') return null;
  return toDecimalString(parseAmount(typeof v === 'number' ? String(v) : v, { allowZero: true }));
}

/** Runs the checks one by one, keeping each refusal against its field. */
class Checks<F> {
  readonly problems: Problem[] = [];

  refuse(field: keyof F & string, message: string): void {
    this.problems.push({ field, message });
  }

  /** What `work` reads, or undefined when it refuses. */
  read<T>(field: keyof F & string, work: () => T): T | undefined {
    try {
      return work();
    } catch (err) {
      if (!(err instanceof BadRequestException)) throw err;
      this.refuse(field, err.message);
      return undefined;
    }
  }

  /** An amount and its currency, both or neither; a missing one is the field refused. */
  money(amountField: keyof F & string, currencyField: keyof F & string, givenAmount: unknown, givenCurrency: unknown, message: string) {
    const value = this.read(amountField, () => amount(givenAmount));
    const currency = givenCurrency === undefined || givenCurrency === null || givenCurrency === '' ? null : givenCurrency;
    // With the amount itself refused, whether they go together can't be said.
    if (value !== undefined && ((value === null) !== (currency === null) || (currency !== null && typeof currency !== 'string'))) {
      this.refuse(value === null ? amountField : currencyField, message);
    }
    return { value, currency: currency as string | null };
  }
}

/**
 * The contract's fields after applying `src` over `base`, checked and normalised (design §8), or every problem in the
 * order checked. Fields that don't belong to the term kind are cleared. A check that needs another field is left out
 * when that field is itself refused.
 */
export function checkContractFields(src: Record<string, unknown>, base: Partial<ContractFields>): { fields: ContractFields } | { problems: Problem[] } {
  const pick = (k: keyof ContractFields) => (Object.prototype.hasOwnProperty.call(src, k) ? src[k] : base[k]);
  const checks = new Checks<ContractFields>();
  const kind = pick('termKind') as ContractFields['termKind'];
  if (!TERM_KINDS.includes(kind)) checks.refuse('termKind', 'Choose the term: fixed period, open-ended or one-off.');
  const categoryId = pick('categoryId');
  if (!isUuid(categoryId)) checks.refuse('categoryId', 'Choose an active category.');
  const departmentId = pick('departmentId');
  if (departmentId !== undefined && departmentId !== null && departmentId !== '' && !isUuid(departmentId)) checks.refuse('departmentId', 'Choose a department from the list.');
  const ownerId = pick('ownerId');
  if (!isUuid(ownerId)) checks.refuse('ownerId', OWNER);
  const picId = pick('picId');
  if (!isUuid(picId)) checks.refuse('picId', PIC);
  const startOn = pick('startOn');
  if (!isDate(startOn)) checks.refuse('startOn', kind === 'one_off' ? 'Give the date.' : 'Give the effective date.');
  let endOn: string | null = null;
  let renewal: ContractFields['renewal'] = null;
  let noticeDays: number | null = null;
  if (kind === 'fixed') {
    const e = pick('endOn');
    if (!isDate(e) || (isDate(startOn) && e < startOn)) checks.refuse('endOn', 'Give an end date on or after the effective date.');
    else endOn = e;
    const r = pick('renewal');
    if (!RENEWALS.includes(r as never)) checks.refuse('renewal', 'Choose how it renews: not at all, automatically or by decision.');
    else renewal = r as ContractFields['renewal'];
    const n = pick('noticeDays');
    if (n !== undefined && n !== null && n !== '') {
      if (!(typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 3650)) checks.refuse('noticeDays', 'The notice period must be 1 to 3,650 days.');
      else noticeDays = n;
    }
  }
  const reviewOn = kind === 'open' ? checks.read('reviewOn', () => optionalDate(pick('reviewOn'), 'Give a valid review date.')) : null;
  const signedOn = checks.read('signedOn', () => optionalDate(pick('signedOn'), 'Give a valid signed date.'));
  const conditional = pick('conditional') ?? false;
  if (typeof conditional !== 'boolean') checks.refuse('conditional', 'Say whether the contract is conditional.');
  const value = checks.money('valueAmount', 'valueCurrency', pick('valueAmount'), pick('valueCurrency'), 'Give both the value and its currency, or neither.');
  const reference = checks.read('reference', () => text(pick('reference'), 'Reference', 100, 'The reference can be up to 100 characters.', true));
  const title = checks.read('title', () => text(pick('title'), 'Title', 200, 'Give a title (up to 200 characters).'));
  const counterparty = checks.read('counterparty', () => text(pick('counterparty'), 'Counterparty', 200, 'Give the counterparty (up to 200 characters).'));
  const documentRef = checks.read('documentRef', () => text(pick('documentRef'), 'Document reference', 300, 'The document reference can be up to 300 characters.', true));
  const notes = checks.read('notes', () => text(pick('notes'), 'Notes', 2000, 'Notes can be up to 2,000 characters.', true));
  if (checks.problems.length > 0) return { problems: checks.problems };
  // No problem was found, so every value below has been read.
  return {
    fields: {
      reference: reference as string | null,
      title: title as string,
      categoryId: categoryId as string,
      counterparty: counterparty as string,
      departmentId: (departmentId || null) as string | null,
      ownerId: ownerId as string,
      picId: picId as string,
      termKind: kind,
      startOn: startOn as string,
      endOn,
      reviewOn: reviewOn as string | null,
      signedOn: signedOn as string | null,
      renewal,
      noticeDays,
      conditional: conditional as boolean,
      valueAmount: value.value as string | null,
      valueCurrency: value.currency,
      documentRef: documentRef as string | null,
      notes: notes as string | null,
    },
  };
}

/** An obligation's fields after applying `src` over `base`, as `checkContractFields` does for a contract. */
export function checkObligationFields(src: Record<string, unknown>, base: Partial<ObligationFields>): { fields: ObligationFields } | { problems: Problem[] } {
  const pick = (k: keyof ObligationFields) => (Object.prototype.hasOwnProperty.call(src, k) ? src[k] : base[k]);
  const checks = new Checks<ObligationFields>();
  const type = pick('type') as ObligationFields['type'];
  const typeKnown = TYPES.includes(type);
  if (!typeKnown) checks.refuse('type', 'Choose the obligation type.');
  const title = checks.read('title', () => text(pick('title'), 'Title', 200, 'Give the obligation a title (up to 200 characters).'));
  const dueOn = pick('dueOn');
  if (!isDate(dueOn)) checks.refuse('dueOn', 'Give the due date.');
  const picId = pick('picId');
  if (!isUuid(picId)) checks.refuse('picId', PIC);
  const { value, currency } = checks.money('amount', 'currency', pick('amount'), pick('currency'), 'Give both the amount and its currency, or neither.');
  if (typeof value === 'string' && typeKnown && !WITH_AMOUNT.has(type)) checks.refuse('amount', 'Only a payment or stamp duty has an amount.');
  const repeat = checks.read('repeat', () => readRepeat(pick('repeat')));
  if (repeat && type === 'condition') checks.refuse('repeat', "A condition can't repeat.");
  if (repeat?.end && 'until' in repeat.end && isDate(dueOn) && repeat.end.until < dueOn) checks.refuse('repeat', REPEAT_ENDS_EARLY);
  if (checks.problems.length > 0) return { problems: checks.problems };
  return {
    fields: { type, title: title as string, dueOn: dueOn as string, picId: picId as string, amount: value as string | null, currency, repeat: repeat as Repeat | null },
  };
}

/** The contract's fields, refusing with the first problem (400). */
export function readContract(src: Record<string, unknown>, base: Partial<ContractFields>): ContractFields {
  const r = checkContractFields(src, base);
  if ('problems' in r) throw new BadRequestException(r.problems[0].message);
  return r.fields;
}

/** The obligation's fields, refusing with the first problem (400). */
export function readObligation(src: Record<string, unknown>, base: Partial<ObligationFields>): ObligationFields {
  const r = checkObligationFields(src, base);
  if ('problems' in r) throw new BadRequestException(r.problems[0].message);
  return r.fields;
}
