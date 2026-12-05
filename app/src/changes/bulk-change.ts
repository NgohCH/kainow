/** Changing many tasks at once (D162): the pure part. What each chosen task would be sent as, or why it is left out. */
import { type Calendar, addWorkingDays, nextWorkingDay, onOrAfterWorking, stepBackWorking } from '../notifications/calendar';
import { MILESTONE_NO_START } from '../records/milestone';

export const MAX_BULK = 100;
export const MAX_SHIFT = 260;
export const TOO_MANY = 'Choose at most 100 tasks.';
export const NOTHING_TO_SEND = 'None of the chosen tasks can be changed this way.';
export const LEFT_OUT = {
  waiting: 'Has a change waiting already',
  startAfterDue: 'Planned start would be after the due date',
  milestone: MILESTONE_NO_START,
  finished: 'Finished',
  noStart: 'Has no planned start to move',
} as const;

export type BulkChange =
  | { kind: 'assignee'; assigneeId?: string; inviteEmail?: string }
  | { kind: 'due' | 'start'; set?: string; shift?: number }
  | { kind: 'cancel' };

export interface BulkTask {
  id: string;
  title: string;
  status: string;
  isMilestone: boolean;
  dueOn: string;
  plannedStart: string | null;
  hasChangeWaiting: boolean;
}

export type BulkPlan = { taskId: string; ok: true; terms: Record<string, unknown> } | { taskId: string; ok: false; reason: string };

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayText = (iso: string): string => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * `date` moved by `n` working days (n is not zero), counting the project's own working days. A date that is itself
 * not a working day counts from the nearest working day in the direction it moves from (Saturday + 1 is Monday).
 */
export function shiftWorking(cal: Calendar, date: string, n: number): string {
  if (n > 0) {
    const from = cal.dayCounting === 'working' && onOrAfterWorking(cal, date) !== date ? stepBackWorking(cal, nextWorkingDay(cal, date), 1) : date;
    return addWorkingDays(cal, from, n);
  }
  const from = cal.dayCounting === 'working' && onOrAfterWorking(cal, date) !== date ? nextWorkingDay(cal, date) : date;
  return stepBackWorking(cal, from, -n);
}

/** "Change 12 tasks: due date +5 working days", "Cancel 5 tasks". `assigneeName` stands for the chosen person. */
export function bulkLabel(change: BulkChange, n: number, assigneeName?: string): string {
  const tasks = plural(n, 'task', 'tasks');
  if (change.kind === 'cancel') return `Cancel ${tasks}`;
  if (change.kind === 'assignee') return `Change ${tasks}: assignee to ${assigneeName ?? change.inviteEmail ?? 'the chosen person'}`;
  const what = change.kind === 'due' ? 'due date' : 'planned start';
  if (change.set !== undefined) return `Change ${tasks}: ${what} set to ${dayText(change.set)}`;
  const s = change.shift ?? 0;
  return `Change ${tasks}: ${what} ${s > 0 ? '+' : '-'}${plural(Math.abs(s), 'working day', 'working days')}`;
}

/** What the plan does with each task, in the chosen order. Nothing is written. */
export function planBulk(tasks: BulkTask[], change: BulkChange, cal: Calendar): BulkPlan[] {
  return tasks.map((t): BulkPlan => {
    const out = (reason: string): BulkPlan => ({ taskId: t.id, ok: false, reason });
    if (t.status === 'completed' || t.status === 'cancelled') return out(LEFT_OUT.finished);
    if (t.hasChangeWaiting) return out(LEFT_OUT.waiting);
    if (change.kind === 'cancel') return { taskId: t.id, ok: true, terms: {} };
    if (change.kind === 'assignee') {
      return { taskId: t.id, ok: true, terms: change.assigneeId ? { assigneeId: change.assigneeId } : { inviteEmail: change.inviteEmail } };
    }
    if (change.kind === 'start' && t.isMilestone) return out(LEFT_OUT.milestone);
    const current = change.kind === 'due' ? t.dueOn : t.plannedStart;
    let next: string;
    if (change.set !== undefined) next = change.set;
    else {
      if (current === null) return out(LEFT_OUT.noStart);
      next = shiftWorking(cal, current, change.shift as number);
    }
    const start = change.kind === 'start' ? next : t.plannedStart;
    const due = change.kind === 'due' ? next : t.dueOn;
    if (start !== null && start > due) return out(LEFT_OUT.startAfterDue);
    return { taskId: t.id, ok: true, terms: change.kind === 'due' ? { dueOn: next } : { plannedStart: next } };
  });
}

/** The change as sent by a client, or a message saying what is wrong with it. */
export function readBulkChange(v: unknown): { change: BulkChange } | { error: string } {
  const x = v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
  const bad = (m: string) => ({ error: m });
  if (!x) return bad('Choose what to change.');
  if (x.kind === 'cancel') return { change: { kind: 'cancel' } };
  if (x.kind === 'assignee') {
    const id = typeof x.assigneeId === 'string' && x.assigneeId !== '' ? x.assigneeId : undefined;
    const email = typeof x.inviteEmail === 'string' && x.inviteEmail.trim() !== '' ? x.inviteEmail.trim().toLowerCase() : undefined;
    if (!id && !email) return bad('Choose the new assignee.');
    return { change: id ? { kind: 'assignee', assigneeId: id } : { kind: 'assignee', inviteEmail: email } };
  }
  if (x.kind === 'due' || x.kind === 'start') {
    const hasSet = x.set !== undefined && x.set !== null && x.set !== '';
    const hasShift = x.shift !== undefined && x.shift !== null && x.shift !== '';
    if (hasSet === hasShift) return bad('Give either a new date or a number of working days to move by.');
    if (hasSet) {
      if (typeof x.set !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(x.set) || Number.isNaN(Date.parse(`${x.set}T00:00:00Z`)) || new Date(`${x.set}T00:00:00Z`).toISOString().slice(0, 10) !== x.set) {
        return bad('Dates must be in the form YYYY-MM-DD.');
      }
      return { change: { kind: x.kind, set: x.set } };
    }
    if (typeof x.shift !== 'number' || !Number.isInteger(x.shift) || x.shift === 0 || Math.abs(x.shift) > MAX_SHIFT) {
      return bad(`Move by a whole number of working days, not zero, up to ${MAX_SHIFT} either way.`);
    }
    return { change: { kind: x.kind, shift: x.shift } };
  }
  return bad('Choose what to change.');
}
