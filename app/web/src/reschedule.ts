/**
 * Reschedule (11a.4, D145, spec §7): the waiting batches an Owner or Sponsor approves, what is already waiting (so a line
 * is not sent twice), and the confirmations in words. Pure; the server decides who may propose and approve.
 */
import type { RequestView } from './changes.ts';
import { plural } from './format.ts';

/** One line of `GET /projects/:id/reschedule`: a task's (or, on a parent, a shared item's) dates now and as forecast. */
export interface RescheduleLine {
  taskId?: string;
  sharedItemId?: string;
  title: string;
  from: { plannedStart: string | null; dueOn: string };
  to: { plannedStart: string | null; dueOn: string };
  reason: string;
}
export const lineId = (l: RescheduleLine): string => l.taskId ?? l.sharedItemId ?? '';

export interface BatchResult { outcome: 'applied' | 'waiting' | 'refused'; reason?: string; title?: string; requestId?: string; taskId?: string }

/** A waiting request that came from a reschedule: a reschedule_task, or on a parent an amend_shared_item with a cause. */
export const isReschedule = (r: RequestView): boolean =>
  r.status === 'pending' && r.batchId !== null && (r.kind === 'reschedule_task' || (r.kind === 'amend_shared_item' && r.terms.cause !== undefined));

/** The waiting reschedules, one group per batch, the oldest batch first; `mayApprove` when this person may approve one. */
export function rescheduleBatches(requests: readonly RequestView[]): Array<{ batchId: string; requests: RequestView[]; mayApprove: boolean }> {
  const out = new Map<string, RequestView[]>();
  for (const r of requests) if (isReschedule(r)) out.set(r.batchId as string, [...(out.get(r.batchId as string) ?? []), r]);
  const first = (list: RequestView[]) => list.reduce((m, r) => (r.submittedAt < m ? r.submittedAt : m), list[0].submittedAt);
  return [...out]
    .map(([batchId, list]) => ({ batchId, requests: list, mayApprove: list.some((r) => r.mayApprove), at: first(list) }))
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
    .map(({ at: _, ...b }) => b);
}

/** The tasks and shared items that already have a change waiting (of any kind): their preview line cannot be sent. */
export const waitingTargets = (requests: readonly RequestView[]): Set<string> =>
  new Set(requests.filter((r) => r.status === 'pending').map((r) => r.target.id));

/** "Sent for approval: 2 tasks" (on a parent, shared items). */
export const sentText = (n: number, parent: boolean): string => `Sent for approval: ${plural(n, parent ? 'shared item' : 'task')}`;

/** What "Approve all" did: how many were applied, wait for more approvals or were refused, each refusal named. */
export function approveAllText(results: readonly BatchResult[], parent: boolean): string {
  const count = (o: BatchResult['outcome']) => results.filter((x) => x.outcome === o).length;
  const refused = results.filter((x) => x.outcome === 'refused');
  const fallback = parent ? 'Shared item' : 'A task';
  return (
    `${count('applied')} applied, ${count('waiting')} waiting for more approvals, ${refused.length} not approved.` +
    refused.map((x) => ` ${x.title ?? fallback}: ${x.reason ?? 'Not approved.'}`).join('')
  );
}
