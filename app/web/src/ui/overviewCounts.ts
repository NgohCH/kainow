/**
 * How the Overview words its counts (U03, U15): every count says what it counts, and work waiting on someone else is
 * plain text rather than the review colour, so it never reads as the viewer's job.
 */
import type { Meaning } from './meanings.ts';

export interface CountLook { label: string; meaning?: Meaning; word?: string }

/** Proposals waiting in the project: the viewer's to authorise only when they are an Owner or Sponsor (D7). */
export function waitingCount(waiting: number, canAuthorise: boolean): CountLook {
  if (!canAuthorise) return { label: 'Proposals waiting for the Owner or Sponsor' };
  return waiting > 0 ? { label: 'Waiting for your authorisation', meaning: 'review', word: 'Needs review' } : { label: 'Waiting for your authorisation' };
}

/** The project's labels, each with its scope in the words. */
export const OVERVIEW_LABELS = {
  overdue: 'Overdue in this project',
  dueTiles: 'Due in the next 14 days',
  needsYou: 'Needs you in this project',
  dueSoon: 'Due within 7 days',
} as const;
