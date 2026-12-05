// Repeating tasks (D163): a rule and its end in plain words, as the task page and the series panel show them.

export type SeriesRule =
  | { every: 'week'; weekdays: number[] }
  | { every: 'month'; day: number | 'last_working_day' }
  | { every: 'working_days'; n: number };
export type SeriesEnd = { until: string } | { count: number };

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "30 Jun 2027" for a calendar date (YYYY-MM-DD). */
export function dayWords(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : date;
}

const list = (names: string[]): string => (names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

/** 'every Monday, until 30 Jun 2027', 'every Monday and Thursday, 10 times', 'monthly on day 1, until …', 'every 3 working days, …'. */
export function describeRule(rule: SeriesRule, end: SeriesEnd): string {
  let how: string;
  if (rule.every === 'week') how = `every ${list([...rule.weekdays].sort((a, b) => a - b).map((d) => WEEKDAYS[d - 1] ?? String(d)))}`;
  else if (rule.every === 'month') how = rule.day === 'last_working_day' ? 'monthly on the last working day' : `monthly on day ${rule.day}`;
  else how = rule.n === 1 ? 'every working day' : `every ${rule.n} working days`;
  const until = 'until' in end ? `until ${dayWords(end.until)}` : `${end.count} ${end.count === 1 ? 'time' : 'times'}`;
  return `${how}, ${until}`;
}

/** A series' rule, end and lead time, as the server stores and takes them. */
export interface Recurrence {
  rule: SeriesRule;
  end: SeriesEnd;
  leadDays: number;
}

/** The Repeats fields as typed: text boxes stay text until read. */
export interface RecurrenceForm {
  every: 'week' | 'month' | 'working_days';
  weekdays: number[];
  /** '1' to '28', or 'last' for the last working day. */
  monthDay: string;
  n: string;
  endKind: 'until' | 'count';
  until: string;
  count: string;
  leadDays: string;
}

/** The form's own words, the same as the server's refusals. */
export const PICK_WEEKDAYS = 'Choose the days of the week it repeats on.';
export const PICK_WORKING_DAYS = 'Choose how many working days apart, from 1 to 60.';
export const PICK_ONE_END = 'Choose one end: until a date, or a number of times.';
export const TOO_MANY_COPIES = 'A repeating task can make at most 104 copies.';
export const TOO_MANY_UNTIL = 'A repeating task can make at most 104 copies. Choose an earlier end date.';
export const PICK_LEAD_DAYS = "Create each copy 0 to 30 working days before it's due.";
export const MAX_COPIES = 104;
export const DEFAULT_LEAD_DAYS = 5;
/** Shown beside the parts a repeating task cannot have (spec §8). */
export const REPEATING_LIMITS = "A repeating task can't be a milestone, have subtasks, have a planned start or start after other tasks.";

/** Two rules mean the same, part by part (a stored rule may list its keys in another order); weekdays as a set. */
export function sameRule(a: SeriesRule, b: SeriesRule): boolean {
  if (a.every === 'week' && b.every === 'week') {
    const x = [...new Set(a.weekdays)].sort((p, q) => p - q);
    const y = [...new Set(b.weekdays)].sort((p, q) => p - q);
    return x.length === y.length && x.every((d, i) => d === y[i]);
  }
  if (a.every === 'month' && b.every === 'month') return a.day === b.day;
  if (a.every === 'working_days' && b.every === 'working_days') return a.n === b.n;
  return false;
}

/** Two ends mean the same. */
export const sameEnd = (a: SeriesEnd, b: SeriesEnd): boolean =>
  'until' in a && 'until' in b ? a.until === b.until : 'count' in a && 'count' in b ? a.count === b.count : false;

/** Two recurrences mean the same: rule, end and lead time. */
export const sameRecurrence = (a: Recurrence, b: Recurrence): boolean => sameRule(a.rule, b.rule) && sameEnd(a.end, b.end) && a.leadDays === b.leadDays;

export const WEEKDAY_CHOICES: ReadonlyArray<{ day: number; name: string }> = WEEKDAYS.slice(0, 5).map((name, i) => ({ day: i + 1, name }));

/** A new Repeats form: weekly on Monday, 10 times, copies made 5 working days ahead. */
export const emptyRecurrence = (): RecurrenceForm => ({
  every: 'week', weekdays: [1], monthDay: '1', n: '1', endKind: 'count', until: '', count: '10', leadDays: String(DEFAULT_LEAD_DAYS),
});

/** The form filled with a series' terms, to change them. */
export function recurrenceForm(r: Recurrence): RecurrenceForm {
  const base = emptyRecurrence();
  return {
    ...base,
    every: r.rule.every,
    weekdays: r.rule.every === 'week' ? [...r.rule.weekdays] : base.weekdays,
    monthDay: r.rule.every === 'month' ? (r.rule.day === 'last_working_day' ? 'last' : String(r.rule.day)) : base.monthDay,
    n: r.rule.every === 'working_days' ? String(r.rule.n) : base.n,
    endKind: 'until' in r.end ? 'until' : 'count',
    until: 'until' in r.end ? r.end.until : '',
    count: 'count' in r.end ? String(r.end.count) : base.count,
    leadDays: String(r.leadDays),
  };
}

const whole = (s: string, lo: number, hi: number): number | null => {
  if (!/^\d+$/.test(s.trim())) return null;
  const n = Number(s.trim());
  return n >= lo && n <= hi ? n : null;
};
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The form read as the server takes it, or the first problem in the form's own words. */
export function readRecurrenceForm(f: RecurrenceForm): { recurrence: Recurrence | null; error: string | null } {
  let rule: SeriesRule;
  if (f.every === 'week') {
    if (f.weekdays.length === 0) return { recurrence: null, error: PICK_WEEKDAYS };
    rule = { every: 'week', weekdays: [...new Set(f.weekdays)].sort((a, b) => a - b) };
  } else if (f.every === 'month') {
    rule = { every: 'month', day: f.monthDay === 'last' ? 'last_working_day' : Number(f.monthDay) };
  } else {
    const n = whole(f.n, 1, 60);
    if (n === null) return { recurrence: null, error: PICK_WORKING_DAYS };
    rule = { every: 'working_days', n };
  }
  let end: SeriesEnd;
  if (f.endKind === 'until') {
    if (!DATE.test(f.until)) return { recurrence: null, error: PICK_ONE_END };
    end = { until: f.until };
  } else {
    const n = whole(f.count, 1, 100_000);
    if (n === null) return { recurrence: null, error: PICK_ONE_END };
    if (n > MAX_COPIES) return { recurrence: null, error: TOO_MANY_COPIES };
    end = { count: n };
  }
  const leadDays = whole(f.leadDays, 0, 30);
  if (leadDays === null) return { recurrence: null, error: PICK_LEAD_DAYS };
  return { recurrence: { rule, end, leadDays }, error: null };
}

const DAY_MS = 86_400_000;
const ms = (d: string) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));
const iso = (n: number) => new Date(n).toISOString().slice(0, 10);
const weekday = (d: string) => ((new Date(ms(d)).getUTCDay() + 6) % 7) + 1;
const working = (d: string) => weekday(d) <= 5;
const back = (d: string) => {
  let x = d;
  while (!working(x)) x = iso(ms(x) - DAY_MS);
  return x;
};

/**
 * About how many copies an "until" end gives from `start` (the first due date), counting Saturdays and Sundays as
 * non-working and no holidays: the server counts with the organisation's calendar. Stops counting past 105.
 */
export function copiesUntil(rule: SeriesRule, start: string, until: string): number {
  if (!DATE.test(start) || !DATE.test(until)) return 0;
  const seen = new Set<string>();
  const add = (raw: string) => {
    const d = back(raw);
    if (d <= until && d >= back(start)) seen.add(d);
  };
  add(start);
  let guard = 0;
  if (rule.every === 'week') {
    for (let d = iso(ms(start) + DAY_MS); back(d) <= until && seen.size <= MAX_COPIES && guard++ < 4000; d = iso(ms(d) + DAY_MS)) {
      if (rule.weekdays.includes(weekday(d))) add(d);
    }
  } else if (rule.every === 'month') {
    let y = Number(start.slice(0, 4));
    let m = Number(start.slice(5, 7)) - 1;
    while (seen.size <= MAX_COPIES && guard++ < 400) {
      const raw = rule.day === 'last_working_day' ? back(iso(Date.UTC(y, m + 1, 0))) : iso(Date.UTC(y, m, rule.day));
      if (back(raw) > until) break;
      if (raw > start) add(raw);
      m += 1;
      if (m > 11) {
        m = 0;
        y += 1;
      }
    }
  } else {
    let d = back(start);
    while (seen.size <= MAX_COPIES && guard++ < 4000) {
      for (let k = 0; k < rule.n; ) {
        d = iso(ms(d) + DAY_MS);
        if (working(d)) k += 1;
      }
      if (d > until) break;
      add(d);
    }
  }
  return seen.size;
}

/** The warning shown under an "until" end that would make more than 104 copies from `start`, else null. */
export function untilWarning(f: RecurrenceForm, start: string): string | null {
  if (f.endKind !== 'until') return null;
  const { recurrence } = readRecurrenceForm(f);
  if (!recurrence || !('until' in recurrence.end)) return null;
  return copiesUntil(recurrence.rule, start, recurrence.end.until) > MAX_COPIES ? TOO_MANY_UNTIL : null;
}
