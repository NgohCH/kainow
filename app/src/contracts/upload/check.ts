/**
 * Checking the rows of a contract upload (D185, design §5 to §7): what each contract comes in as, what Kainow filled in,
 * and every reason it needs fixing. No database and no clock: what they know comes in the context. Contract rules are
 * those of `fields.ts` and `rules.ts`, so the result shown is what saving does. Rows stay in the file's order and reasons
 * in the columns' order, so the same file and context always give the same result.
 */
import type { RawRow } from '../../imports/parse';
import {
  CANT_BE_SAVED, checkContractFields, checkObligationFields, type ContractFields, type ObligationFields, type Problem, REPEAT_ENDS_EARLY, signedInFuture, WITH_AMOUNT,
} from '../fields';
import {
  addDays, isContractReview, isDate, needsRenewalDecision, needsReview, pastEnd, PICK_MONTH_DAY, renewalDecisionDue, renewalsUpTo, renewedEnd, type Repeat,
  signedStatus, tooShortToRenew,
} from '../rules';
import { CONTRACT_COLUMNS, OBLIGATION_COLUMNS, RENEWAL_WORDS, REPEAT_WORDS, TERM_WORDS, TYPE_WORDS, type UploadColumn } from './columns';

type Named = { id: string; name: string };

export interface CheckContext {
  today: string;
  /** Lower-case name → the active categories the person handles. */
  categories: Map<string, Named>;
  /** Lower-case name → the active departments. */
  departments: Map<string, Named>;
  /** Those enabled. */
  currencies: string[];
  /** Lower-case email → the active people of the organisation. */
  people: Map<string, Named>;
  /** In lower case, of contracts not withdrawn. */
  takenReferences: Set<string>;
  /** `sameKey(...)` → 'C-0142', of contracts not withdrawn. */
  existing: Map<string, string>;
}

export interface CheckedObligation {
  line: number;
  fields: ObligationFields | null;
  overdue: boolean;
}

export interface CheckedContract {
  line: number;
  title: string;
  category: string;
  owner: string;
  signed: boolean;
  signedOn: string | null;
  startOn: string | null;
  /** The end it comes in with: after any automatic renewal, where `fields.endOn` is the file's. */
  endOn: string | null;
  /** As in the file; null when blank. */
  currentTermStart: string | null;
  comesInAs: 'draft' | 'active' | 'pending_conditions' | 'expired' | null;
  result: 'ready' | 'warning' | 'needs_fixing';
  reasons: string[];
  warnings: string[];
  filled: string[];
  fields: ContractFields | null;
  obligations: CheckedObligation[];
}

export interface CheckResult {
  contracts: CheckedContract[];
  strays: { line: number; contract: string; reason: string }[];
}

const NOT_A_USER = 'not an active user from the organisation';
const WRITE_DATE = 'write it as 2027-03-31, or use an Excel date';
const FIXED_ONLY = ['Renewal', 'Notice period (days)', 'Current term started'];
/** Text shown from the file is cut to the longest title: a cell can hold 32,767 characters. */
const SHOWN = 200;

const EXCEL_ERRORS = new Set([
  '#NULL!', '#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#NUM!', '#N/A', '#GETTING_DATA', '#SPILL!', '#CALC!', '#FIELD!', '#BLOCKED!', '#CONNECT!', '#BUSY!', '#UNKNOWN!',
]);

/** How names, References and addresses are compared: without regard to capitals. */
export const key = (s: string): string => s.trim().toLowerCase();
const anySpaces = (s: string): string => key(s).replace(/\s+/g, ' ');

/** The same for two contracts with one category, title, counterparty and effective date, whatever their capitals and spaces. */
export const sameKey = (categoryId: string, title: string, counterparty: string, startOn: string): string =>
  JSON.stringify([categoryId, anySpaces(title), anySpaces(counterparty), startOn]);

const longDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
/** "31 March 2028" for 2028-03-31. */
const dayInWords = (date: string): string => longDay.format(new Date(`${date}T00:00:00Z`));

/** A list of choices by their lower-case word, and the reason that names them. */
function choices<T>(words: Record<string, T>): { byWord: Map<string, { value: T; word: string }>; why: string } {
  const all = Object.keys(words);
  return {
    byWord: new Map(all.map((word) => [key(word), { value: words[word], word }])),
    why: `choose ${all.slice(0, -1).join(', ')} or ${all[all.length - 1]}`,
  };
}
const YES_NO = choices({ Yes: true, No: false });
const TERMS = choices(TERM_WORDS);
const RENEWAL = choices(RENEWAL_WORDS);
const TYPES = choices(TYPE_WORDS);
const REPEATS = choices(REPEAT_WORDS);

const CONTRACT_HEADING: Record<keyof ContractFields, string> = {
  reference: 'Reference', title: 'Title', categoryId: 'Category', counterparty: 'Counterparty', departmentId: 'Department', ownerId: 'Owner email', picId: 'PIC email',
  termKind: 'Term', startOn: 'Effective date', endOn: 'End date', reviewOn: 'Review date', signedOn: 'Signed date', renewal: 'Renewal', noticeDays: 'Notice period (days)',
  conditional: 'Conditional', valueAmount: 'Value', valueCurrency: 'Currency', documentRef: 'Document reference', notes: 'Notes',
};
const OBLIGATION_HEADING: Record<keyof ObligationFields, string> = {
  type: 'Type', title: 'Title', dueOn: 'Due date', picId: 'PIC email', amount: 'Amount', currency: 'Currency', repeat: 'Repeats',
};

/** The form's message, to follow a heading. */
function afterHeading(message: string): string {
  if (message === PICK_MONTH_DAY) return 'the due date must be on day 1 to 28, or on the last day of its month';
  if (message.endsWith(CANT_BE_SAVED)) return CANT_BE_SAVED.replace(/\.$/, '');
  const words = message.replace(/^Not posted: /, '').replace(/ and post again\.$/, ' and upload the file again.').replace(/\.$/, '');
  return words.charAt(0).toLowerCase() + words.slice(1);
}

/** One row being read. A heading once refused is read as blank, and gets no second reason from the form's checks. */
class Row {
  private readonly refused = new Set<string>();
  private readonly found: Array<{ at: number; text: string }> = [];

  constructor(
    private readonly raw: RawRow,
    private readonly columns: readonly UploadColumn[],
  ) {
    for (const { heading, required } of columns) {
      const cell = this.cell(heading);
      if (EXCEL_ERRORS.has(cell)) this.refuse(heading, `holds the Excel error ${cell}`);
      else if (required && cell === '') this.say(heading, `${heading} missing`);
    }
  }

  get line(): number {
    return this.raw.line;
  }

  cell(heading: string): string {
    return (this.raw.cells[heading] ?? '').trim();
  }

  given(heading: string): boolean {
    return this.cell(heading) !== '';
  }

  ok(...headings: string[]): boolean {
    return headings.every((h) => !this.refused.has(h));
  }

  text(heading: string): string {
    return this.ok(heading) ? this.cell(heading) : '';
  }

  /** Refuses the heading in these words, as they are. */
  say(heading: string, text: string): void {
    this.refused.add(heading);
    this.found.push({ at: this.columns.findIndex((c) => c.heading === heading), text });
  }

  refuse(heading: string, why: string): void {
    this.say(heading, `${heading}: ${why}`);
  }

  /** A blank cell that can't be filled in because another one is refused: it has no reason of its own. */
  unknown(heading: string): void {
    this.refused.add(heading);
  }

  /** A reason about the row as a whole, after those of its columns. */
  sayOfRow(text: string): void {
    this.found.push({ at: this.columns.length, text });
  }

  refuseIfGiven(heading: string, why: string): void {
    if (this.text(heading) !== '') this.refuse(heading, why);
  }

  date(heading: string): string | null {
    const text = this.text(heading);
    if (text === '') return null;
    if (isDate(text)) return text;
    this.refuse(heading, WRITE_DATE);
    return null;
  }

  /** What the cell's word stands for; null when it is blank or refused. */
  choose<T>(heading: string, byWord: Map<string, T>, why: string): T | null {
    const text = this.text(heading);
    if (text === '') return null;
    const found = byWord.get(key(text));
    if (found === undefined) this.refuse(heading, why);
    return found ?? null;
  }

  /** The form's problems, each under its column. */
  addProblems(result: object, headingOf: (p: Problem) => string): void {
    if (!('problems' in result)) return;
    for (const p of result.problems as Problem[]) {
      const heading = headingOf(p);
      if (this.ok(heading)) this.refuse(heading, afterHeading(p.message));
    }
  }

  /** In column order; the sort keeps the order of reasons about one column. */
  reasons(): string[] {
    return [...this.found].sort((a, b) => a.at - b.at).map((r) => r.text);
  }
}

/**
 * An amount as the form takes it. Commas between thousands are removed. Excel stores 1234.56 as 1234.5600000000002, so 6
 * or more decimals are rounded when that changes no more than 0.000001. Anything else is left for the form to refuse:
 * 1.200 may mean 1,200.
 */
function plainAmount(cell: string): string {
  const text = /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(cell) ? cell.replace(/,/g, '') : cell;
  const m = /^(\d{1,12})\.(\d{6,20})$/.exec(text);
  if (!m) return text;
  // Whole numbers, so nothing is lost: 10^decimals stands for 1.
  const one = 10n ** BigInt(m[2].length);
  const cent = one / 100n;
  const exact = BigInt(m[1] + m[2]);
  const cents = (exact + cent / 2n) / cent;
  const off = exact - cents * cent;
  if ((off < 0n ? -off : off) * 1_000_000n > one) return text;
  return `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`;
}

/** An amount and its currency: the organisation's only one when the cell is blank. With `allowed` false the form refuses the amount. */
function money(row: Row, heading: 'Value' | 'Amount', currencies: string[], filled: string[], allowed = true): { amount: string | null; currency: string | null } {
  const amount = row.given(heading) ? plainAmount(row.text(heading)) : null;
  const given = row.choose('Currency', new Map(currencies.map((c) => [key(c), c])), 'choose one that is turned on for the organisation');
  if (amount === null || row.given('Currency')) return { amount, currency: given };
  if (currencies.length !== 1 || !allowed) {
    if (allowed) row.refuse('Currency', `needed with ${heading === 'Value' ? 'a value' : 'an amount'}`);
    else row.unknown('Currency');
    return { amount, currency: null };
  }
  filled.push(`Currency: ${currencies[0]}`);
  return { amount, currency: currencies[0] };
}

interface Outcome {
  comesInAs: NonNullable<CheckedContract['comesInAs']>;
  startOn: string;
  endOn: string | null;
}

/** What saving makes of a contract: its status, and the term it is then in. Null when its term is too short to renew up to today. */
function outcome(
  k: { signed: boolean; conditional: boolean; termKind: ContractFields['termKind']; startOn: string; endOn: string | null; renewal: string | null; currentTermStart: string | null },
  today: string,
): Outcome | null {
  const term = { startOn: k.currentTermStart ?? k.startOn, endOn: k.endOn };
  if (!k.signed) return { comesInAs: 'draft', ...term };
  const past = pastEnd(k, today);
  if (past === 'expires') return { comesInAs: 'expired', ...term };
  const comesInAs = signedStatus(k.conditional);
  if (past === null) return { comesInAs, ...term };
  const endOn = k.endOn as string;
  const renewed = tooShortToRenew(today, term.startOn, endOn) ? undefined : renewalsUpTo(today, term.startOn, endOn).at(-1);
  return renewed === undefined || renewed.endOn < today ? null : { comesInAs, ...renewed };
}

/** A contract's row on its own, before its obligations and the other rows are looked at. */
function readContractRow(raw: RawRow, ctx: CheckContext) {
  const row = new Row(raw, CONTRACT_COLUMNS);
  const filled: string[] = [];

  const category = row.choose('Category', ctx.categories, 'choose one you handle');
  const owner = row.choose('Owner email', ctx.people, NOT_A_USER);

  let signedOn = row.date('Signed date');
  if (signedOn !== null && signedInFuture(signedOn, ctx.today)) {
    row.refuse('Signed date', "can't be in the future");
    signedOn = null;
  }
  let startOn = row.date('Effective date');
  if (!row.given('Effective date')) {
    if (!row.given('Signed date')) row.say('Effective date', 'Effective date or Signed date: give at least one');
    else if (signedOn === null) row.unknown('Effective date');
    else {
      startOn = signedOn;
      filled.push('Effective date: the signed date');
    }
  }
  const saysSigned = row.choose('Signed', YES_NO.byWord, YES_NO.why)?.value;
  if (saysSigned === false && row.given('Signed date')) row.refuse('Signed', 'says No, but there is a signed date');
  const signed = row.ok('Signed') && saysSigned !== undefined ? saysSigned : row.given('Signed date');

  let pic = row.choose('PIC email', ctx.people, NOT_A_USER);
  if (!row.given('PIC email')) {
    pic = owner;
    if (owner === null) row.unknown('PIC email');
    filled.push('PIC: the owner');
  }

  // Renewal None is true of every contract that isn't a fixed period.
  const fixedOnly = FIXED_ONLY.filter((h) => row.given(h) && !(h === 'Renewal' && RENEWAL.byWord.get(key(row.cell(h)))?.value === 'none'));
  let termKind = row.choose('Term', TERMS.byWord, TERMS.why)?.value ?? null;
  if (!row.given('Term')) {
    // With only the end date forgotten, one reason about it is clearer than one for each column that needs it.
    const fixed = row.given('End date') || (!row.given('Review date') && fixedOnly.length > 0);
    termKind = fixed ? 'fixed' : 'open';
    filled.push(`Term: ${fixed ? 'Fixed period' : 'Open-ended'}`);
  }
  if (termKind === 'fixed' && !row.given('End date')) row.refuse('End date', row.given('Term') ? 'needed for a fixed period' : `needed with ${fixedOnly[0]}`);
  if (termKind === 'open' || termKind === 'one_off') {
    row.refuseIfGiven('End date', `${termKind === 'open' ? 'an open-ended' : 'a one-off'} contract has none`);
    for (const h of fixedOnly) row.refuseIfGiven(h, 'only for a fixed period');
  }
  if (termKind === 'fixed' || termKind === 'one_off') row.refuseIfGiven('Review date', 'only for an open-ended contract');

  const endOn = row.date('End date');
  let currentTermStart = row.date('Current term started');
  if (currentTermStart !== null) {
    if (row.ok('Signed') && !signed) row.refuse('Current term started', 'only for a signed contract');
    else if (startOn !== null && currentTermStart <= startOn) row.refuse('Current term started', 'must be after the effective date');
    else if (endOn !== null && currentTermStart > endOn) row.refuse('Current term started', 'must be on or before the end date');
    if (!row.ok('Current term started')) currentTermStart = null;
  }
  let renewal = row.choose('Renewal', RENEWAL.byWord, RENEWAL.why)?.value ?? null;
  if (termKind === 'fixed' && !row.given('Renewal')) {
    renewal = 'none';
    filled.push('Renewal: None');
  }
  const notice = row.text('Notice period (days)');
  const noticeDays = notice === '' ? null : /^\d+$/.test(notice) ? Number(notice) : NaN;
  const reviewOn = row.date('Review date');
  const conditional = row.choose('Conditional', YES_NO.byWord, YES_NO.why)?.value ?? false;
  const department = row.choose('Department', ctx.departments, 'choose one from the list');
  const value = money(row, 'Value', ctx.currencies, filled);

  const form = checkContractFields(
    {
      reference: row.text('Reference'), title: row.text('Title'), categoryId: category?.id, counterparty: row.text('Counterparty'), departmentId: department?.id,
      ownerId: owner?.id, picId: pic?.id, termKind, startOn, endOn, reviewOn, signedOn, renewal, noticeDays, conditional,
      valueAmount: value.amount, valueCurrency: value.currency, documentRef: row.text('Document reference'), notes: row.text('Notes'),
    },
    {},
  );
  row.addProblems(form, (p) => CONTRACT_HEADING[p.field as keyof ContractFields]);

  // Known only when every cell it depends on is.
  let becomes: Outcome | null = null;
  if (termKind !== null && startOn !== null && row.ok('Signed', 'Effective date', 'End date', 'Current term started', 'Renewal')) {
    becomes = outcome({ signed, conditional, termKind, startOn, endOn, renewal, currentTermStart }, ctx.today);
    if (becomes === null) {
      row.refuse(currentTermStart === null ? 'Effective date' : 'Current term started', 'the term is too short to renew up to today. Check this date and the end date');
    }
  }
  const running = becomes?.comesInAs === 'active' || becomes?.comesInAs === 'pending_conditions';
  return {
    row, filled, category, owner, pic, signed, signedOn, termKind, startOn, endOn, currentTermStart, renewal, noticeDays, reviewOn, conditional, becomes,
    fields: 'fields' in form ? form.fields : null,
    makesDecision: running && termKind !== null && row.ok('Notice period (days)') && needsRenewalDecision({ termKind, endOn, renewal, noticeDays }),
  };
}
type ReadContract = ReturnType<typeof readContractRow>;

/** Repeats on the due date's day, or on the last day when it is the last of its month; 28 February repeats on the 28th. */
function monthDay(dueOn: string): number | 'last' {
  const day = Number(dueOn.slice(8));
  return day > 28 && addDays(dueOn, 1).endsWith('-01') ? 'last' : day;
}

/** An obligation's row. `contract` is null when the row doesn't say for certain which one it belongs to. */
function readObligationRow(raw: RawRow, ctx: CheckContext, contract: ReadContract | null) {
  const row = new Row(raw, OBLIGATION_COLUMNS);
  const filled: string[] = [];

  const type = row.choose('Type', TYPES.byWord, TYPES.why);
  const dueOn = row.date('Due date');
  let title = row.text('Title');
  if (!row.given('Title')) {
    if (type === null) row.unknown('Title');
    else title = type.word;
    filled.push(`Title: ${title}`);
  }
  let pic = row.choose('PIC email', ctx.people, NOT_A_USER);
  if (!row.given('PIC email')) {
    pic = contract?.pic ?? null;
    if (pic === null) row.unknown('PIC email');
    filled.push("PIC: the contract's PIC");
  }
  const { amount, currency } = money(row, 'Amount', ctx.currencies, filled, type === null || WITH_AMOUNT.has(type.value));

  if (!row.given('Repeats')) row.refuseIfGiven('Repeat until', 'only with Repeats');
  const every = row.choose('Repeats', REPEATS.byWord, REPEATS.why)?.value ?? null;
  const until = row.date('Repeat until');
  let repeat: Repeat | null = null;
  if (every !== null) {
    // Without a due date the row is refused already, and any day does for the other checks.
    const rule: Repeat['rule'] = every === 'month' ? { every, day: dueOn === null ? 1 : monthDay(dueOn) } : { every };
    repeat = until === null ? { rule } : { rule, end: { until } };
  }

  const form = checkObligationFields({ type: type?.value, title, dueOn, picId: pic?.id, amount, currency, repeat }, {});
  row.addProblems(form, (p) => (p.message === REPEAT_ENDS_EARLY ? 'Repeat until' : OBLIGATION_HEADING[p.field as keyof ObligationFields]));

  if (contract !== null && type !== null) {
    if (type.value === 'condition' && !contract.conditional && contract.row.ok('Conditional')) row.refuse('Type', 'only a conditional contract can have conditions');
    if (type.value === 'renewal_decision' && contract.makesDecision) row.say('Type', 'Kainow adds the Renewal decision itself. Remove this row.');
    // A Draft's Review is made when it is signed.
    const signedLater = { status: 'active', termKind: contract.termKind ?? '', reviewOn: contract.reviewOn };
    if (dueOn !== null && isContractReview(signedLater, { type: type.value, auto: false, dueOn })) row.say('Type', 'Kainow adds the Review itself. Remove this row.');
  }
  return { row, filled, type: type?.value ?? null, dueOn, fields: 'fields' in form ? form.fields : null };
}
type ReadObligation = ReturnType<typeof readObligationRow>;

/** Which rows hold each text: the first two, enough to find one and to name another. */
class Holders {
  private readonly rows = new Map<string, ReadContract[]>();

  add(text: string, k: ReadContract): void {
    const held = this.rows.get(text);
    if (held === undefined) this.rows.set(text, [k]);
    else if (held.length < 2) held.push(k);
  }

  first(text: string): ReadContract | undefined {
    return this.rows.get(text)?.[0];
  }

  other(text: string, than: ReadContract): ReadContract | undefined {
    return this.rows.get(text)?.find((k) => k !== than);
  }
}

/** Refuses what two contracts of the file can't both have, or one already in the register has. Returns how obligations find theirs. */
function compareRows(contracts: ReadContract[], ctx: CheckContext) {
  const references = new Holders();
  const labels = new Holders();
  const same = new Holders();
  const sameOf = (k: ReadContract): string | null =>
    k.category !== null && k.startOn !== null && k.row.ok('Title', 'Counterparty') ? sameKey(k.category.id, k.row.text('Title'), k.row.text('Counterparty'), k.startOn) : null;
  // A Reference that needs fixing, for example one too long, still says which obligations are its own. An Excel error says nothing.
  const nameIn = (k: ReadContract, heading: string): string => (EXCEL_ERRORS.has(k.row.cell(heading)) ? '' : key(k.row.cell(heading)));
  const all = contracts.map((k) => ({ k, reference: nameIn(k, 'Reference'), label: nameIn(k, 'Row label'), sameAs: sameOf(k) }));
  for (const { k, reference, label, sameAs } of all) {
    if (reference !== '') references.add(reference, k);
    if (label !== '') labels.add(label, k);
    if (sameAs !== null) same.add(sameAs, k);
  }

  /** The labels and References that could mean two contracts, and those contracts. */
  const unclear = new Set<string | ReadContract>();
  for (const { k, reference, label, sameAs } of all) {
    if (reference !== '') {
      const twice = references.other(reference, k);
      const asLabel = labels.other(reference, k);
      if (twice) k.row.refuse('Reference', `also used on row ${twice.row.line}`);
      else if (asLabel) k.row.refuse('Reference', `row ${asLabel.row.line} has it as its Row label`);
      if (ctx.takenReferences.has(reference)) k.row.refuse('Reference', 'another contract already has this reference');
      if (twice || asLabel) unclear.add(reference).add(k);
    }
    if (label !== '') {
      const twice = labels.other(label, k);
      const asReference = references.other(label, k);
      if (twice) k.row.refuse('Row label', `also used on row ${twice.row.line}`);
      else if (asReference) k.row.refuse('Row label', `row ${asReference.row.line} has it as its Reference`);
      if (twice || asReference) unclear.add(label).add(k);
    }
    if (sameAs !== null) {
      const twice = same.other(sameAs, k);
      if (twice) k.row.sayOfRow(`The same contract as on row ${twice.row.line}: same category, title, counterparty and effective date`);
      const number = ctx.existing.get(sameAs);
      if (number !== undefined) k.row.sayOfRow(`Already in the register as ${number}`);
    }
  }
  return { find: (name: string): ReadContract | undefined => labels.first(name) ?? references.first(name), unclear };
}

/** What the person should know about a contract that is ready. */
function warningsOf(k: ReadContract, fields: ContractFields, becomes: Outcome, obligations: CheckedObligation[], today: string): string[] {
  if (becomes.comesInAs === 'draft') return ['Comes in as a Draft and sends no reminders. If it is signed, put Yes under Signed.'];
  const out: string[] = [];
  const { endOn } = becomes;
  if (becomes.comesInAs === 'expired') out.push('Past its end date: comes in as Expired.');
  else if (endOn !== null && endOn !== fields.endOn) out.push(`Past its end date: renewed automatically, and now ends on ${dayInWords(endOn)}.`);
  if (k.makesDecision && endOn !== null) {
    const due = renewalDecisionDue(endOn, fields.noticeDays);
    const why = fields.noticeDays === null ? `The contract ends on ${dayInWords(endOn)}` : `The notice deadline, ${dayInWords(due)}, has passed`;
    if (due < today) out.push(`${why}: the Renewal decision is due today.`);
  }
  if (needsReview({ ...fields, status: becomes.comesInAs }) && (fields.reviewOn as string) < today) {
    out.push(`The Review date, ${dayInWords(fields.reviewOn as string)}, has passed: the Review is due today.`);
  }
  if (obligations.length === 0) {
    if (fields.termKind === 'open' && fields.reviewOn === null) out.push('No reminders will be sent: this contract has no end date, no Review date and no obligations.');
    if (fields.termKind === 'one_off') out.push('No reminders will be sent: this contract has no obligations.');
  }
  for (const o of obligations) if (o.overdue) out.push(`Obligations row ${o.line}: already overdue. Overdue reminders start with the next daily run.`);
  return out;
}

/** "Next renewal runs to 31 March 2028", for a term that renews automatically. */
function nextRenewal(startOn: string, endOn: string): string {
  // Dates have years of four figures; 9999-12-31 is often used for "no end".
  const latestYear = 2 * Number(endOn.slice(0, 4)) - Number(startOn.slice(0, 4)) + 1;
  return latestYear > 9999 ? 'Next renewal runs past the year 9999' : `Next renewal runs to ${dayInWords(renewedEnd(startOn, endOn))}`;
}

/** The contract with its obligations: saved together or not at all. */
function finish(k: ReadContract, rows: ReadObligation[], unclear: boolean, today: string): CheckedContract {
  // A Type that can't be read may be the Condition.
  const mayHaveCondition = unclear || rows.some((o) => o.type === null || o.type === 'condition');
  if (k.signed && k.row.ok('Signed', 'Conditional') && k.conditional && !mayHaveCondition) k.row.refuse('Conditional', 'add its conditions on the Obligations sheet');

  const obligations: CheckedObligation[] = [];
  const reasons = k.row.reasons();
  for (const o of rows) {
    const wrong = o.row.reasons();
    for (const r of wrong) reasons.push(`Obligations row ${o.row.line}: ${r}`);
    // As in the register, nothing on a Draft is overdue.
    obligations.push({ line: o.row.line, fields: wrong.length > 0 ? null : o.fields, overdue: k.signed && o.dueOn !== null && o.dueOn < today });
  }
  const shown = {
    line: k.row.line,
    title: k.row.cell('Title').slice(0, SHOWN),
    category: k.category?.name ?? '',
    owner: k.owner?.name ?? '',
    signed: k.signed,
    signedOn: k.signedOn,
    startOn: k.startOn,
    currentTermStart: k.currentTermStart,
  };
  const { fields, becomes } = k;
  if (reasons.length > 0 || fields === null || becomes === null) {
    return { ...shown, endOn: k.endOn, comesInAs: null, result: 'needs_fixing', reasons, warnings: [], filled: [], fields: null, obligations };
  }
  const warnings = warningsOf(k, fields, becomes, obligations, today);
  const filled = [...k.filled];
  if (fields.renewal === 'auto') filled.push(nextRenewal(becomes.startOn, becomes.endOn as string));
  for (const o of rows) if (o.filled.length > 0) filled.push(`Obligations row ${o.row.line}: ${o.filled.join(', ')}`);
  return { ...shown, endOn: becomes.endOn, comesInAs: becomes.comesInAs, result: warnings.length > 0 ? 'warning' : 'ready', reasons, warnings, filled, fields, obligations };
}

/** Every contract of the file with its obligations, checked; and the obligations that name no contract in it. */
export function checkUpload(contracts: RawRow[], obligations: RawRow[], ctx: CheckContext): CheckResult {
  const read = contracts.map((r) => readContractRow(r, ctx));
  const { find, unclear } = compareRows(read, ctx);
  const rowsOf = new Map<ReadContract, ReadObligation[]>(read.map((k) => [k, []]));
  const strays: CheckResult['strays'] = [];
  for (const r of obligations) {
    const name = (r.cells.Contract ?? '').trim();
    const contract = find(key(name));
    // With an unclear name it is kept with the first such contract, so it is never lost, but not checked against it.
    const o = readObligationRow(r, ctx, contract === undefined || unclear.has(key(name)) ? null : contract);
    if (contract !== undefined) {
      rowsOf.get(contract)?.push(o);
      continue;
    }
    if (o.row.ok('Contract')) o.row.refuse('Contract', 'no contract in the file has this Row label or Reference');
    strays.push({ line: r.line, contract: name.slice(0, SHOWN), reason: o.row.reasons().join('; ') });
  }
  return { contracts: read.map((k) => finish(k, rowsOf.get(k) ?? [], unclear.has(k), ctx.today)), strays };
}
