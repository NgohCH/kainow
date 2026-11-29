/**
 * The "Starts after" picker (11a.4, D145, spec §4): which of the project's tasks may be chosen, the limit of 20 (C120),
 * and how a link is named. Pure; the form draws it as a filter box and a list of checkboxes. The server is the authority:
 * it refuses another project's task, a loop (naming it) and more than 20.
 */
import { dayLabel, type StartLinkState } from '../dashboard.ts';

/** Most tasks one task may start after (C120; the server's MAX_START_LINKS). */
export const MAX_START_LINKS = 20;
export const AT_MOST = `At most ${MAX_START_LINKS} tasks`;
/** How a task the reader may not see is named (the server's words). */
export const UNSEEN_TASK = 'a task you cannot see';
/** The server's refusal of a start after the due date, shown before sending too. */
export const START_AFTER_DUE = 'The planned start must be on or before the due date.';

export interface PickerTask { id: string; title: string; status: string; deleted?: boolean }
export interface PickerChoice { id: string; label: string }

const STATE_WORD: Record<string, string> = { cancelled: 'cancelled', completed: 'completed', deleted: 'deleted' };

/**
 * The tasks that may be chosen: every task of the project but the task itself and Deleted ones, a finished one marked
 * "(cancelled)" or "(completed)", matching the filter anywhere in its title, in any case.
 */
export function pickerChoices(tasks: readonly PickerTask[], selfId: string | null, filter: string): PickerChoice[] {
  const f = filter.trim().toLowerCase();
  return tasks
    .filter((t) => t.id !== selfId && !t.deleted && t.status !== 'deleted' && (f === '' || t.title.toLowerCase().includes(f)))
    .map((t) => ({ id: t.id, label: STATE_WORD[t.status] ? `${t.title} (${STATE_WORD[t.status]})` : t.title }));
}

/**
 * The proposed links a form starts with: only those it lists as choices, so what is sent is what the person sees ticked
 * (a task held for review, Deleted or of another project is never chosen without their knowing).
 */
export function shownChoices(proposed: readonly string[], tasks: readonly PickerTask[], selfId: string | null): string[] {
  const listed = new Set(pickerChoices(tasks, selfId, '').map((c) => c.id));
  return proposed.filter((id) => listed.has(id));
}

/** Ticking or unticking one task; a 21st is refused with "At most 20 tasks" and nothing changes. */
export function toggleChoice(chosen: readonly string[], id: string, on: boolean): { chosen: string[]; refused: string | null } {
  if (!on) return { chosen: chosen.filter((x) => x !== id), refused: null };
  if (chosen.includes(id)) return { chosen: [...chosen], refused: null };
  if (chosen.length >= MAX_START_LINKS) return { chosen: [...chosen], refused: AT_MOST };
  return { chosen: [...chosen, id], refused: null };
}

/** "None chosen", "3 chosen", "20 chosen. At most 20 tasks". */
export function chosenText(n: number): string {
  if (n === 0) return 'None chosen';
  return n >= MAX_START_LINKS ? `${n} chosen. ${AT_MOST}` : `${n} chosen`;
}

/** Raw ids (a proposal's or a pending change's) named from the task list; an id not found is "a task you cannot see". */
export function nameStartIds(ids: unknown, tasks: ReadonlyArray<{ id: string; title: string }>): string[] {
  if (!Array.isArray(ids)) return [];
  const titles = new Map(tasks.map((t) => [t.id, t.title]));
  return ids.map((id) => (typeof id === 'string' ? (titles.get(id) ?? UNSEEN_TASK) : UNSEEN_TASK));
}

/** A link as the task page shows it: its title, with "(cancelled)", "(completed)" or "(deleted)". */
export function startLinkWords(link: { id: string | null; title: string; state: StartLinkState }): string {
  return STATE_WORD[link.state] ? `${link.title} (${STATE_WORD[link.state]})` : link.title;
}

/** The server's refusal when the start is after the due date; null when both are not given or the order is right. */
export function startAfterDue(plannedStart: string, dueOn: string): string | null {
  return plannedStart !== '' && dueOn !== '' && plannedStart > dueOn ? START_AFTER_DUE : null;
}

/**
 * The planned start on the "own dates" form (set_own_dates). A start the person changed to after the due date is refused
 * by the server (START_AFTER_DUE); a start left as it is, with a new due date before it, is cleared by the server (plan
 * call 4), so the form says so plainly instead of refusing.
 */
export function ownDatesStart(d: { startNow: string; start: string; dueOn: string }): { refusal: string | null; note: string | null } {
  if (d.start !== d.startNow) return { refusal: startAfterDue(d.start, d.dueOn), note: null };
  if (d.start !== '' && d.dueOn !== '' && d.start > d.dueOn) {
    return { refusal: null, note: `This clears the planned start (${dayLabel(d.start)}), because it would be after the new due date.` };
  }
  return { refusal: null, note: null };
}
