// Recurring tasks (D163): the rules, pure. Dates are YYYY-MM-DD strings; the calendar is the organisation's.
import { BadRequestException } from '@nestjs/common';
import { type Calendar, addWorkingDays, isWorkingDay, stepBackWorking, workingDaysBetween } from '../notifications/calendar';

export type Rule =
  | { every: 'week'; weekdays: number[] }
  | { every: 'month'; day: number | 'last_working_day' }
  | { every: 'working_days'; n: number };
export type End = { until: string } | { count: number };
export interface Recurrence {
  rule: Rule;
  end: End;
  leadDays: number;
}

/** The most copies one series may make (C132). */
export const MAX_COPIES = 104;
/** Copies are made this many working days before they are due, unless the proposer chooses otherwise (C131). */
export const DEFAULT_LEAD_DAYS = 5;

export const PICK_WEEKDAYS = 'Choose the days of the week it repeats on.';
export const PICK_MONTH_DAY = 'Choose a day of the month from 1 to 28, or the last working day.';
export const PICK_WORKING_DAYS = 'Choose how many working days apart, from 1 to 60.';
export const PICK_ONE_END = 'Choose one end: until a date, or a number of times.';
export const TOO_MANY_COPIES = 'A repeating task can make at most 104 copies.';
export const TOO_MANY_UNTIL = 'A repeating task can make at most 104 copies. Choose an earlier end date.';
export const PICK_LEAD_DAYS = "Create each copy 0 to 30 working days before it's due.";
export const PICK_RULE = 'Choose how often it repeats.';
export const END_BEFORE_FIRST = 'Choose an end date on or after the first due date.';

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;
const ms = (d: string): number => {
  const m = DATE.exec(d);
  if (!m) throw new Error(`Invalid date: ${d}`);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
};
const fromMs = (n: number): string => new Date(n).toISOString().slice(0, 10);
const shift = (d: string, n: number): string => fromMs(ms(d) + n * DAY_MS);
const weekdayOf = (d: string): number => ((new Date(ms(d)).getUTCDay() + 6) % 7) + 1;
const isDate = (v: unknown): v is string => {
  if (typeof v !== 'string') return false;
  const m = DATE.exec(v);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === v;
};
const isInt = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;

/** A proposal's recurrence as the person sent it, checked and normalised; refuses with the form's own words (400). */
export function readRecurrence(v: unknown): Recurrence {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, any>;
  const r = (o.rule && typeof o.rule === 'object' ? o.rule : {}) as Record<string, any>;
  let rule: Rule;
  if (r.every === 'week') {
    const days = Array.isArray(r.weekdays) ? r.weekdays : [];
    if (days.length === 0 || !days.every((d: unknown) => isInt(d, 1, 7))) throw new BadRequestException(PICK_WEEKDAYS);
    rule = { every: 'week', weekdays: [...new Set<number>(days)].sort((a, b) => a - b) };
  } else if (r.every === 'month') {
    if (r.day !== 'last_working_day' && !isInt(r.day, 1, 28)) throw new BadRequestException(PICK_MONTH_DAY);
    rule = { every: 'month', day: r.day };
  } else if (r.every === 'working_days') {
    if (!isInt(r.n, 1, 60)) throw new BadRequestException(PICK_WORKING_DAYS);
    rule = { every: 'working_days', n: r.n };
  } else {
    throw new BadRequestException(PICK_RULE);
  }
  const e = (o.end && typeof o.end === 'object' ? o.end : {}) as Record<string, any>;
  const hasUntil = e.until !== undefined && e.until !== null && e.until !== '';
  const hasCount = e.count !== undefined && e.count !== null && e.count !== '';
  if (hasUntil === hasCount) throw new BadRequestException(PICK_ONE_END);
  let end: End;
  if (hasUntil) {
    if (!isDate(e.until)) throw new BadRequestException(PICK_ONE_END);
    end = { until: e.until };
  } else {
    if (typeof e.count === 'number' && Number.isInteger(e.count) && e.count > MAX_COPIES) throw new BadRequestException(TOO_MANY_COPIES);
    if (!isInt(e.count, 1, MAX_COPIES)) throw new BadRequestException(PICK_ONE_END);
    end = { count: e.count };
  }
  const leadDays = o.leadDays === undefined || o.leadDays === null ? DEFAULT_LEAD_DAYS : o.leadDays;
  if (!isInt(leadDays, 0, 30)) throw new BadRequestException(PICK_LEAD_DAYS);
  return { rule, end, leadDays };
}

/** The 28th is the latest day every month has; "last working day" is the working day on or before the month's last day. */
function monthDate(cal: Calendar, year: number, month: number, day: number | 'last_working_day'): string {
  if (day === 'last_working_day') {
    const last = fromMs(Date.UTC(year, month + 1, 0));
    return isWorkingDay(cal, last) ? last : stepBackWorking(cal, last, 1);
  }
  return fromMs(Date.UTC(year, month, day));
}

/**
 * Every due date of a series, in order: `firstDue` first, then the rule's dates after it, each moved to the working day
 * before when it falls on a non-working day, with repeats dropped. Ends by `end`; refuses (400) an "until" that would
 * make more than `limit` copies.
 */
export function dueDates(rule: Rule, firstDue: string, end: End, cal: Calendar, limit = MAX_COPIES): string[] {
  const out: string[] = [firstDue];
  const room = 'count' in end ? Math.min(end.count, limit) : limit + 1;
  const stop = 'until' in end ? end.until : null;
  // The first date of a "count" series is always made; of an "until" series, only when it is on or before the end.
  if (stop !== null && firstDue > stop) return [];
  const add = (raw: string): boolean => {
    if (stop !== null && raw > stop) return false;
    const d = isWorkingDay(cal, raw) ? raw : stepBackWorking(cal, raw, 1);
    if (d > out[out.length - 1]) out.push(d);
    return true;
  };
  let guard = 0;
  if (rule.every === 'week') {
    let day = shift(firstDue, 1);
    while (out.length < room && guard++ < 366 * 40) {
      if (stop !== null && day > stop) break;
      if (rule.weekdays.includes(weekdayOf(day)) && !add(day)) break;
      day = shift(day, 1);
    }
  } else if (rule.every === 'month') {
    const start = new Date(ms(firstDue));
    let year = start.getUTCFullYear();
    let month = start.getUTCMonth();
    while (out.length < room && guard++ < 12 * 40) {
      const raw = monthDate(cal, year, month, rule.day);
      if (raw > firstDue) {
        // A month's date moved back before the end still counts; one past the end stops the series.
        if (stop !== null && raw > stop) break;
        add(raw);
      }
      month += 1;
      if (month > 11) {
        month = 0;
        year += 1;
      }
    }
  } else {
    let prev = firstDue;
    while (out.length < room && guard++ < 366 * 40) {
      const next = addWorkingDays(cal, prev, rule.n);
      prev = next;
      if (!add(next)) break;
    }
  }
  if ('until' in end && out.length > limit) throw new BadRequestException(TOO_MANY_UNTIL);
  return out.slice(0, 'count' in end ? Math.min(end.count, limit) : limit);
}

export interface SeriesDates {
  rule: Rule;
  firstDue: string;
  end: End;
  lastDue: string | null;
  leadDays: number;
}

/**
 * What is to be done with the series today: `make` the dates not yet past that are within `leadDays` working days, and
 * `missed` the dates already before today that no copy was made for. Both only after `lastDue`.
 */
export function copiesDue(series: SeriesDates, cal: Calendar, today: string): { make: string[]; missed: string[] } {
  const make: string[] = [];
  const missed: string[] = [];
  for (const due of dueDates(series.rule, series.firstDue, series.end, cal)) {
    if (series.lastDue !== null && due <= series.lastDue) continue;
    if (due < today) missed.push(due);
    else if (workingDaysBetween(cal, today, due) <= series.leadDays) make.push(due);
  }
  return { make, missed };
}

/** A repeating task stays simple (spec §8): no milestone, no subtasks, nothing it starts after. */
export const REPEATING_NOT_MILESTONE = "A repeating task can't be a milestone.";
export const REPEATING_NO_SUBTASKS = "A repeating task can't have subtasks.";
export const REPEATING_NO_START_LINKS = "A repeating task can't start after other tasks.";
export const REPEATING_FOR_ACTIONS = 'Only an action can repeat.';
