/**
 * Contract rules (D167), pure: numbers, notice deadlines, renewal lengths and obligation repeats. Dates are YYYY-MM-DD
 * strings and days are calendar days (design §22.7): contract dates are legal dates and never move for weekends.
 */
import { BadRequestException } from '@nestjs/common';

/** The contract statuses whose obligations and dates are still followed up (Call 6). */
export const OPEN_FOR_REMINDERS = ['pending_conditions', 'active', 'expired', 'terminated'] as const;

/** Automatic renewals made in one go for one contract, at most (a register Off for years, or a very short term). */
const MAX_RENEWALS = 1000;

/** The most occurrences one repeating obligation may have. */
export const MAX_OCCURRENCES = 104;

export const PICK_RULE = 'Choose how often it repeats: every week, every month or every year.';
export const PICK_MONTH_DAY = 'Choose a day of the month from 1 to 28, or the last day.';
export const PICK_ONE_END = 'Choose one end: until a date, or a number of times from 1 to 104.';

export type Repeat = {
  rule: { every: 'week' } | { every: 'month'; day: number | 'last' } | { every: 'year' };
  end?: { until: string } | { count: number };
};

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

/** A real calendar date written YYYY-MM-DD. */
export const isDate = (v: unknown): v is string => {
  if (typeof v !== 'string') return false;
  const m = DATE.exec(v);
  if (!m) return false;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).toISOString().slice(0, 10) === v;
};

const ms = (d: string): number => {
  const m = DATE.exec(d);
  if (!m) throw new Error(`Invalid date: ${d}`);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
};
const fromMs = (n: number): string => new Date(n).toISOString().slice(0, 10);
const parts = (d: string): [number, number, number] => {
  const m = DATE.exec(d) as RegExpExecArray;
  return [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
};
const lastDay = (year: number, month: number): number => new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
/** The date in that month (months may run past 11), the day cut to the month's last. */
const onDay = (year: number, month: number, day: number): string => {
  const y = year + Math.floor(month / 12);
  const m = ((month % 12) + 12) % 12;
  return fromMs(Date.UTC(y, m, Math.min(day, lastDay(y, m))));
};

/** The date `n` calendar days later (earlier when negative). */
export const addDays = (d: string, n: number): string => fromMs(ms(d) + n * DAY_MS);
/** Calendar days from `a` to `b`. */
export const daysBetween = (a: string, b: string): number => Math.round((ms(b) - ms(a)) / DAY_MS);

/** `C-` and the number padded to 4 digits: 1 → C-0001, 12345 → C-12345. */
export const contractNo = (n: number): string => `C-${String(n).padStart(4, '0')}`;

/** The last day to give notice: the end date minus the notice period. Null without both. */
export function noticeDeadline(endOn: string | null, noticeDays: number | null): string | null {
  if (endOn === null || noticeDays === null || noticeDays === undefined) return null;
  return addDays(endOn, -noticeDays);
}

/** The Kainow-made Renewal decision is due on the notice deadline, or 30 days before the end without a notice period. */
export function renewalDecisionDue(endOn: string, noticeDays: number | null): string {
  return noticeDeadline(endOn, noticeDays) ?? addDays(endOn, -30);
}

/** Whether a signed contract has a Renewal decision made by Kainow: a fixed period renewed by decision or with a notice period. */
export const needsRenewalDecision = (k: { termKind: string; endOn: string | null; renewal: string | null; noticeDays: number | null }): boolean =>
  k.termKind === 'fixed' && k.endOn !== null && (k.renewal === 'decision' || k.noticeDays !== null);

/** The status of a contract when it is signed. */
export const signedStatus = (conditional: boolean): 'active' | 'pending_conditions' => (conditional ? 'pending_conditions' : 'active');

/** What becomes of a signed contract past its end date; null for one that isn't. */
export const pastEnd = (k: { termKind: string; endOn: string | null; renewal: string | null }, today: string): 'renews' | 'expires' | null => {
  if (k.termKind !== 'fixed' || k.endOn === null || k.endOn >= today) return null;
  return k.renewal === 'auto' ? 'renews' : 'expires';
};

/** A contract that has a Review (D186): signed and not ended, open-ended, with a Review date. */
export const needsReview = (k: { status: string; termKind: string; reviewOn: string | null }): boolean =>
  (k.status === 'active' || k.status === 'pending_conditions') && k.termKind === 'open' && k.reviewOn !== null;

/** Whether this open obligation is the contract's review: the one made by Kainow, or a person's own on the Review date. */
export const isContractReview = (
  k: { status: string; termKind: string; reviewOn: string | null },
  ob: { type: string; auto: boolean; dueOn: string },
): boolean => needsReview(k) && ob.type === 'review' && (ob.auto || ob.dueOn === k.reviewOn);

/**
 * The end of the next term when a contract renews automatically (Call 4): when the day after the end falls on the same
 * day of the month as the start, the new term is the same number of whole months; otherwise the same number of days.
 */
export function renewedEnd(startOn: string, endOn: string): string {
  const next = addDays(endOn, 1);
  const [sy, sm, sd] = parts(startOn);
  const [ny, nm, nd] = parts(next);
  if (sd === nd) {
    const months = (ny - sy) * 12 + (nm - sm);
    return addDays(onDay(ny, nm + months, nd), -1);
  }
  return addDays(endOn, daysBetween(startOn, endOn) + 1);
}

/**
 * The terms an automatic renewal adds after the one given, in order, until one ends today or later, or MAX_RENEWALS are
 * made. None when that term hasn't ended.
 */
export function renewalsUpTo(today: string, startOn: string, endOn: string): Array<{ startOn: string; endOn: string }> {
  const terms: Array<{ startOn: string; endOn: string }> = [];
  let last = { startOn, endOn };
  while (last.endOn < today && terms.length < MAX_RENEWALS) {
    last = { startOn: addDays(last.endOn, 1), endOn: renewedEnd(last.startOn, last.endOn) };
    terms.push(last);
  }
  return terms;
}

/**
 * Whether the term is certainly too short for `renewalsUpTo` to reach today, from its length alone. It decides no dates:
 * when false, the terms themselves say. A term of whole months can renew longer than it was, but not by more than from 28
 * days to 31.
 */
export function tooShortToRenew(today: string, startOn: string, endOn: string): boolean {
  const days = daysBetween(startOn, endOn) + 1;
  const longest = days < 28 ? days : (days * 31) / 28;
  return longest * MAX_RENEWALS < daysBetween(endOn, today);
}

/** An obligation's repeat as the person sent it, checked; null for none. Refuses with plain words (400). */
export function readRepeat(v: unknown): Repeat | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== 'object' || Array.isArray(v)) throw new BadRequestException(PICK_RULE);
  const o = v as Record<string, unknown>;
  const r = (o.rule && typeof o.rule === 'object' ? o.rule : {}) as Record<string, unknown>;
  let rule: Repeat['rule'];
  if (r.every === 'week') rule = { every: 'week' };
  else if (r.every === 'year') rule = { every: 'year' };
  else if (r.every === 'month') {
    const day = r.day;
    if (day !== 'last' && !(typeof day === 'number' && Number.isInteger(day) && day >= 1 && day <= 28)) throw new BadRequestException(PICK_MONTH_DAY);
    rule = { every: 'month', day: day as number | 'last' };
  } else throw new BadRequestException(PICK_RULE);
  if (o.end === undefined || o.end === null) return { rule };
  if (typeof o.end !== 'object' || Array.isArray(o.end)) throw new BadRequestException(PICK_ONE_END);
  const e = o.end as Record<string, unknown>;
  const hasUntil = e.until !== undefined && e.until !== null;
  const hasCount = e.count !== undefined && e.count !== null;
  if (hasUntil === hasCount) throw new BadRequestException(PICK_ONE_END);
  if (hasUntil) {
    if (!isDate(e.until)) throw new BadRequestException(PICK_ONE_END);
    return { rule, end: { until: e.until } };
  }
  const count = e.count;
  if (!(typeof count === 'number' && Number.isInteger(count) && count >= 1 && count <= MAX_OCCURRENCES)) throw new BadRequestException(PICK_ONE_END);
  return { rule, end: { count } };
}

/**
 * The due date of the occurrence after the one due on `due` (number `occurrenceNo` of its series, first due on
 * `firstDue`), or null when the repeat's end is reached. Yearly repeats keep the first due date's day (29 February
 * falls on 28 February in other years).
 */
export function nextOccurrence(r: Repeat, firstDue: string, due: string, occurrenceNo: number): string | null {
  if (r.end && 'count' in r.end && occurrenceNo >= r.end.count) return null;
  const [y, m] = parts(due);
  let next: string;
  if (r.rule.every === 'week') next = addDays(due, 7);
  else if (r.rule.every === 'month') next = onDay(y, m + 1, r.rule.day === 'last' ? 31 : r.rule.day);
  else {
    const [, fm, fd] = parts(firstDue);
    next = onDay(y + 1, fm, fd);
  }
  if (r.end && 'until' in r.end && next > r.end.until) return null;
  return next;
}
