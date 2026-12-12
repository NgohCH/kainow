/**
 * "Approve all" for a group of waiting changes (a deadline review or a reschedule): each group is named with what it
 * holds, and approving it is confirmed first, so one click never approves an unseen or unnamed group (M9). Pure.
 */
import type { RequestView } from './changes.ts';
import { formatWhen } from './format.ts';

/** What the server's "Approve all" is told the screen shows: it approves only requests of that group. */
export type BatchKind = 'deadline' | 'reschedule' | 'bulk';

export interface BatchSummary {
  batchId: string;
  /** How many waiting requests of this group the screen shows. */
  count: number;
  submittedBy: string;
  submittedAt: string;
}

/** The groups among `requests` whose waiting requests `belongs` keeps and this person may approve, oldest first. */
export function summariseBatches(requests: readonly RequestView[], belongs: (r: RequestView) => boolean): BatchSummary[] {
  const groups = new Map<string, RequestView[]>();
  for (const r of requests) {
    if (r.status !== 'pending' || !r.batchId || !belongs(r)) continue;
    groups.set(r.batchId, [...(groups.get(r.batchId) ?? []), r]);
  }
  return [...groups]
    .filter(([, list]) => list.some((r) => r.mayApprove))
    .map(([batchId, list]) => {
      const first = list.reduce((m, r) => (r.submittedAt < m.submittedAt ? r : m), list[0]);
      return { batchId, count: list.length, submittedBy: first.submittedBy, submittedAt: first.submittedAt };
    })
    .sort((a, b) => (a.submittedAt < b.submittedAt ? -1 : a.submittedAt > b.submittedAt ? 1 : 0));
}

const counted = (n: number, noun: { one: string; many: string }) => `${n} ${n === 1 ? noun.one : noun.many}`;

/** "Approve all 3 new due dates", and, when there is more than one group, who sent it and when. */
export function approveAllLabel(b: BatchSummary, noun: { one: string; many: string }, several: boolean): string {
  return `Approve all ${counted(b.count, noun)}${several ? ` sent by ${b.submittedBy}, ${formatWhen(b.submittedAt)}` : ''}`;
}

/** Asked before approving a whole group. */
export function approveAllQuestion(b: BatchSummary, noun: { one: string; many: string }): string {
  return `Approve all ${counted(b.count, noun)} sent by ${b.submittedBy} on ${formatWhen(b.submittedAt)}? Each is approved on its own; any that is not approved is listed afterwards.`;
}
