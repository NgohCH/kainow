/** The task page (11a.1, D133): its address, what each status means, and its history in plain words. The server decides who may read and act. */
import { formatDay } from './due.ts';
import { formatWhen } from './format.ts';
import type { ProjectRole, ProjectStatus } from './projects.ts';
import type { TaskHistoryEntry, TaskStatus } from './records.ts';

export const taskHref = (projectId: string, taskId: string): string => `#/projects/${projectId}/tasks/${taskId}`;

export const NO_DESCRIPTION = 'No description';

/**
 * The description in a proposed change to a task. `current` is the one in force (undefined while it is not known),
 * `proposed` the one a request being revised proposes (null: its removal; undefined: it proposes none), `typed` what the
 * person has written (null until then). A proposed description is shown and sent even when the one in force is unknown.
 */
export function amendDescription(d: { current: string | null | undefined; proposed: string | null | undefined; typed: string | null }): { known: boolean; value: string; send: string | undefined } {
  if (d.current === undefined && d.proposed === undefined) return { known: false, value: '', send: undefined };
  const value = d.typed ?? (d.proposed !== undefined ? d.proposed : d.current) ?? '';
  const unchanged = d.current !== undefined && value.trim() === (d.current ?? '');
  return { known: true, value, send: unchanged ? undefined : value };
}

/** The description in force, in words, beside a proposed one. */
export function descriptionNow(current: string | null | undefined, failed: boolean): string {
  if (current === undefined) return failed ? 'Could not be read' : 'Reading the description';
  return current || NO_DESCRIPTION;
}

const MEANS: Record<TaskStatus, string> = {
  not_started: 'Not started: nobody has begun the work yet.',
  in_progress: 'In progress: the work is under way.',
  blocked: 'Blocked: the work cannot continue. The due date has not moved.',
  completed: 'Completed: the work is finished.',
  cancelled: 'Cancelled: the work will not be done.',
};
/** One sentence on what a task's status means. */
export const statusMeaning = (status: TaskStatus): string => MEANS[status];

/** Why a task is blocked, who blocked it and when. */
export function blockedLine(b: { reason: string | null; by: string; at: string }): string {
  const who = `Blocked by ${b.by}, ${formatWhen(b.at)}.`;
  if (!b.reason) return who;
  return `Reason: ${b.reason}${/[.!?]$/.test(b.reason) ? '' : '.'} ${who}`;
}

export type ProposalRef = { kind: 'run'; runId: string; itemId: string } | { kind: 'human'; proposalId: string };
/** Where a record's proposal is shown: its item on the run's page, or the person's proposal on the Proposals tab. */
export const proposalHref = (projectId: string, p: ProposalRef): string => (p.kind === 'run' ? `#/runs/${p.runId}/${p.itemId}` : `#/projects/${projectId}/proposals/${p.proposalId}`);

const CHANGED: Record<string, string> = { title: 'Wording', description: 'Description', assigneeId: 'Assignee', plannedStart: 'Planned start', dueOn: 'Due date' };

type Named = { id: string | null; title: string };
const titlesOf = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => String((x as Named | null)?.title ?? '')).filter((t) => t !== '') : []);

/**
 * The previous and new values a history entry carries, in words. `names` is user id to display name. A "starts after"
 * change lists the tasks added and removed, as the server named them for this reader; a reschedule says why (`from` is
 * then empty: there is no before).
 */
export function historyChanges(detail: TaskHistoryEntry['detail'], names: Record<string, string>): Array<{ label: string; from: string; to: string }> {
  const word = (key: string, v: unknown): string => {
    if (typeof v !== 'string' || v === '') return key === 'description' ? NO_DESCRIPTION : key === 'plannedStart' ? 'No start date' : 'None';
    if (key === 'assigneeId') return names[v] ?? 'Another person';
    return key === 'dueOn' || key === 'plannedStart' ? formatDay(v) : v;
  };
  const out = Object.entries(CHANGED).flatMap(([key, label]) => {
    const d = detail?.[key];
    if (!d || typeof d !== 'object') return [];
    const { from, to } = d as { from?: unknown; to?: unknown };
    return [{ label, from: word(key, from), to: word(key, to) }];
  });
  const links = detail?.startsAfter as { added?: unknown; removed?: unknown } | undefined;
  if (links && typeof links === 'object') {
    const added = titlesOf(links.added);
    const removed = titlesOf(links.removed);
    if (added.length > 0) out.push({ label: 'Starts after, added', from: '', to: added.join(', ') });
    if (removed.length > 0) out.push({ label: 'Starts after, removed', from: '', to: removed.join(', ') });
  }
  if (typeof detail?.rescheduleReason === 'string' && detail.rescheduleReason !== '') out.push({ label: 'Why', from: '', to: detail.rescheduleReason });
  return out;
}

/*
 * Who may use a task's proposal and evidence buttons, as the server decides it (D166 item 13): a button the server would
 * refuse is not shown. The server still checks and says why when something changed meanwhile.
 */
type Role = ProjectRole;
type Status = ProjectStatus;
const MANAGING: readonly Role[] = ['pm', 'deputy_pm', 'owner', 'sponsor'];
const manages = (roles: readonly Role[]) => roles.some((r) => MANAGING.includes(r));
/** The assignee or a managing role (the server's mayProposeChange and the evidence service's rule). */
const assigneeOrManager = (roles: readonly Role[], meId: string, task: { assignee: { id: string | null } }) =>
  roles.length > 0 && (manages(roles) || (task.assignee.id !== null && task.assignee.id === meId));

/**
 * A change to the task, a subtask, a cancellation or its own due date (amend_task, cancel_task, set_own_dates): by its
 * assignee, the Project Manager, a Deputy, the Owner or a Sponsor, and only while the project is Active.
 */
export const mayProposeTaskChange = (roles: readonly Role[], status: Status, meId: string, task: { assignee: { id: string | null } }): boolean =>
  status === 'active' && assigneeOrManager(roles, meId, task);

/** A follow-up to a cancelled task is a people's proposal (proposal.submit): anyone in the project, while it is Draft, Planned or Active. */
export const mayProposeFollowUp = (roles: readonly Role[], status: Status): boolean =>
  roles.length > 0 && (status === 'draft' || status === 'planned' || status === 'active');

/**
 * Adding or removing evidence (evidence.add): the task's assignee, the Project Manager, a Deputy, the Owner or a Sponsor,
 * only while the project is Active, and never on a cancelled task.
 */
export const mayChangeEvidence = (roles: readonly Role[], status: Status, meId: string, task: { status: TaskStatus; assignee: { id: string | null } }): boolean =>
  status === 'active' && task.status !== 'cancelled' && assigneeOrManager(roles, meId, task);

/**
 * The task page's empty sections, folded into one line (U14): "No description, source or subtasks yet." Each
 * section with content keeps its own box. Null when nothing is empty.
 */
export function emptySectionsLine(empty: { description: boolean; source: boolean; subtasks: boolean }): string | null {
  const names = (['description', 'source', 'subtasks'] as const).filter((k) => empty[k]);
  if (names.length === 0) return null;
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`;
  return `No ${list} yet.`;
}
