/**
 * The Home dashboard's values (11a.5 spec sections 5 and 10), the pure part: the JSON shapes the web reads, the week
 * and state groupings, and the tile and chart builders. No database here.
 */
import type { HomeGroups, HomeItemKey } from '../dashboards/home-items';
import { percent } from '../dashboards/measures';
import type { ProjectStatus } from '../projects/matrix';
import type { TaskStatus } from '../records/tasks';

/** `attention`: significant risks, which are not late (they were shown as Overdue, U02). */
export type Tone = 'overdue' | 'dueSoon' | 'blocked' | 'done' | 'review' | 'attention' | 'none';
export type TileValue = { kind: 'tile'; value: number; unit?: 'percent'; note: string; link: string; tone: Tone };
export type ChartCell = { value: number | null; text?: string; link: string | null };
export type ChartValue = {
  kind: 'chart';
  shape: 'bars' | 'columns' | 'stack' | 'grouped';
  title: string;
  period: string;
  series: { key: string; label: string; tone: Tone }[];
  rows: { label: string; cells: ChartCell[] }[];
  more: number;
  unit: 'count' | 'percent';
  empty?: string;
};
/**
 * Rows are `NeedsYouItem`, `MyTask` with its `TaskGroup` (`list.myTasks`) or `PersonalProject` (header only): the first 5.
 */
/** `history`: on My projects, how many of the person's projects are Deferred or Closed (D138), when there are any. */
export type ListValue = {
  kind: 'list';
  total: number;
  rows: unknown[];
  history?: number;
  /**
   * Needs you only (U18): the same list without the person's own overdue, blocked and due-soon tasks, which Home shows
   * instead when My tasks is on the page too, so a task is not listed twice. Additive.
   */
  besidesTasks?: { total: number; rows: unknown[] };
};
/** Which of the personal dashboard's My tasks lists a compact My tasks row came from, so it can say "Due soon" (D139). */
/**
 * Needs you kinds in the web's "review" group (web/src/ui/attention.ts KIND_GROUP): what the Reviews page lists and the
 * side menu's Reviews badge counts, so the "Waiting for my review" tile gives the same number (U01). The same list is
 * asserted in src/home/home-figures.test.ts (server) and web/src/ui/attention.test.ts (web), so the two cannot drift.
 */
export const REVIEW_KINDS: ReadonlySet<string> = new Set(['approval', 'minutes', 'question', 'deadline_review', 'proposal', 'role_request']);

export type TaskGroup = 'overdue' | 'dueSoon' | 'later' | 'awaitingReview';
export type HomeValue = TileValue | ChartValue | ListValue | { kind: 'unavailable'; reason: string };
export type HomeReply = { computedAt: string; groups: HomeGroups; items: Partial<Record<HomeItemKey, HomeValue>> };

export type StateKey = 'not_started' | 'in_progress' | 'blocked' | 'completed';
export const STATE_KEYS: readonly StateKey[] = ['not_started', 'in_progress', 'blocked', 'completed'];
const STATE_LABEL: Record<StateKey, string> = { not_started: 'Not started', in_progress: 'In progress', blocked: 'Blocked', completed: 'Completed' };
const STATE_TONE: Record<StateKey, Tone> = { not_started: 'none', in_progress: 'none', blocked: 'blocked', completed: 'done' };

/** Compact lists show this many rows. */
export const LIST_ROWS = 5;
/** Bars on a per-project chart before "and n more". */
export const MAX_BARS = 8;
export const WEEKS = 6;

const DAY = 86_400_000;
export const addDays = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
/** The Monday of the week holding `day` (weeks start Monday). */
export const mondayOf = (day: string): string => addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayMonth = (day: string) => ({ d: Number(day.slice(8, 10)), m: MONTHS[Number(day.slice(5, 7)) - 1] });

/** "9–15 Nov", or "30 Nov – 6 Dec" across a month end. */
export function weekLabel(from: string, to: string): string {
  const a = dayMonth(from);
  const b = dayMonth(to);
  return a.m === b.m ? `${a.d}–${b.d} ${b.m}` : `${a.d} ${a.m} – ${b.d} ${b.m}`;
}

export type WeekBuckets = { overdue: number; weeks: { from: string; to: string; count: number }[] };

/** `weekBuckets` from due dates with how many are due on each. */
export function weekBucketsOf(today: string, dues: Iterable<readonly [string, number]>, weeks = WEEKS): WeekBuckets {
  const start = mondayOf(today);
  const out: WeekBuckets = { overdue: 0, weeks: Array.from({ length: weeks }, (_, i) => ({ from: addDays(start, 7 * i), to: addDays(start, 7 * i + 6), count: 0 })) };
  for (const [due, n] of dues) {
    if (due < today) {
      out.overdue += n;
      continue;
    }
    const i = Math.floor((Date.parse(`${due}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / (7 * DAY));
    if (i < weeks) out.weeks[i].count += n;
  }
  return out;
}

/**
 * Monday weeks starting with the week holding today, and the dues before today as overdue. The caller passes only open
 * tasks, and a task due before today only when it is overdue (not one waiting for a deadline review).
 */
export function weekBuckets(today: string, dues: string[], weeks = WEEKS): WeekBuckets {
  return weekBucketsOf(today, dues.map((d) => [d, 1] as const), weeks);
}

export function stateCounts(statuses: TaskStatus[]): Record<StateKey, number> {
  const out: Record<StateKey, number> = { not_started: 0, in_progress: 0, blocked: 0, completed: 0 };
  for (const s of statuses) if (s !== 'cancelled') out[s] += 1;
  return out;
}

/** A count tile, with its tone only when there is something to count. */
export function countTile(value: number, note: string, link: string, tone: Tone): TileValue {
  return { kind: 'tile', value, note, link, tone: value > 0 ? tone : 'none' };
}

export function myOverdueTile(overdue: { overdueDays?: number }[]): TileValue {
  const oldest = Math.max(0, ...overdue.map((t) => t.overdueDays ?? 0));
  return countTile(overdue.length, overdue.length === 0 ? 'Nothing late' : `Oldest ${plural(oldest, 'working day', 'working days')} late`, '#/my-tasks?show=overdue', 'overdue');
}

export function myDueSoonTile(dueSoon: { dueOn: string }[], today: string): TileValue {
  return countTile(dueSoon.length, `${dueSoon.filter((t) => t.dueOn === today).length} due today`, '#/my-tasks?show=due-soon', 'dueSoon');
}

/** D88 summed over projects: done of the tasks due so far. */
export function onTimeTile(done: number, due: number): TileValue {
  if (due === 0) return { kind: 'tile', value: 0, unit: 'percent', note: 'Nothing due yet', link: '#/projects?sort=onTime', tone: 'none' };
  return { kind: 'tile', value: percent(done, due), unit: 'percent', note: `${done} of ${due} tasks due so far are done`, link: '#/projects?sort=onTime', tone: 'none' };
}

/** A management tile: counted over the projects the person leads, and saying so. */
export function leadTile(which: 'risks' | 'questions', value: number, led: number): TileValue {
  // Lead roles are PM, Deputy, Owner and Sponsor: "lead" misdescribed a Sponsor (audit L9); the scope is said in full
  // so it reads apart from the whole-project tiles beside it (audit L7).
  return countTile(value, `in the ${plural(led, 'project', 'projects')} you manage, own or sponsor`, `#/projects?has=${which}`, which === 'risks' ? 'attention' : 'review');
}

/** Whole-project tiles over the projects with figures. */
export function projTile(which: 'overdue' | 'blocked', value: number, projects: number): TileValue {
  return countTile(value, projects === 1 ? 'in your 1 project' : `across all ${projects} of your projects`, `#/projects?has=${which}`, which);
}

const STATUS_ORDER: readonly { status: ProjectStatus; label: string }[] = [
  { status: 'active', label: 'Active' },
  { status: 'planned', label: 'Planned' },
  { status: 'draft', label: 'Draft' },
];

export function projCountTile(statuses: ProjectStatus[]): TileValue {
  const note = STATUS_ORDER.map((s) => ({ ...s, n: statuses.filter((x) => x === s.status).length }))
    .filter((s) => s.n > 0)
    .map((s) => `${s.n} ${s.label}`)
    .join(', ');
  return { kind: 'tile', value: statuses.length, note: note || 'None current', link: '#/projects', tone: 'none' };
}

/** One stacked bar of task states, each segment linked. */
export function stateChart(o: { title: string; period: string; rowLabel: string; counts: Record<StateKey, number>; link: (s: StateKey) => string; empty: string }): ChartValue {
  const total = STATE_KEYS.reduce((s, k) => s + o.counts[k], 0);
  return {
    kind: 'chart',
    shape: 'stack',
    title: o.title,
    period: o.period,
    series: STATE_KEYS.map((k) => ({ key: k, label: STATE_LABEL[k], tone: STATE_TONE[k] })),
    rows: [{ label: o.rowLabel, cells: STATE_KEYS.map((k) => ({ value: o.counts[k], link: o.link(k) })) }],
    more: 0,
    unit: 'count',
    ...(total === 0 ? { empty: o.empty } : {}),
  };
}

/** Overdue, then one column per week. The current week's link starts today, so it lists only what the column counts. */
export function dueWeeksChart(o: { title: string; period: string; today: string; buckets: WeekBuckets; overdueLink: string; weekLink: (from: string, to: string) => string; empty: string }): ChartValue {
  const total = o.buckets.overdue + o.buckets.weeks.reduce((s, w) => s + w.count, 0);
  return {
    kind: 'chart',
    shape: 'columns',
    title: o.title,
    period: o.period,
    series: [{ key: 'due', label: 'Tasks due', tone: 'none' }],
    rows: [
      { label: 'Overdue', cells: [{ value: o.buckets.overdue, link: o.overdueLink }] },
      ...o.buckets.weeks.map((w) => ({ label: weekLabel(w.from, w.to), cells: [{ value: w.count, link: o.weekLink(w.from < o.today ? o.today : w.from, w.to) }] })),
    ],
    more: 0,
    unit: 'count',
    ...(total === 0 ? { empty: o.empty } : {}),
  };
}

type Bar = { id: string; name: string; isParent: boolean };
/** A parent's bar is its sub-projects combined, labelled as the parent labels them. */
export const barLabel = (p: Bar) => (p.isParent ? `${p.name} (all items)` : p.name);
const byName = (a: Bar, b: Bar) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id);

function bars(o: { title: string; period: string; label: string; tone: Tone; rows: { label: string; cells: ChartCell[] }[]; more: number; empty: string }): ChartValue {
  return {
    kind: 'chart',
    shape: 'bars',
    title: o.title,
    period: o.period,
    series: [{ key: 'value', label: o.label, tone: o.tone }],
    rows: o.rows,
    more: o.more,
    unit: 'percent',
    ...(o.rows.length === 0 ? { empty: o.empty } : {}),
  };
}

/** Task completion per project: most overdue first, then by name; at most 8 bars. */
export function progressChart(units: (Bar & { overdue: number; completion: { done: number; total: number } | null })[]): ChartValue {
  const sorted = [...units].sort((a, b) => b.overdue - a.overdue || byName(a, b));
  return bars({
    title: 'Progress of my projects',
    period: 'Tasks completed to date',
    label: 'Completed',
    tone: 'done',
    rows: sorted.slice(0, MAX_BARS).map((u) => ({
      label: barLabel(u),
      cells: [u.completion ? { value: percent(u.completion.done, u.completion.total), link: `#/projects/${u.id}` } : { value: null, text: 'Progress not yet measurable', link: `#/projects/${u.id}` }],
    })),
    more: Math.max(0, sorted.length - MAX_BARS),
    empty: 'No project figures to show yet.',
  });
}

/** D88 per led project, by name; at most 8 bars. A bar opens the project, where its figures are. */
export function onTimeChart(units: (Bar & { onTime: { done: number; due: number } })[]): ChartValue {
  const sorted = [...units].sort(byName);
  return bars({
    title: 'On time by project',
    period: 'Tasks due so far',
    label: 'Done',
    tone: 'done',
    rows: sorted.slice(0, MAX_BARS).map((u) => ({
      label: barLabel(u),
      cells: [u.onTime.due > 0 ? { value: percent(u.onTime.done, u.onTime.due), link: `#/projects/${u.id}` } : { value: null, text: 'Nothing due yet', link: `#/projects/${u.id}` }],
    })),
    more: Math.max(0, sorted.length - MAX_BARS),
    empty: 'No projects you manage, own or sponsor to show yet.',
  });
}

/** The first rows of a list and how many there are. */
export const listOf = (rows: unknown[]): ListValue => ({ kind: 'list', total: rows.length, rows: rows.slice(0, LIST_ROWS) });
