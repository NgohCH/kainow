/**
 * Lessons learned (D165, v0.1 completeness design §10): the plain rules, kept apart from the database so they can be
 * read and tested on their own.
 */
import type { ProjectStatus } from './matrix';

export type LessonKind = 'repeat' | 'avoid';
export const LESSON_KINDS: readonly LessonKind[] = ['repeat', 'avoid'];
export type LessonLinkKind = 'task' | 'risk' | 'decision';
export const LESSON_LINK_KINDS: readonly LessonLinkKind[] = ['task', 'risk', 'decision'];

export const LESSON_MAX_CHARS = 2000;
/** Lessons can be added and edited for this long after a project closes (design §10, builder's call 6). */
export const AFTER_CLOSING_DAYS = 30;
/** The New project box shows this many before "Show all (N)". */
export const PASSED_ON_SHOWN = 10;

export const LESSON_MESSAGES = {
  text: `Write the lesson (up to ${LESSON_MAX_CHARS.toLocaleString('en-US')} characters).`,
  kind: 'Choose whether the next project should repeat this or avoid it.',
  link: 'Choose a task, risk or decision of this project to link, or none.',
  draft: 'Lessons can be recorded once the project is Planned.',
  closedTooLong: `Lessons can be added or changed for ${AFTER_CLOSING_DAYS} days after the project closes.`,
  archived: 'This project is archived, so its lessons are read-only.',
  notAuthor: 'Only the person who wrote a lesson can change it.',
  notDeleter: 'Only the person who wrote a lesson, the Project Manager or a Deputy can delete it.',
  deleteReason: "Give a reason for deleting someone else's lesson.",
  passOn: 'Only the Project Manager, the Owner or a Sponsor can pass lessons on, or stop passing them on.',
  partner: "External partners can't pass lessons on.",
  noType: "This project has no type, so its lessons can't be passed on.",
  chooseLessons: 'Choose at least one lesson.',
  gone: 'That lesson has been deleted.',
} as const;

/**
 * Whether lessons may be added, edited or deleted now, and until when (null: no end yet). Planned, Active and Deferred
 * are open, which covers closure being prepared; Closed is open for 30 days from the latest move to Closed; Draft and
 * an archived project are not.
 */
export function lessonWindow(input: { status: ProjectStatus; closedAt: Date | null; archived: boolean; now: Date }):
  | { open: true; until: Date | null }
  | { open: false; reason: string } {
  if (input.archived) return { open: false, reason: LESSON_MESSAGES.archived };
  if (input.status === 'draft') return { open: false, reason: LESSON_MESSAGES.draft };
  if (input.status !== 'closed') return { open: true, until: null };
  if (!input.closedAt) return { open: false, reason: LESSON_MESSAGES.closedTooLong };
  const until = new Date(input.closedAt.getTime() + AFTER_CLOSING_DAYS * 24 * 60 * 60 * 1000);
  return input.now.getTime() < until.getTime() ? { open: true, until } : { open: false, reason: LESSON_MESSAGES.closedTooLong };
}

export const isLessonKind = (v: unknown): v is LessonKind => typeof v === 'string' && (LESSON_KINDS as readonly string[]).includes(v);
export const isLinkKind = (v: unknown): v is LessonLinkKind => typeof v === 'string' && (LESSON_LINK_KINDS as readonly string[]).includes(v);
