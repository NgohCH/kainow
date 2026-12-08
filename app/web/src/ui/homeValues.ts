/**
 * The values `GET /dashboard/home` sends (11a.5 spec sections 5 and 10), and how a tile words them. The types mirror
 * app/src/home/home-figures.ts exactly: the web cannot import server code. The web never works out a figure; it only
 * words what the server gave.
 */
import { dayLabel, overdueDaysLabel, type MyTask } from '../dashboard.ts';
import type { HomeGroups, HomeItemKey } from '../homeItems.ts';
import { statusWord } from './home.ts';
import type { Meaning } from './meanings.ts';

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
/** `besidesTasks`: Needs you without the person's own tasks, shown when My tasks is on the page too (U18). */
export type ListValue = { kind: 'list'; total: number; rows: unknown[]; history?: number; besidesTasks?: { total: number; rows: unknown[] } };
export type Unavailable = { kind: 'unavailable'; reason: string };
/** Which of the personal dashboard's My tasks lists a compact My tasks row came from, so it can say "Due soon" (D139). */
export type TaskGroup = 'overdue' | 'dueSoon' | 'later' | 'awaitingReview';
export type HomeValue = TileValue | ChartValue | ListValue | Unavailable;
export type HomeReply = { computedAt: string; groups: HomeGroups; items: Partial<Record<HomeItemKey, HomeValue>> };

const TONE: Record<Exclude<Tone, 'none'>, { meaning: Meaning; word: string }> = {
  overdue: { meaning: 'overdue', word: 'Overdue' },
  dueSoon: { meaning: 'dueSoon', word: 'Due soon' },
  blocked: { meaning: 'blocked', word: 'Blocked' },
  // Completed tasks show as `ok` everywhere else (records.ts), worded as done.
  done: { meaning: 'ok', word: 'Done' },
  review: { meaning: 'review', word: 'Needs review' },
  attention: { meaning: 'attention', word: 'Needs attention' },
};

/** The meaning (colour and symbol) of a tone; none has none. */
export const toneMeaning = (t: Tone): Meaning | undefined => (t === 'none' ? undefined : TONE[t].meaning);
/** The word that goes with the tone's colour, so colour is never the only sign. */
export const toneWord = (t: Tone): string | undefined => (t === 'none' ? undefined : TONE[t].word);

/** What a tile shows: its figure ("84%", "0"), note, tone and link; or "Not available" with the reason and no link. */
export function tileShown(v: TileValue | Unavailable): { value: string; note: string; meaning?: Meaning; word?: string; href?: string } {
  if (v.kind === 'unavailable') return { value: 'Not available', note: v.reason };
  return { value: v.unit === 'percent' ? `${v.value}%` : String(v.value), note: v.note, meaning: toneMeaning(v.tone), word: toneWord(v.tone), href: v.link };
}

/**
 * How urgent a task in the compact My tasks list is, in the words of My tasks: "Overdue by 4 working days", "Deadline review",
 * "Due soon" or its due day. The server tags each row with the list it came from (due soon needs the project's
 * calendar). A row without the tag (an older reply) never guesses due soon: it says overdue, deadline review, blocked
 * or the due day.
 */
export function taskUrgency(t: MyTask & { group?: TaskGroup }, today: string): { meaning: Meaning; word: string } | { text: string } {
  const overdue = () => ({ meaning: 'overdue' as const, word: statusWord(overdueDaysLabel(t.overdueDays ?? 0)) });
  const review = { meaning: 'review' as const, word: 'Deadline review' };
  const due = { text: `Due ${dayLabel(t.dueOn)}` };
  switch (t.group) {
    case 'overdue': return t.overdueDays === undefined ? { meaning: 'overdue', word: 'Overdue' } : overdue();
    case 'awaitingReview': return review;
    case 'dueSoon': return { meaning: 'dueSoon', word: 'Due soon' };
    case 'later': return due;
  }
  if (t.overdueDays !== undefined) return overdue();
  if (t.dueOn < today) return review;
  if (t.status === 'blocked') return { meaning: 'blocked', word: 'Blocked' };
  return due;
}

/**
 * Needs you beside My tasks when only the person's own tasks need them (audit L2): it says those are what the "All n"
 * below counts, instead of "Nothing else needs you now." just above "All 2 items that need you".
 */
export const onlyOwnTasksText = (n: number): string =>
  `Only your own ${n === 1 ? 'task needs' : `${n} tasks need`} you now: ${n === 1 ? 'it is' : 'they are'} in My tasks.`;
