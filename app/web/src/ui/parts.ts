/** Logic behind the shared small parts (Button, Notice, CountBadge), kept out of the .tsx files so node:test can reach it. */
import { MEANINGS, type Meaning } from './meanings.ts';

export type ButtonVariant = 'main' | 'plain' | 'quiet' | 'danger' | 'link';
export type ButtonSize = 'normal' | 'small';

/** The class list for a button. A `link` looks like a plain button (it is an <a> made by ButtonLink). */
export function buttonClass(variant: ButtonVariant = 'plain', size: ButtonSize = 'normal', extra?: string): string {
  const v = variant === 'link' ? 'plain' : variant;
  return ['btn', `btn-${v}`, size === 'small' ? 'btn-small' : '', extra ?? ''].filter(Boolean).join(' ');
}

export type NoticeTone = 'info' | 'success' | 'warning' | 'error' | 'review';

/** Only an error interrupts a screen reader; info, success and warning wait their turn. A review notice holds forms, so it is no live region at all. */
export function noticeRole(tone: NoticeTone): 'alert' | 'status' | undefined {
  return tone === 'error' ? 'alert' : tone === 'review' ? undefined : 'status';
}

export const NOTICE_SYMBOL: Record<NoticeTone, string> = { info: 'ℹ', success: '✓', warning: '⚠', error: '✕', review: '◆' };

/** The words a count badge speaks: "3 overdue", or just "1" with no meaning. */
export function countWords(count: number, meaning?: Meaning, word?: string): string {
  if (word) return `${count} ${word}`;
  return meaning ? `${count} ${MEANINGS[meaning].word.toLowerCase()}` : String(count);
}

/** The aria-describedby for a Field's control: hint, then error, then anything the control already had. */
export function fieldDescribedBy(baseId: string, parts: { hint?: boolean; error?: boolean; existing?: string }): string | undefined {
  const ids = [parts.hint ? `${baseId}-hint` : '', parts.error ? `${baseId}-error` : '', parts.existing ?? ''].filter(Boolean).join(' ');
  return ids || undefined;
}

/** The facts of a panel that have something to show: drops values that are null, undefined or ''. */
export function factsWithValues<T extends { value: unknown }>(facts: T[]): T[] {
  return facts.filter((f) => f.value !== null && f.value !== undefined && f.value !== '');
}
