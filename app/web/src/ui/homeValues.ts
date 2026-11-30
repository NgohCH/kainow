/**
 * The values `GET /dashboard/home` sends (11a.5 spec sections 5 and 10), and how a tile words them. The types mirror
 * app/src/home/home-figures.ts exactly: the web cannot import server code. The web never works out a figure; it only
 * words what the server gave.
 */
import { dayLabel, overdueDaysLabel, type MyTask } from '../dashboard.ts';
import type { HomeGroups, HomeItemKey } from '../homeItems.ts';
import { statusWord } from './home.ts';
import type { Meaning } from './meanings.ts';

export type Tone = 'overdue' | 'dueSoon' | 'blocked' | 'done' | 'review' | 'none';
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
/** Rows are `NeedsYouItem`, `MyTask` or `PersonalProject` (header only): the first 5. */
export type ListValue = { kind: 'list'; total: number; rows: unknown[] };
export type Unavailable = { kind: 'unavailable'; reason: string };
export type HomeValue = TileValue | ChartValue | ListValue | Unavailable;
export type HomeReply = { computedAt: string; groups: HomeGroups; items: Partial<Record<HomeItemKey, HomeValue>> };

const TONE: Record<Exclude<Tone, 'none'>, { meaning: Meaning; word: string }> = {
  overdue: { meaning: 'overdue', word: 'Overdue' },
  dueSoon: { meaning: 'dueSoon', word: 'Due soon' },
  blocked: { meaning: 'blocked', word: 'Blocked' },
  // Completed tasks show as `ok` everywhere else (records.ts), worded as done.
  done: { meaning: 'ok', word: 'Done' },
  review: { meaning: 'review', word: 'Needs review' },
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
 * How urgent a task in the compact My tasks list is. The list rows carry no "due soon" flag (that needs the project's
 * calendar), so a task that is neither overdue, waiting for a deadline review nor blocked shows its due day instead.
 */
export function taskUrgency(t: MyTask, today: string): { meaning: Meaning; word: string } | { text: string } {
  if (t.overdueDays !== undefined) return { meaning: 'overdue', word: statusWord(overdueDaysLabel(t.overdueDays)) };
  if (t.dueOn < today) return { meaning: 'review', word: 'Deadline review' };
  if (t.status === 'blocked') return { meaning: 'blocked', word: 'Blocked' };
  return { text: `Due ${dayLabel(t.dueOn)}` };
}
