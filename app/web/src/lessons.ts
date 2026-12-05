/** Lessons learned (D165): the types the server sends and the words the screens use. */
import type { NamedPerson } from './person.ts';
import { taskHref } from './taskPage.ts';

export type LessonKind = 'repeat' | 'avoid';
export type LessonLinkKind = 'task' | 'risk' | 'decision';

export interface Lesson {
  id: string;
  kind: LessonKind;
  text: string;
  link: { kind: LessonLinkKind; id: string; title: string } | null;
  addedBy: NamedPerson;
  addedAt: string;
  editedAt: string | null;
  passedOn: { by: string; at: string } | null;
  mine: boolean;
}

export type LessonEventKind = 'added' | 'edited' | 'deleted' | 'passed_on' | 'withdrawn' | 'closed_without_lessons';
export interface LessonEvent {
  kind: LessonEventKind;
  at: string;
  lessonId: string | null;
  reason: string | null;
  actor: NamedPerson;
}

export interface LessonsView {
  lessons: Lesson[];
  history: LessonEvent[];
  may: { add: boolean; passOn: boolean; deleteAny: boolean };
  open: boolean;
  openUntil: string | null;
  closedReason: string | null;
  typeName: string | null;
}

/** One lesson in the New project box: its kind, its words and where it came from. Nothing else of the source project. */
export interface PassedOnLesson {
  id: string;
  kind: LessonKind;
  text: string;
  projectName: string;
  /** "YYYY-MM" in UTC+8, or null while the source project is not Closed. */
  closedOn: string | null;
}

export const KIND_LABEL: Readonly<Record<LessonKind, string>> = { repeat: 'Repeat', avoid: 'Avoid' };
export const KIND_HINT: Readonly<Record<LessonKind, string>> = {
  repeat: 'Repeat: something that worked',
  avoid: 'Avoid: something to do differently',
};

export const CLOSING_PROMPT =
  'What should the next project repeat, and what should it avoid? You can skip this, but lessons help whoever runs the next project like this one.';

/** The confirmation before passing lessons on (design §10), word for word. */
export function passOnConfirmation(typeName: string): string {
  return `These lessons will be shown, with this project's name, to anyone who creates a project of the type '${typeName}'. Don't pass on anything confidential.`;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "from Harbour survey, closed March 2027"; "from Harbour survey" while that project is not Closed. */
export function fromLine(projectName: string, closedOn: string | null): string {
  if (!closedOn || !/^\d{4}-\d{2}$/.test(closedOn)) return `from ${projectName}`;
  const [year, month] = closedOn.split('-').map(Number);
  return `from ${projectName}, closed ${MONTHS[month - 1]} ${year}`;
}

export const boxHeading = (typeName: string) => `Lessons from earlier ${typeName} projects`;

/** What one line of the lessons history says, after the time and before the person. */
export function historyLine(e: Pick<LessonEvent, 'kind' | 'reason'>): string {
  const what: Record<LessonEventKind, string> = {
    added: 'Lesson added',
    edited: 'Lesson changed',
    deleted: 'Lesson deleted',
    passed_on: 'Lesson passed on to future projects',
    withdrawn: 'Lesson no longer passed on',
    closed_without_lessons: 'Closed without lessons',
  };
  return e.reason ? `${what[e.kind]}: ${e.reason}` : what[e.kind];
}

/** Where a lesson's link opens: the task's own page, or the Work tab for a risk or decision. */
export function linkHref(projectId: string, link: { kind: LessonLinkKind; id: string }): string {
  return link.kind === 'task' ? taskHref(projectId, link.id) : `#/projects/${projectId}/work`;
}
