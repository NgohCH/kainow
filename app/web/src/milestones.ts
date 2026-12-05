// Milestones in the web app (D159): the words, the Missed rule and the Work tab's filter. Pure, so each is tested.
import { dayLabel } from './dashboard.ts';
import type { EffortSummary } from './estimate.ts';

/** Always shown with the diamond, so the meaning never rests on the symbol alone. */
export const MILESTONE_PREFIX = '◆ Milestone';

/** What `GET /projects/:id/task-summary` says about milestones (the effort part comes with estimates). */
export interface MilestoneSummary {
  milestones: { next: { id: string; title: string; dueOn: string; workingDaysAway: number } | null; missed: number };
  hoursPerDay?: number;
  effort?: EffortSummary;
}

const isOpen = (status: string) => status !== 'completed' && status !== 'cancelled';

/** 'Missed' for an open milestone past its date; a finished milestone, and any ordinary task, is never missed. */
export function milestoneLabel(row: { isMilestone: boolean; status: string; dueOn: string }, today: string): 'Missed' | null {
  return row.isMilestone && isOpen(row.status) && row.dueOn < today ? 'Missed' : null;
}

/** "◆ Milestone · Go live · 13 Nov 2026". */
export const milestoneText = (title: string, dueOn: string): string => `${MILESTONE_PREFIX} · ${title} · ${dayLabel(dueOn)}`;

/** A leadership card's line for one milestone: its words, then Missed when it is. */
export const milestoneDateLine = (m: { title: string; dueOn: string; state: 'upcoming' | 'missed' }): string =>
  `${milestoneText(m.title, m.dueOn)}${m.state === 'missed' ? ' · Missed' : ''}`;

const days = (n: number) => `${n} working ${n === 1 ? 'day' : 'days'}`;

export function nextMilestoneLine(summary: MilestoneSummary): string {
  const next = summary.milestones.next;
  return next ? `Next milestone: ${next.title}, ${dayLabel(next.dueOn)} (in ${days(next.workingDaysAway)})` : 'No milestones';
}

export const missedMilestonesLine = (n: number): string => `Missed milestones: ${n}`;

export type TaskFilter = 'all' | 'milestones' | 'missed-milestones';
export const TASK_FILTERS: readonly { value: TaskFilter; label: string }[] = [
  { value: 'all', label: 'All tasks' },
  { value: 'milestones', label: 'Milestones only' },
  { value: 'missed-milestones', label: 'Missed milestones' },
];
/** The filter named in the page's address (`?filter=missed-milestones`); anything else shows every task. */
export const readTaskFilter = (v: string | null | undefined): TaskFilter => TASK_FILTERS.find((f) => f.value === v)?.value ?? 'all';

export function filterTasks<T extends { isMilestone?: boolean; status: string; dueOn: string }>(tasks: readonly T[], filter: TaskFilter, today: string): T[] {
  if (filter === 'milestones') return tasks.filter((t) => t.isMilestone === true);
  if (filter === 'missed-milestones') return tasks.filter((t) => milestoneLabel({ isMilestone: t.isMilestone === true, status: t.status, dueOn: t.dueOn }, today) === 'Missed');
  return [...tasks];
}

/** What the Overview says: 'No milestones' only when there is none open at all; the missed line only when some are missed (it links to the Work filter). */
export function overviewMilestoneLines(summary: MilestoneSummary): { next: string | null; missed: string | null } {
  const { next, missed } = summary.milestones;
  if (next === null && missed === 0) return { next: 'No milestones', missed: null };
  return { next: next === null ? null : nextMilestoneLine(summary), missed: missed > 0 ? missedMilestonesLine(missed) : null };
}
