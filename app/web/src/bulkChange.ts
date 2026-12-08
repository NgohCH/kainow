/** Changing many tasks at once (D162): the wording and the small rules the screens share. Pure. */
import { plural } from './format.ts';

export const MAX_BULK = 100;
export const MAX_SHIFT = 260;
export const LIMIT_TEXT = 'You can change at most 100 tasks at once';
export const SELECT_ALL_LABEL = 'Select all open tasks shown';

export type What = 'assignee' | 'due' | 'start' | 'cancel';
export const WHAT_CHOICES: Array<{ value: What; label: string }> = [
  { value: 'assignee', label: 'Assignee' },
  { value: 'due', label: 'Due date' },
  { value: 'start', label: 'Planned start' },
  { value: 'cancel', label: 'Cancel' },
];

export type Change =
  | { kind: 'assignee'; assigneeId?: string; inviteEmail?: string }
  | { kind: 'due' | 'start'; set?: string; shift?: number }
  | { kind: 'cancel' };

/** A finished (completed or cancelled) task has no tick box. */
export const isOpenTask = (t: { status: string }): boolean => t.status !== 'completed' && t.status !== 'cancelled';

/** The ids to tick for "Select all open tasks shown": the open ones, in order, up to the limit. */
export const selectAllOpen = (tasks: Array<{ id: string; status: string }>): string[] => tasks.filter(isOpenTask).slice(0, MAX_BULK).map((t) => t.id);

/** Ticks or unticks one task; ticking past the limit changes nothing. */
export function toggle(picked: string[], id: string): string[] {
  if (picked.includes(id)) return picked.filter((p) => p !== id);
  return picked.length >= MAX_BULK ? picked : [...picked, id];
}

/** Tasks no longer shown or no longer open drop out of the choice. */
export const stillPicked = (picked: string[], tasks: Array<{ id: string; status: string }>): string[] => {
  const open = new Set(tasks.filter(isOpenTask).map((t) => t.id));
  return picked.filter((id) => open.has(id));
};

export const changeSelectedLabel = (n: number): string => `Change selected (${n})`;
export const sendLabel = (n: number): string => `Send ${plural(n, 'change')} for approval`;

export interface Form {
  what: What;
  /** A person's id, or INVITE with `email`. */
  assignee: string;
  email: string;
  invite: string;
  mode: 'set' | 'shift';
  date: string;
  days: string;
}

/** The change the form describes, or what to fix. */
export function readForm(f: Form): { change: Change } | { error: string } {
  if (f.what === 'cancel') return { change: { kind: 'cancel' } };
  if (f.what === 'assignee') {
    if (f.assignee === f.invite) {
      const email = f.email.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: 'Write the new assignee’s work email address.' };
      return { change: { kind: 'assignee', inviteEmail: email } };
    }
    if (f.assignee === '') return { error: 'Choose the new assignee.' };
    return { change: { kind: 'assignee', assigneeId: f.assignee } };
  }
  if (f.mode === 'set') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.date)) return { error: 'Choose the new date.' };
    return { change: { kind: f.what, set: f.date } };
  }
  const n = Number(f.days.trim());
  if (f.days.trim() === '' || !Number.isInteger(n) || n === 0 || Math.abs(n) > MAX_SHIFT) {
    return { error: `Write a whole number of working days, not zero, up to ${MAX_SHIFT} either way. A minus sign moves the date earlier.` };
  }
  return { change: { kind: f.what, shift: n } };
}

export interface Line { taskId: string; title: string; ok: boolean; reason?: string }

/** "12 of 14 tasks can be changed. 2 are left out." */
export function checkSummary(lines: Line[]): string {
  const ok = lines.filter((l) => l.ok).length;
  const out = lines.length - ok;
  const head = `${ok} of ${plural(lines.length, 'task')} can be changed.`;
  return out === 0 ? head : `${head} ${out} ${out === 1 ? 'is' : 'are'} left out.`;
}

/** What the server says after sending. */
export function sentSummary(sent: number, leftOut: number): string {
  const head = `${plural(sent, 'change')} sent for approval, as one batch.`;
  return leftOut === 0 ? head : `${head} ${leftOut} ${leftOut === 1 ? 'task was' : 'tasks were'} left out.`;
}

/** "Change 12 tasks: due date +5 working days · The plan moved" */
export const batchHeading = (label: string, reason: string | null): string => (reason ? `${label} · ${reason}` : label);

interface Waiting { id: string; batchId: string | null; batchLabel?: string | null; batchKind?: 'import' | 'bulk' | null; reason: string | null; mayApprove: boolean }

export interface WaitingGroup<T> {
  batchId: string | null;
  heading: string | null;
  /** An import (D161): approved with Review import on the Proposals tab, never with Approve all. */
  isImport: boolean;
  mayApprove: boolean;
  requests: T[];
}

/** The waiting requests, with those of one labelled batch gathered into one group (in the order the first of each appears). */
export function groupWaiting<T extends Waiting>(requests: T[]): Array<WaitingGroup<T>> {
  const out: Array<WaitingGroup<T>> = [];
  const byBatch = new Map<string, number>();
  for (const r of requests) {
    if (r.batchId && r.batchLabel) {
      const at = byBatch.get(r.batchId);
      if (at !== undefined) {
        out[at].requests.push(r);
        out[at].mayApprove = out[at].mayApprove || r.mayApprove;
        continue;
      }
      byBatch.set(r.batchId, out.length);
      out.push({ batchId: r.batchId, heading: batchHeading(r.batchLabel, r.reason), isImport: r.batchKind === 'import', mayApprove: r.mayApprove, requests: [r] });
    } else out.push({ batchId: null, heading: null, isImport: false, mayApprove: r.mayApprove, requests: [r] });
  }
  return out;
}

/**
 * The Work tab's "Waiting for authorisation" box: pending changes, except those to a repeating task, which wait with their
 * series in the Repeating tasks box (audit M7: shown once, and approved where the series is read again).
 */
export function workTabWaiting<T extends { status: string; target: { kind: string } }>(requests: T[]): T[] {
  return requests.filter((r) => r.status === 'pending' && r.target.kind !== 'task_series');
}

/** A key that changes when the set of pending changes to repeating tasks changes: the Repeating tasks box then reads its series again. */
export function seriesWaitingKey(requests: Array<{ id: string; status: string; target: { kind: string } }>): string {
  return requests.filter((r) => r.status === 'pending' && r.target.kind === 'task_series').map((r) => r.id).sort().join(',');
}

export interface BatchResult { requestId: string; taskId: string; outcome: 'applied' | 'waiting' | 'refused'; reason?: string; title?: string }

/** "12 applied, 0 waiting for more approvals, 1 not approved. Task: reason" */
export function approveSummary(results: BatchResult[]): string {
  const count = (o: string) => results.filter((x) => x.outcome === o).length;
  const refused = results.filter((x) => x.outcome === 'refused');
  return `${count('applied')} applied, ${count('waiting')} waiting for more approvals, ${refused.length} not approved.` + refused.map((x) => ` ${x.title ?? 'A task'}: ${x.reason ?? 'Not approved.'}`).join('');
}
