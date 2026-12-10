/** Contract register (D167-D169): the types the server sends and the words the screens use. */

import { grouped } from './finance.ts';

export type ContractScope = 'category' | 'financial' | 'all';
export type ContractLevel = 'handle' | 'read';

export interface ContractSettings {
  enabled: boolean;
  obligationDays: number[];
  noticeDays: number[];
  expiringDays: number;
  overdueHandlerDays: number;
}
export interface ContractSettingsView {
  settings: ContractSettings;
  defaults: ContractSettings;
  openCounts: { contracts: number; obligations: number };
}
export interface ContractCategory {
  id: string;
  name: string;
  description: string | null;
  financial: boolean;
  status: 'active' | 'retired';
}
export interface ContractRight {
  id: string;
  scope: ContractScope;
  categoryId: string | null;
  level: ContractLevel;
}
export interface ContractMember {
  userId: string;
  name: string;
  email: string;
  accountDisabled: boolean;
}
export interface ContractGroup {
  id: string;
  name: string;
  members: ContractMember[];
  rights: ContractRight[];
}
export interface ContractAdminEvent {
  id: string;
  kind: string;
  at: string;
  reason: string;
  actor: string;
  subjectType: string;
  subjectId: string | null;
  previous: Record<string, unknown> | null;
  next: Record<string, unknown> | null;
}
export interface ContractAdminView {
  categories: ContractCategory[];
  groups: ContractGroup[];
  history: ContractAdminEvent[];
}

/** C-0001: the number padded to 4 digits. */
export const contractNo = (n: number): string => `C-${String(n).padStart(4, '0')}`;

export const DAYS_MESSAGE = 'Reminder days must be 1 to 3 different whole numbers from 1 to 365.';

/** "90, 30, 7" to [90, 30, 7]; the words to show when it is not 1 to 3 different whole numbers from 1 to 365. */
export function parseDaysList(text: string): number[] | string {
  const parts = text.split(/[,\s]+/).filter((p) => p !== '');
  if (parts.length < 1 || parts.length > 3) return DAYS_MESSAGE;
  const out: number[] = [];
  for (const p of parts) {
    if (!/^\d+$/.test(p)) return DAYS_MESSAGE;
    const n = Number(p);
    if (n < 1 || n > 365 || out.includes(n)) return DAYS_MESSAGE;
    out.push(n);
  }
  return out;
}

export const daysText = (days: number[]): string => days.join(', ');

export function scopeLabel(scope: ContractScope, categoryName: string | null): string {
  if (scope === 'all') return 'All categories';
  if (scope === 'financial') return 'All Financial categories';
  return categoryName ?? 'A category';
}

export const levelLabel = (level: ContractLevel): string => (level === 'handle' ? 'Handle' : 'Read');

const noun = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

export function offWarning(counts: { contracts: number; obligations: number }): string {
  return `Turning the register Off stops reminders for ${noun(counts.contracts, 'open contract')} and ${noun(counts.obligations, 'open obligation')}. Nothing is deleted.`;
}

export function reasonProblem(reason: string): string | null {
  const n = Array.from(reason.trim()).length;
  return n >= 1 && n <= 1000 ? null : 'Give a reason (up to 1,000 characters).';
}

/** One line for the history list. */
export function historyLine(e: Pick<ContractAdminEvent, 'kind' | 'previous' | 'next'>, names: { category?: (id: string) => string; group?: (id: string) => string; person?: (id: string) => string } = {}): string {
  const next = e.next ?? {};
  const prev = e.previous ?? {};
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  switch (e.kind) {
    case 'settings_changed':
      return `Settings changed: ${(['enabled', 'obligationDays', 'noticeDays', 'expiringDays', 'overdueHandlerDays'] as const)
        .filter((k) => JSON.stringify(prev[k]) !== JSON.stringify(next[k]))
        .map((k) => ({ enabled: 'Register', obligationDays: 'Obligation reminder days', noticeDays: 'Notice and expiry reminder days', expiringDays: 'Expiring window', overdueHandlerDays: 'Overdue days' })[k])
        .join(', ') || 'none'}`;
    case 'category_created':
      return `Category added: ${str(next.name)}`;
    case 'category_changed':
      return next.status !== prev.status ? `Category ${next.status === 'retired' ? 'retired' : 'restored'}: ${str(next.name)}` : `Category changed: ${str(next.name)}`;
    case 'group_created':
      return `Group added: ${str(next.name)}`;
    case 'group_changed':
      return `Group renamed: ${str(prev.name)} to ${str(next.name)}`;
    case 'member_added':
      return `Member added to ${names.group?.(str(next.groupId)) ?? 'a group'}: ${names.person?.(str(next.userId)) ?? 'a person'}`;
    case 'member_removed':
      return `Member removed from ${names.group?.(str(prev.groupId)) ?? 'a group'}: ${names.person?.(str(prev.userId)) ?? 'a person'}`;
    case 'right_added':
    case 'right_removed': {
      const r = e.kind === 'right_added' ? next : prev;
      const cat = r.categoryId ? names.category?.(str(r.categoryId)) ?? null : null;
      const what = `${levelLabel(r.level as ContractLevel)} on ${scopeLabel(r.scope as ContractScope, cat)}`;
      return `Right ${e.kind === 'right_added' ? 'added' : 'removed'} for ${names.group?.(str(r.groupId)) ?? 'a group'}: ${what}`;
    }
    default:
      return 'Change';
  }
}

// ---- The report and the contract page (Task 9) ----

export interface Named {
  id: string;
  name: string;
}
export interface NextAction {
  title: string;
  dueOn: string;
  overdueDays: number;
}
export interface ContractMoney {
  amount: string;
  currency: string;
}
/** A row of the report; `value` and `department` only on full rows. */
export interface ReportRow {
  id: string;
  number: string;
  title: string;
  category: Named;
  counterparty: string;
  owner: Named;
  pic: Named;
  department?: Named | null;
  nextAction: NextAction | null;
  endOn: string | null;
  noticeDeadline: string | null;
  status: string;
  expiring: boolean;
  startsLater: boolean;
  /** Sent by the server when it can; the status text then names the start date. */
  startOn?: string;
  access: 'full' | 'summary';
  value?: ContractMoney | null;
}
export interface ReportList {
  counts: { open: number; expiring: number; overdue: number; pending: number };
  rows: ReportRow[];
  categories: Named[];
  people: Named[];
  departments: Named[];
  expiringDays: number;
}
export interface ContractsMe {
  enabled: boolean;
  show: boolean;
  mayExport: boolean;
  handles: string[];
}
export interface PageObligation {
  id: string;
  type: string;
  title: string;
  dueOn: string;
  pic: Named;
  amount?: string | null;
  currency?: string | null;
  repeat: { rule: unknown; end?: unknown } | null;
  status: 'open' | 'done' | 'waived' | 'cancelled';
  auto: boolean;
  doneOn: string | null;
  note: string | null;
  evidenceRef: string | null;
  reason: string | null;
  mayMarkDone: boolean;
  /** The contract's open review (D186): Mark done and Waive offer the next review date. */
  contractReview: boolean;
}
export interface PageTerm {
  termNo: number;
  kind: string;
  startOn: string;
  endOn: string | null;
  value: ContractMoney | null;
  documentRef: string | null;
  actor: string | null;
  at: string;
  reason: string | null;
}
export interface PageEvent {
  id: string;
  kind: string;
  at: string;
  actor: string | null;
  reason: string | null;
  detail: Record<string, unknown> | null;
}
export interface PageLinkedProject {
  projectId: string;
  name: string;
  relation: string | null;
}
export interface PageLinkRequest {
  id: string;
  projectId: string;
  projectName: string;
  reference: string;
  relation: string | null;
  requestedBy: string;
  requestedAt: string;
}
export interface SummaryPage {
  access: 'summary';
  id: string;
  number: string;
  title: string;
  category: Named;
  counterparty: string;
  status: string;
  startOn: string;
  oneOff: boolean;
  endOn: string | null;
  owner: Named;
  pic: Named;
  obligations: PageObligation[];
}
export interface FullPage {
  access: 'full';
  id: string;
  number: string;
  reference: string | null;
  title: string;
  category: Named & { financial: boolean };
  counterparty: string;
  department: Named | null;
  owner: Named;
  pic: Named;
  termKind: 'fixed' | 'open' | 'one_off';
  startOn: string;
  endOn: string | null;
  reviewOn: string | null;
  signedOn: string | null;
  renewal: 'none' | 'auto' | 'decision' | null;
  noticeDays: number | null;
  noticeDeadline: string | null;
  conditional: boolean;
  value: ContractMoney | null;
  documentRef: string | null;
  notes: string | null;
  status: string;
  statusReason: string | null;
  closingNote: string | null;
  termNo: number;
  expiring: boolean;
  startsLater: boolean;
  level: ContractLevel;
  mayHandle: boolean;
  terms: PageTerm[];
  obligations: PageObligation[];
  projects: PageLinkedProject[];
  linkRequests: PageLinkRequest[];
  events: PageEvent[];
}
export type ContractPageData = SummaryPage | FullPage;

export type ReportView = 'all' | 'expiring' | 'overdue' | 'pending' | 'closed';
export const REPORT_VIEWS: readonly ReportView[] = ['all', 'expiring', 'overdue', 'pending', 'closed'];
export const REPORT_STATUSES = ['open', 'all', 'draft', 'pending_conditions', 'active', 'expired', 'terminated', 'closed', 'withdrawn'] as const;
export interface ContractFilters {
  view: ReportView;
  status: string;
  category: string;
  owner: string;
  pic: string;
  department: string;
  /** The contracts of one upload (D185). */
  upload: string;
  q: string;
}
export const NO_FILTERS: ContractFilters = { view: 'all', status: 'open', category: '', owner: '', pic: '', department: '', upload: '', q: '' };
const FILTER_KEYS = ['view', 'status', 'category', 'owner', 'pic', 'department', 'upload', 'q'] as const;
const ID_OK = /^[0-9a-f-]{36}$/i;

/** The filters in an address (`#/contracts?view=expiring`); anything not understood is left out. */
export function filtersFromHash(hash: string): ContractFilters {
  const at = hash.indexOf('?');
  const q = new URLSearchParams(at < 0 ? '' : hash.slice(at + 1));
  const view = q.get('view') ?? '';
  const status = q.get('status') ?? '';
  const id = (k: string) => (ID_OK.test(q.get(k) ?? '') ? (q.get(k) as string) : '');
  return {
    view: (REPORT_VIEWS as readonly string[]).includes(view) ? (view as ReportView) : 'all',
    status: (REPORT_STATUSES as readonly string[]).includes(status) ? status : 'open',
    category: id('category'),
    owner: id('owner'),
    pic: id('pic'),
    department: id('department'),
    upload: id('upload'),
    q: (q.get('q') ?? '').slice(0, 200),
  };
}

/** The query string for the server and the address: only what differs from the default is written. */
export function queryFromFilters(f: ContractFilters): string {
  const p = new URLSearchParams();
  for (const k of FILTER_KEYS) if (f[k] !== NO_FILTERS[k]) p.set(k, f[k]);
  return p.toString();
}
export function hashFromFilters(f: ContractFilters): string {
  const q = queryFromFilters(f);
  return q ? `#/contracts?${q}` : '#/contracts';
}

export const VIEW_BUTTONS = (expiringDays: number): { view: ReportView; text: string }[] => [
  { view: 'all', text: 'All' },
  { view: 'expiring', text: `Expiring in ${expiringDays} days` },
  { view: 'overdue', text: 'Obligations overdue' },
  { view: 'pending', text: 'Pending conditions' },
  { view: 'closed', text: 'Closed' },
];

export const STATUS_LABEL: Record<string, string> = {
  draft: 'Draft',
  pending_conditions: 'Pending conditions',
  active: 'Active',
  expired: 'Expired',
  terminated: 'Terminated',
  closed: 'Closed',
  withdrawn: 'Withdrawn',
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const parts = (iso: string) => ({ y: iso.slice(0, 4), m: MONTHS[Number(iso.slice(5, 7)) - 1] ?? '', d: iso.slice(8, 10) });
/** "02 Feb 27", as in the report. */
export const shortDay = (iso: string): string => {
  const { y, m, d } = parts(iso);
  return `${d} ${m} ${y.slice(2)}`;
};
/** "2 Feb 2027". */
export const longDay = (iso: string): string => {
  const { y, m, d } = parts(iso);
  return `${Number(d)} ${m} ${y}`;
};

export const startsText = (startOn: string): string => `Starts ${longDay(startOn)}`;

/** "Stamp duty (overdue 3 d)". */
export function nextActionText(row: { nextAction: NextAction | null }): string {
  const n = row.nextAction;
  if (!n) return 'None';
  return n.overdueDays > 0 ? `${n.title} (overdue ${n.overdueDays} d)` : n.title;
}

/** "31 Mar 27 / 02 Feb 27": the end date and the notice deadline. */
export function endsText(row: { endOn: string | null; noticeDeadline: string | null }): string {
  if (!row.endOn) return 'None';
  return row.noticeDeadline ? `${shortDay(row.endOn)} / ${shortDay(row.noticeDeadline)}` : shortDay(row.endOn);
}

/** The status as words: Expiring and "starts later" are said in text, never by colour. */
export function statusText(row: { status: string; expiring: boolean; startsLater: boolean; startOn?: string }, startOn?: string): string {
  if (row.expiring) return 'Expiring';
  const label = STATUS_LABEL[row.status] ?? row.status;
  const start = row.startOn ?? startOn;
  if (row.startsLater) return `${label}, ${start ? startsText(start).replace('Starts', 'starts') : 'not started yet'}`;
  return label;
}

export const hasValueColumn = (rows: readonly { value?: unknown }[]): boolean => rows.some((r) => 'value' in r);
export const valueText = (v: ContractMoney | null | undefined): string => (v ? `${v.currency} ${grouped(v.amount)}` : 'Not provided');
/** An obligation's amount, grouped like every other sum: "MYR 12,000.00", or "None". */
export const amountText = (amount: string | null | undefined, currency: string | null | undefined): string =>
  amount && currency ? `${currency} ${grouped(amount)}` : 'None';

export function termText(c: { termKind: string; startOn: string; endOn: string | null; reviewOn: string | null }): string {
  if (c.termKind === 'fixed') return `Fixed period, ${longDay(c.startOn)} to ${c.endOn ? longDay(c.endOn) : '?'}`;
  if (c.termKind === 'open') return `Open-ended from ${longDay(c.startOn)}${c.reviewOn ? `, review on ${longDay(c.reviewOn)}` : ''}`;
  return `One-off on ${longDay(c.startOn)}`;
}

/** What the contract's start is called: a one-off has just a date. */
export const startLabel = (oneOff: boolean): string => (oneOff ? 'Date' : 'Effective date');

/** Signed: it has a term, recorded from signing onwards. The signing date itself may not be known. */
export const isSigned = (c: { terms: readonly unknown[] }): boolean => c.terms.length > 0;
/** The signing date, or what is known without one. */
export function signedText(c: { signedOn: string | null; signed: boolean }): string {
  if (c.signedOn) return longDay(c.signedOn);
  return c.signed ? 'Signed, date not recorded' : 'Not signed yet';
}
/** "2", or "1 (Before Kainow)" for the time before the term a contract was in when it came in. */
export const termNoText = (t: { termNo: number; kind: string }): string => (t.kind === 'before' ? `${t.termNo} (Before Kainow)` : String(t.termNo));

export const RENEWAL_LABEL: Record<string, string> = { none: 'Does not renew', auto: 'Renews automatically', decision: 'Renewal by decision' };

export const OBLIGATION_TYPES: { value: string; text: string }[] = [
  { value: 'payment', text: 'Payment' },
  { value: 'stamp_duty', text: 'Stamp duty' },
  { value: 'deliverable', text: 'Deliverable' },
  { value: 'condition', text: 'Condition' },
  { value: 'review', text: 'Review' },
  { value: 'renewal_decision', text: 'Renewal decision' },
  { value: 'notice', text: 'Notice' },
  { value: 'other', text: 'Other' },
];
export const typeLabel = (t: string): string => OBLIGATION_TYPES.find((o) => o.value === t)?.text ?? t;
export const WITH_AMOUNT = new Set(['payment', 'stamp_duty']);
/** A review made by Kainow: its due date is the contract's Review date, changed on the contract, and it can't repeat. */
export const hasContractDate = (o: { type: string; auto: boolean } | undefined): boolean => o !== undefined && o.auto && o.type === 'review';
/** What cancelling the review made by Kainow also does; null for any other obligation. */
export const cancelHint = (o: { type: string; auto: boolean }): string | null =>
  hasContractDate(o) ? "This also clears the contract's Review date. No further review will be reminded." : null;
/** What leaving the next review date empty means. A person's own review that repeats goes on to its next repeat. */
export const nextReviewHint = (o: { repeat: unknown }): string =>
  o.repeat ? 'Leave empty to use the next repeat, if there is one.' : 'Leave empty if no further review is needed. No further review will be reminded.';
/** The next review date for the request body, only for the contract's review and only when given. */
export const nextReviewBody = (o: { contractReview: boolean }, nextReviewOn: string): { nextReviewOn?: string } =>
  o.contractReview && nextReviewOn ? { nextReviewOn } : {};
export const OBLIGATION_STATUS_LABEL: Record<string, string> = { open: 'Open', done: 'Done', waived: 'Waived', cancelled: 'Cancelled' };

/** What the contract form holds as typed. */
export interface ContractForm {
  reference: string;
  title: string;
  categoryId: string;
  counterparty: string;
  departmentId: string;
  ownerId: string;
  picId: string;
  termKind: 'fixed' | 'open' | 'one_off';
  startOn: string;
  endOn: string;
  reviewOn: string;
  renewal: string;
  noticeDays: string;
  conditional: boolean;
  valueAmount: string;
  valueCurrency: string;
  documentRef: string;
  notes: string;
}
const orNull = (s: string): string | null => (s.trim() === '' ? null : s.trim());

/** The request body for a contract. It never carries `signedOn`: signing is Mark signed. Fields that don't belong to the term are left empty. */
export function contractBody(f: ContractForm): Record<string, unknown> {
  const amount = f.valueAmount.replace(/,/g, '').trim();
  // A half-filled value is sent as typed, so it is never dropped quietly; the form checks it first (valueProblem).
  const fixed = f.termKind === 'fixed';
  const notice = f.noticeDays.trim();
  return {
    reference: orNull(f.reference),
    title: f.title.trim(),
    categoryId: f.categoryId,
    counterparty: f.counterparty.trim(),
    departmentId: f.departmentId || null,
    ownerId: f.ownerId,
    picId: f.picId,
    termKind: f.termKind,
    startOn: f.startOn,
    endOn: fixed ? f.endOn : null,
    reviewOn: f.termKind === 'open' ? orNull(f.reviewOn) : null,
    renewal: fixed ? f.renewal : null,
    noticeDays: fixed && notice !== '' ? Number(notice) : null,
    conditional: f.conditional,
    valueAmount: amount === '' ? null : amount,
    valueCurrency: f.valueCurrency === '' ? null : f.valueCurrency,
    documentRef: orNull(f.documentRef),
    notes: orNull(f.notes),
  };
}

const NEEDS_REASON = new Set(['ownerId', 'picId', 'startOn', 'endOn', 'reviewOn', 'signedOn', 'valueAmount', 'valueCurrency']);
/** Whether changing these fields needs a reason: owner, PIC, dates or value, once the contract has left Draft. */
export const reasonNeeded = (changed: readonly string[], status: string): boolean => status !== 'draft' && changed.some((k) => NEEDS_REASON.has(k));

/** The names of the fields that differ, for the reason rule. */
export function changedFields(before: Record<string, unknown>, after: Record<string, unknown>): string[] {
  return Object.keys(after).filter((k) => JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null));
}

const EVENT_TEXT: Record<string, string> = {
  created: 'Contract created',
  edited: 'Contract edited',
  signed: 'Marked signed',
  renewed: 'Renewed',
  auto_renewed: 'Renewed automatically',
  terminated: 'Terminated',
  closed: 'Closed',
  withdrawn: 'Withdrawn',
  expired: 'Expired',
  activated: 'Conditions met, now active',
  obligation_added: 'Obligation added',
  obligation_edited: 'Obligation edited',
  obligation_done: 'Obligation marked done',
  obligation_waived: 'Obligation waived',
  obligation_cancelled: 'Obligation cancelled',
  obligation_repeated: 'Next repeat created',
};
export const eventText = (kind: string, detail: Record<string, unknown> | null = null): string =>
  kind === 'created' && detail?.uploadId ? 'Created by upload' : EVENT_TEXT[kind] ?? kind.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

/** How far a form got before Cancel: never sent, refused, or sent without an answer (it may have gone through). */
export type Attempt = 'none' | 'refused' | 'lost';
export const cancelledText = (attempt: Attempt): string =>
  attempt === 'lost' ? 'Kainow did not answer, so the change may have been made. Check what this page shows before trying again.' : 'Nothing was changed.';

/** What the repeat boxes hold as typed. */
export interface RepeatForm {
  every: '' | 'week' | 'month' | 'year';
  day: string;
  end: 'never' | 'until' | 'count';
  until: string;
  count: string;
}
export const NO_REPEAT: RepeatForm = { every: '', day: '1', end: 'never', until: '', count: '' };

/** The repeat for the request body, or null for none (the same shape the server reads). */
export function repeatBody(f: RepeatForm): Record<string, unknown> | null {
  if (f.every === '') return null;
  const rule = f.every === 'month' ? { every: 'month', day: f.day === 'last' ? 'last' : Number(f.day) } : { every: f.every };
  if (f.end === 'until') return { rule, end: { until: f.until } };
  if (f.end === 'count') return { rule, end: { count: Number(f.count) } };
  return { rule };
}

/** A stored repeat back into the boxes. */
export function repeatForm(r: unknown): RepeatForm {
  const o = r && typeof r === 'object' ? (r as { rule?: { every?: string; day?: number | string }; end?: { until?: string; count?: number } }) : null;
  if (!o?.rule?.every) return { ...NO_REPEAT };
  return {
    every: o.rule.every as RepeatForm['every'],
    day: o.rule.every === 'month' ? String(o.rule.day ?? 1) : '1',
    end: o.end?.until ? 'until' : o.end?.count ? 'count' : 'never',
    until: o.end?.until ?? '',
    count: o.end?.count ? String(o.end.count) : '',
  };
}

/** "Every month on the 15th, until 31 Dec 2027". */
export function repeatText(r: unknown): string {
  const f = repeatForm(r);
  if (f.every === '') return 'Does not repeat';
  const ord = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'}`;
  const every = f.every === 'week' ? 'Every week' : f.every === 'year' ? 'Every year' : f.day === 'last' ? 'Every month on the last day' : `Every month on the ${ord(Number(f.day))}`;
  if (f.end === 'until') return `${every}, until ${longDay(f.until)}`;
  if (f.end === 'count') return `${every}, ${f.count} times`;
  return every;
}

export const VALUE_BOTH = 'Give both the value and its currency, or neither.';
export const AMOUNT_BOTH = 'Give both the amount and its currency, or neither.';
/** A half-filled amount and currency: the words to show, else null. */
export function pairProblem(amount: string, currency: string, message = VALUE_BOTH): string | null {
  return (amount.replace(/,/g, '').trim() === '') !== (currency === '') ? message : null;
}
export const NOTICE_PROBLEM = 'The notice period must be 1 to 3,650 days.';
/** The notice period as typed: empty is fine, otherwise a whole number from 1 to 3,650. */
export function noticeProblem(text: string): string | null {
  const t = text.trim();
  if (t === '') return null;
  return /^\d+$/.test(t) && Number(t) >= 1 && Number(t) <= 3650 ? null : NOTICE_PROBLEM;
}
/** Today in UTC+8, for the latest date a signing or completion may have. */
export const todayText = (now: number = Date.now()): string => new Date(now + 8 * 3_600_000).toISOString().slice(0, 10);

/** Lists of people merged by id; the first non-empty name wins. */
export function mergeNamed(...lists: Named[][]): Named[] {
  const m = new Map<string, Named>();
  for (const n of lists.flat()) {
    const had = m.get(n.id);
    if (!had || (had.name === '' && n.name !== '')) m.set(n.id, n);
  }
  return [...m.values()].sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || a.id.localeCompare(b.id));
}

// ---- A project's contract (D169): the Contract section, its setting and its links ----

export type ProjectRelation = 'delivers' | 'prerequisite';
export const RELATION_CHOICES: { value: ProjectRelation; text: string }[] = [
  { value: 'delivers', text: 'Delivers this contract' },
  { value: 'prerequisite', text: 'Prerequisite for this contract' },
];
export const relationLabel = (r: string | null | undefined): string => RELATION_CHOICES.find((c) => c.value === r)?.text ?? 'Not set';

export interface ProjectContractSummary {
  id: string;
  number: string;
  title: string;
  category: Named;
  counterparty: string;
  relation: ProjectRelation;
  status: string;
  startOn: string;
  oneOff: boolean;
  endOn: string | null;
  owner: Named;
  pic: Named;
  nextObligation: { title: string; dueOn: string } | null;
  canOpen: boolean;
}
export interface ProjectContractRequest {
  id: string;
  reference: string;
  relation: ProjectRelation;
  requestedAt: string;
  notFoundYet: boolean;
}
export interface ProjectContractView {
  required: boolean;
  mayEdit: boolean;
  /** A live own link, the project open, and this person is the Project Manager or handles the contract's category. */
  mayUnlink: boolean;
  /** No own live link, the project open, and this person handles at least one contract that could be linked. */
  mayLink: boolean;
  section: null | { inherited: boolean; relation: ProjectRelation; contract: ProjectContractSummary };
  request: ProjectContractRequest | null;
}

/** The key under which this person remembers whether the Contract section is open on a project. */
export const sectionKey = (projectId: string): string => `kainow.contractSection.${projectId}`;
/** Open unless the stored word says it was closed (nothing stored, or anything unreadable, is open). */
export const sectionOpen = (stored: string | null | undefined): boolean => stored !== 'closed';

interface KeyValueStore {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}
const browserStore = (): KeyValueStore | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};
export function readSectionOpen(projectId: string, store: KeyValueStore | null = browserStore()): boolean {
  try {
    return sectionOpen(store?.getItem(sectionKey(projectId)));
  } catch {
    return true;
  }
}
export function writeSectionOpen(projectId: string, open: boolean, store: KeyValueStore | null = browserStore()): void {
  try {
    store?.setItem(sectionKey(projectId), open ? 'open' : 'closed');
  } catch {
    // Storage may be full or blocked; the choice then lasts only until the page is left.
  }
}

/** What an open link request reads as (design §22.5): the same words whether or not the reference matched, until 30 days pass. */
export const requestText = (r: Pick<ProjectContractRequest, 'notFoundYet'>): string =>
  r.notFoundYet ? 'Not found yet: check the reference with your contract team' : 'Link requested';

export const REFERENCE_MESSAGE = 'Enter the contract number or reference (up to 100 characters).';
export function referenceProblem(text: string): string | null {
  const t = text.trim();
  return t === '' || t.length > 100 ? REFERENCE_MESSAGE : null;
}

/** The task proposal's first fields from the next obligation: its title and its due date. */
export interface ProposalPrefill {
  text: string;
  due: string;
}
export const proposalPrefill = (next: { title: string; dueOn: string } | null | undefined): ProposalPrefill | null =>
  next ? { text: next.title, due: next.dueOn } : null;

/** The Contract part of a new project's body; nothing while the register is Off. */
export function newProjectContractBody(enabled: boolean, required: boolean): { contract: { required: boolean } } | Record<string, never> {
  return enabled ? { contract: { required } } : {};
}

/** The parent's choice as the starting point for a sub-project (Not required when it could not be read). */
export const subProjectDefault = (parent: { required?: boolean } | null | undefined): boolean => parent?.required === true;

/** What follows creating a project that is Required: a handler's chosen contract is linked; a typed reference is requested. */
export type NewLink =
  | { kind: 'none' }
  | { kind: 'link'; contractId: string; relation: ProjectRelation }
  | { kind: 'request'; reference: string; relation: ProjectRelation };
export function newLinkFor(required: boolean, handler: boolean, contractId: string, reference: string, relation: ProjectRelation): NewLink {
  if (!required) return { kind: 'none' };
  if (handler && contractId) return { kind: 'link', contractId, relation };
  if (!handler && reference.trim() !== '') return { kind: 'request', reference: reference.trim(), relation };
  return { kind: 'none' };
}

/** Which project-side controls the section offers, from what the server says (never from guesses about roles). */
export function sectionControls(v: Pick<ProjectContractView, 'mayEdit' | 'mayUnlink' | 'mayLink' | 'section' | 'request'>): { unlink: boolean; link: boolean; requestLink: boolean; withdraw: boolean } {
  const noOwnLink = !v.section || v.section.inherited;
  return {
    unlink: v.mayUnlink && !!v.section && !v.section.inherited,
    link: v.mayLink && noOwnLink && !v.request,
    requestLink: v.mayEdit && noOwnLink && !v.request,
    withdraw: v.mayEdit && !!v.request,
  };
}
