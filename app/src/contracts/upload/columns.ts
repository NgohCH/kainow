/**
 * The two sheets of a contract upload (D185, design §5): their headings, choices, limits and guidance. The template, the
 * reader and the "rows to fix" file all work from these lists, so they can't differ.
 */
import type { SheetSpec } from '../../imports/sheets';
import type { ContractFields, ObligationFields } from '../fields';
import type { Repeat } from '../rules';

export const MAX_CONTRACTS = 500;
export const MAX_OBLIGATIONS = 2000;

/** The sheets' words and the values stored for them. */
export const TERM_WORDS: Record<string, ContractFields['termKind']> = { 'Fixed period': 'fixed', 'Open-ended': 'open', 'One-off': 'one_off' };
export const RENEWAL_WORDS: Record<string, NonNullable<ContractFields['renewal']>> = { None: 'none', 'Renews automatically': 'auto', 'By decision': 'decision' };
export const TYPE_WORDS: Record<string, ObligationFields['type']> = {
  Payment: 'payment',
  'Stamp duty': 'stamp_duty',
  Deliverable: 'deliverable',
  Condition: 'condition',
  Review: 'review',
  'Renewal decision': 'renewal_decision',
  Notice: 'notice',
  Other: 'other',
};
export const REPEAT_WORDS: Record<string, Repeat['rule']['every']> = { 'Every week': 'week', 'Every month': 'month', 'Every year': 'year' };

/** The lists that are the same for everyone; categories, departments and currencies come from the organisation. */
export const FIXED_LISTS = {
  'Yes or No': ['Yes', 'No'],
  Term: Object.keys(TERM_WORDS),
  Renewal: Object.keys(RENEWAL_WORDS),
  Type: Object.keys(TYPE_WORDS),
  Repeats: Object.keys(REPEAT_WORDS),
};
export type ListName = 'Category' | 'Department' | 'Currency' | keyof typeof FIXED_LISTS;

export interface UploadColumn {
  heading: string;
  /** Needed on every row: the heading ends with "*" and the sheet can't do without it. */
  required?: true;
  /** When it is needed, for a column needed only sometimes. */
  needed?: string;
  /** What Kainow does when the cell is blank. */
  blank: string;
  /** What to put in it. */
  about: string;
  /** Text unless stated. */
  kind?: 'date' | 'number';
  /** The list its drop-down offers. */
  list?: ListName;
  /** Its cell in each worked example. */
  examples: readonly string[];
}

const NEEDS_FIXING = 'Needs fixing';
const PERSON = 'An active user from the organisation. Set these people up in Kainow first.';

/** The examples are a fixed period already renewed, an open-ended contract with no signing date, and a one-off. */
export const CONTRACT_COLUMNS: readonly UploadColumn[] = [
  { heading: 'Title', required: true, blank: NEEDS_FIXING, about: 'Up to 200 characters.', examples: ['Accounting software licence', 'Office cleaning', 'Purchase of laptops'] },
  { heading: 'Category', required: true, blank: NEEDS_FIXING, about: 'Choose from the list, which holds the categories you handle.', list: 'Category', examples: ['Software', 'Services', 'Purchases'] },
  { heading: 'Counterparty', required: true, blank: NEEDS_FIXING, about: 'The other party. Up to 200 characters.', examples: ['Vendor A', 'Partner B', 'Vendor C'] },
  { heading: 'Owner email', required: true, blank: NEEDS_FIXING, about: PERSON, examples: ['ada@example.org', 'ada@example.org', 'dee@example.org'] },
  {
    heading: 'Effective date',
    needed: 'This or Signed date',
    blank: 'The signed date is used',
    about: 'The day the contract takes effect. It can be before, on or after the signed date. For a one-off contract, put its date here.',
    kind: 'date',
    examples: ['2015-04-01', '2023-12-01', '2026-10-15'],
  },
  { heading: 'Signed date', needed: 'This or Effective date', blank: 'See "Signed"', about: "The day the contract was signed. It can't be in the future.", kind: 'date', examples: ['2015-03-12', '', '2026-10-01'] },
  {
    heading: 'Signed',
    blank: 'Yes when there is a signed date, otherwise No',
    about: "Put Yes for a signed contract whose signing date isn't known. A contract that isn't signed comes in as a Draft and sends no reminders. No together with a signed date needs fixing.",
    list: 'Yes or No',
    examples: ['', 'Yes', ''],
  },
  { heading: 'PIC email', blank: 'The owner', about: PERSON, examples: ['dee@example.org', '', ''] },
  {
    heading: 'Term',
    blank: 'Fixed period when there is an end date, otherwise Open-ended',
    about: "Leave blank the columns that don't belong to the term; Renewal can also say None. An end date on a one-off contract needs fixing, for example.",
    list: 'Term',
    examples: ['Fixed period', 'Open-ended', 'One-off'],
  },
  {
    heading: 'End date',
    needed: 'For a fixed period',
    blank: 'With Term blank too, the contract is Open-ended',
    about: 'On or after the effective date. A signed contract already past its end date comes in as Expired or, when it renews automatically, is renewed up to today.',
    kind: 'date',
    examples: ['2027-03-31', '', ''],
  },
  {
    heading: 'Current term started',
    blank: 'The effective date',
    about: 'For a signed fixed period that has already been renewed: the day its present term started. Without it, Kainow takes the whole time since the effective date as one term, and an automatic renewal adds another term as long. After the effective date, and on or before the end date.',
    kind: 'date',
    examples: ['2026-04-01', '', ''],
  },
  { heading: 'Renewal', blank: 'None, for a fixed period', about: 'For a fixed period. On any other contract, leave it blank or put None.', list: 'Renewal', examples: ['Renews automatically', '', ''] },
  { heading: 'Notice period (days)', blank: 'None', about: 'For a fixed period only. A whole number from 1 to 3,650.', kind: 'number', examples: ['60', '', ''] },
  {
    heading: 'Review date',
    blank: 'None',
    about: "For an open-ended contract only. Once the contract is signed, Kainow adds a Review due on this date and reminds people of it, so don't list that Review on the Obligations sheet.",
    kind: 'date',
    examples: ['', '2027-06-01', ''],
  },
  { heading: 'Conditional', blank: 'No', about: 'Yes when the contract depends on conditions still to be met. List them on the Obligations sheet with the type Condition.', list: 'Yes or No', examples: ['', '', 'No'] },
  { heading: 'Reference', blank: 'None', about: "Your own number for the contract, up to 100 characters. Two contracts can't have the same one.", examples: ['LIC-2015-07', '', 'PO-118'] },
  { heading: 'Department', blank: 'None', about: 'Choose from the list.', list: 'Department', examples: ['Finance', '', ''] },
  { heading: 'Value', blank: 'Not provided, never zero', about: 'A number with up to 2 decimals.', kind: 'number', examples: ['12000.00', '', '8450.50'] },
  { heading: 'Currency', needed: 'With a value', blank: "The organisation's currency, when only one is enabled", about: 'Choose from the list. Leave it blank when there is no value.', list: 'Currency', examples: ['MYR', '', 'MYR'] },
  { heading: 'Document reference', blank: 'None', about: 'Where the signed document is kept. Up to 300 characters.', examples: ['Finance cabinet 2, file 7', '', ''] },
  { heading: 'Notes', blank: 'None', about: 'Up to 2,000 characters.', examples: ['', 'Signing date not found in the file', ''] },
  {
    heading: 'Row label',
    needed: 'With obligations and no Reference',
    blank: 'The Reference',
    about: "Joins obligations to their contract inside this file. It is not saved. Give each contract a different one, and don't use another contract's Reference.",
    examples: ['', 'Cleaning', ''],
  },
];

export const OBLIGATION_COLUMNS: readonly UploadColumn[] = [
  { heading: 'Contract', required: true, blank: NEEDS_FIXING, about: "The contract's Row label or Reference on the Contracts sheet.", examples: ['LIC-2015-07'] },
  {
    heading: 'Type',
    required: true,
    blank: NEEDS_FIXING,
    about: "Choose from the list. Kainow adds some itself, so don't list them: the Renewal decision of a signed fixed period that is renewed by decision or has a notice period, and the Review on a contract's Review date.",
    list: 'Type',
    examples: ['Payment'],
  },
  { heading: 'Due date', required: true, blank: NEEDS_FIXING, about: 'A date already past comes in as overdue.', kind: 'date', examples: ['2027-01-28'] },
  { heading: 'Title', blank: 'The type\'s name, for example "Stamp duty"', about: 'Up to 200 characters.', examples: ['Monthly licence fee'] },
  { heading: 'PIC email', blank: "The contract's PIC", about: PERSON, examples: [''] },
  { heading: 'Amount', blank: 'Not provided', about: 'Only for Payment and Stamp duty. A number with up to 2 decimals.', kind: 'number', examples: ['1000.00'] },
  { heading: 'Currency', needed: 'With an amount', blank: "The organisation's currency, when only one is enabled", about: 'Choose from the list. Leave it blank when there is no amount.', list: 'Currency', examples: ['MYR'] },
  {
    heading: 'Repeats',
    blank: "Doesn't repeat",
    about: "Every month repeats on the due date's day. A due date on the last day of its month repeats on the last day, except 28 February, which repeats on the 28th. Any other due date on the 29th or 30th needs fixing. A Condition can't repeat.",
    list: 'Repeats',
    examples: ['Every month'],
  },
  { heading: 'Repeat until', blank: 'No end', about: 'Only with Repeats. On or after the due date.', kind: 'date', examples: ['2027-03-28'] },
];

export const CONTRACT_HEADINGS: readonly string[] = CONTRACT_COLUMNS.map((c) => c.heading);
export const OBLIGATION_HEADINGS: readonly string[] = OBLIGATION_COLUMNS.map((c) => c.heading);

/** The extra column of the "rows to fix" file, passed over when that file is uploaded. */
export const TO_FIX = 'To fix';

export const LISTS_SHEET = 'Lists';
export const GUIDE_SHEET = 'How to fill it in';
/** The template's sheets that hold no rows, so they are not reported as not used. */
export const OTHER_SHEETS: readonly string[] = [LISTS_SHEET, GUIDE_SHEET];

const required = (columns: readonly UploadColumn[]): string[] => columns.filter((c) => c.required).map((c) => c.heading);

export const CONTRACTS_SHEET: SheetSpec = {
  name: 'Contracts',
  headings: CONTRACT_HEADINGS,
  required: required(CONTRACT_COLUMNS),
  ignored: [TO_FIX],
  maxRows: MAX_CONTRACTS,
  tooMany: `The file has more than ${MAX_CONTRACTS.toLocaleString('en-GB')} contracts. Split it into smaller files.`,
};
export const OBLIGATIONS_SHEET: SheetSpec = {
  name: 'Obligations',
  headings: OBLIGATION_HEADINGS,
  required: required(OBLIGATION_COLUMNS),
  optional: true,
  ignored: [TO_FIX],
  maxRows: MAX_OBLIGATIONS,
  tooMany: `The file has more than ${MAX_OBLIGATIONS.toLocaleString('en-GB')} obligations. Split it into smaller files.`,
};
