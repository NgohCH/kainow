import { money } from './finance.ts';
import { type PersonMark, personLabel } from './person.ts';
import { NO_DESCRIPTION } from './taskPage.ts';
import { nameStartIds } from './ui/startsAfterPicker.ts';
import { estimateText } from './estimate.ts';
import { type SeriesEnd, type SeriesRule, describeRule } from './series.ts';
/**
 * Change requests (sub-project 2b): types and the plain-words helpers the request panel uses. The server decides
 * who may approve, revise or withdraw (`mayApprove`, `mayRevise`, `mayWithdraw`, `why`); nothing here re-derives that.
 */

export type ChangeKind =
  | 'authorise_proposal'
  | 'amend_task'
  | 'cancel_task'
  | 'supersede_decision'
  | 'withdraw_decision'
  | 'deadline_review'
  | 'reconcile_completion'
  | 'risk_handover'
  | 'approve_output'
  | 'set_budget'
  | 'finance_adjustment'
  | 'amend_shared_item'
  | 'remove_shared_item'
  | 'set_own_dates'
  | 'reschedule_task'
  | 'amend_series'
  | 'stop_series';

export interface RequestView {
  id: string;
  kind: ChangeKind;
  target: { kind: string; id: string };
  version: number;
  status: 'pending' | 'authorised' | 'rejected' | 'withdrawn' | string;
  requiredApprovals: number;
  approvals: Array<{ name: string; at: string } & PersonMark>;
  terms: Record<string, unknown>;
  currentTerms?: Record<string, unknown>;
  reason: string | null;
  outcomeReason: string | null;
  submittedBy: string;
  submittedByOutside?: boolean;
  submittedByOutsideDomain?: string | null;
  submittedAt: string;
  offer?: { fromProject: { id: string; name: string }; risk: { id: string; description: string; severity: string } };
  /** An output approval: which output and version (when the viewer may read it), and what approving it does not approve. */
  output?: { id: string; title: string; versionNo: number };
  notice?: string;
  mayApprove: boolean;
  mayRevise: boolean;
  mayWithdraw: boolean;
  why: string | null;
  batchId: string | null;
  /** The one line naming the request's batch (a many-task change, an import), or null (D162). */
  batchLabel?: string | null;
  /** The kind of that batch: an import is approved with Review import on the Proposals tab, never with Approve all. */
  batchKind?: 'import' | 'bulk' | null;
  /** A reschedule's reason, worded by the server for this reader (11a.4); its cause in the terms is data only. */
  rescheduleReason?: string;
}

const LABELS: Record<ChangeKind, string> = {
  authorise_proposal: 'Authorise a proposal',
  amend_task: 'Change a task',
  cancel_task: 'Cancel a task',
  supersede_decision: 'Replace a decision',
  withdraw_decision: 'Withdraw a decision',
  deadline_review: 'Review a deadline',
  reconcile_completion: 'Confirm work finished during a pause',
  risk_handover: 'Take over a risk',
  approve_output: 'Approve an output version',
  set_budget: 'Set the budget',
  finance_adjustment: 'Adjust a spending entry',
  amend_shared_item: 'Change a shared item',
  remove_shared_item: 'Remove a shared item',
  set_own_dates: 'Give this sub-project its own due date',
  reschedule_task: 'Reschedule a task',
  amend_series: 'Change a repeating task',
  stop_series: 'Stop a repeating task',
};

export const kindLabel = (kind: ChangeKind): string => LABELS[kind] ?? kind;

/** "Approvals 1 of 2: Ann" (no names yet: "Approvals 0 of 2"); an outside approver reads "Jane Tan · External Partner · domain". */
export function approvalsLine(view: { requiredApprovals: number; approvals: Array<{ name: string } & PersonMark> }): string {
  const have = view.approvals.length;
  const names = view.approvals.map((a) => personLabel({ displayName: a.name, outside: a.outside, outsideDomain: a.outsideDomain })).join(', ');
  return `Approvals ${have} of ${view.requiredApprovals}${names ? `: ${names}` : ''}`;
}

export interface TermsRow {
  label: string;
  from: string;
  to: string;
}

/** What the viewer already knows of the target, to put beside the proposal. Every part is optional. */
export interface CurrentView {
  title?: string;
  /** Null: the task has no description. Left out: not known. */
  description?: string | null;
  assigneeId?: string;
  dueOn?: string;
  statement?: string;
  /** User id → display name. */
  names?: Record<string, string>;
  /** Unfinished subtask id → title. */
  subtaskTitles?: Record<string, string>;
  /** The reporting currency, for finance requests. */
  currency?: string;
  /** Stage id → name, for a shared item's stage. */
  stageNames?: Record<string, string>;
  /** A shared item's stage now (null: none); left out when not known. */
  stageId?: string | null;
  /** The planned start in force (null: none); left out when not known. */
  plannedStart?: string | null;
  /** The ids of the tasks it starts after now; left out when not known. */
  startsAfter?: string[];
  /** Task id → title, to name the tasks a change links to (an id not found is "a task you cannot see"). */
  taskTitles?: Record<string, string>;
  /** A reschedule's reason, as the server worded it. */
  rescheduleReason?: string;
}

/** What the approver of a change to a shared item sees beside it (D144): its wording, description, due date and stage now. */
export function sharedItemCurrent(
  item: { title: string; description: string | null; dueOn: string; stage: { id: string; name: string } | null; plannedStart?: string | null },
  stages: ReadonlyArray<{ id: string; name: string }>,
): CurrentView {
  const stageNames: Record<string, string> = Object.fromEntries(stages.map((s) => [s.id, s.name]));
  if (item.stage) stageNames[item.stage.id] = item.stage.name;
  return { title: item.title, description: item.description, dueOn: item.dueOn, stageId: item.stage?.id ?? null, stageNames, ...(item.plannedStart !== undefined ? { plannedStart: item.plannedStart } : {}) };
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const amountText = (amount: unknown, currency?: string) => (str(amount) === '' ? '' : money(str(amount), currency ?? '', { code: !!currency }));
const NO_START = 'No start date';
const count = (n: number) => (n === 0 ? 'None' : `${n} ${n === 1 ? 'item' : 'items'}`);

/** Side-by-side rows for a request's terms. Rows with nothing to show are left out. */
export function termsRows(kind: ChangeKind, terms: Record<string, unknown>, current: CurrentView = {}): TermsRow[] {
  const rows: TermsRow[] = [];
  const nameOf = (id: string) => current.names?.[id] ?? 'Another person';
  const add = (label: string, from: string, to: string) => {
    if (to !== '') rows.push({ label, from, to });
  };
  const person = (t: Record<string, unknown>) => (str(t.inviteEmail) ? `${str(t.inviteEmail)} (invited)` : str(t.assigneeId) ? nameOf(str(t.assigneeId)) : '');
  // A description given blank removes the one there is.
  const description = (from: string) => {
    if (terms.description !== undefined) add('Description', from, str(terms.description) || NO_DESCRIPTION);
  };
  // A planned start given null or blank removes the one there is.
  const startWord = (v: string | null | undefined) => (v === undefined ? '' : v === null || v === '' ? NO_START : v);
  const plannedStart = (from: string) => {
    if (terms.plannedStart !== undefined) add('Planned start', from, startWord(terms.plannedStart as string | null));
  };
  const titles = Object.entries(current.taskTitles ?? {}).map(([id, title]) => ({ id, title }));
  const linkNames = (ids: unknown) => {
    const names = nameStartIds(ids, titles);
    return names.length === 0 ? 'None' : names.join(', ');
  };
  const startsAfter = (known: boolean) => {
    if (terms.startsAfter !== undefined) add('Starts after', known && current.startsAfter ? linkNames(current.startsAfter) : '', linkNames(terms.startsAfter));
  };
  switch (kind) {
    case 'amend_task': {
      const sub = obj(terms.addSubtask);
      if (terms.addSubtask !== undefined) {
        add('New subtask', '', str(sub.title));
        add('Description', '', str(sub.description));
        add('Assignee', '', person(sub));
        add('Due date', '', str(sub.dueOn));
        break;
      }
      add('Wording', current.title ?? '', str(terms.title));
      description(current.description === undefined ? '' : current.description || NO_DESCRIPTION);
      add('Assignee', current.assigneeId ? nameOf(current.assigneeId) : '', person(terms));
      plannedStart(startWord(current.plannedStart));
      add('Due date', current.dueOn ?? '', str(terms.dueOn));
      startsAfter(true);
      break;
    }
    case 'cancel_task': {
      add('Reason', '', str(terms.reason));
      for (const [id, choice] of Object.entries(obj(terms.subtasks))) {
        rows.push({ label: `Subtask: ${current.subtaskTitles?.[id] ?? 'Unfinished subtask'}`, from: 'Unfinished', to: choice === 'cancel' ? 'Cancel' : 'Keep' });
      }
      break;
    }
    case 'supersede_decision':
      add('Decision', current.statement ?? '', str(terms.statement));
      add('Rationale', '', str(terms.rationale));
      add('Reason', '', str(terms.reason));
      rows.push({ label: 'Work to review', from: '', to: count(Array.isArray(terms.affected) ? terms.affected.length : 0) });
      break;
    case 'withdraw_decision':
      add('Reason', '', str(terms.reason));
      rows.push({ label: 'Work to review', from: '', to: count(Array.isArray(terms.affected) ? terms.affected.length : 0) });
      break;
    case 'deadline_review':
      add('Due date', current.dueOn ?? '', str(terms.dueOn));
      break;
    case 'reconcile_completion':
      add('Finished on', '', str(terms.completedOn));
      add('How it was finished', '', str(terms.explanation));
      add('Evidence', '', str(terms.evidence));
      break;
    case 'risk_handover':
      if (str(terms.responsibleId)) add('Responsible person', '', nameOf(str(terms.responsibleId)));
      add('Review date', '', str(terms.reviewOn));
      break;
    case 'set_budget':
      add('Budget', '', amountText(terms.amount, current.currency));
      add('Reason', '', str(terms.reason));
      break;
    case 'finance_adjustment':
      add('Kind', '', str(terms.type).charAt(0).toUpperCase() + str(terms.type).slice(1));
      add('Amount', '', amountText(terms.amount, current.currency));
      add('Rate', '', str(terms.rate));
      add('Rate date', '', str(terms.rateOn));
      add('Refund date', '', str(terms.refundOn));
      add('Reason', '', str(terms.reason));
      break;
    case 'amend_shared_item':
      add('Wording', current.title ?? '', str(terms.title));
      description(current.description === undefined ? '' : current.description || NO_DESCRIPTION);
      plannedStart(startWord(current.plannedStart));
      add('Due date', current.dueOn ?? '', str(terms.dueOn));
      if (terms.stageId !== undefined) {
        const stageName = (id: string | null | undefined) => (id ? (current.stageNames?.[id] ?? 'Another stage') : 'No stage');
        add('Stage', current.stageId === undefined ? '' : stageName(current.stageId), stageName(str(terms.stageId) || null));
      }
      add('Reason', '', str(terms.reason));
      break;
    case 'remove_shared_item':
      add('Reason', '', str(terms.reason));
      break;
    case 'set_own_dates':
      plannedStart(startWord(current.plannedStart));
      add('Due date', current.dueOn ?? '', str(terms.dueOn));
      add('Reason', '', str(terms.reason));
      break;
    case 'reschedule_task': {
      // The dates the reschedule was proposed from, and the forecast ones proposed; a task without a start keeps none.
      const from = obj(terms.from);
      const to = obj(terms.to);
      if ((from.plannedStart ?? null) !== (to.plannedStart ?? null)) add('Planned start', startWord((from.plannedStart ?? null) as string | null), startWord((to.plannedStart ?? null) as string | null));
      add('Due date', str(from.dueOn), str(to.dueOn));
      add('Reason', '', current.rescheduleReason ?? '');
      break;
    }
    case 'amend_series': {
      // A repeating task (D163): only the parts named change, for the copies not yet made.
      add('Wording', current.title ?? '', str(terms.title));
      description(current.description === undefined ? '' : current.description || NO_DESCRIPTION);
      add('Assignee', current.assigneeId ? nameOf(current.assigneeId) : '', person(terms));
      if (terms.effortHours !== undefined) add('Estimate', '', terms.effortHours === null ? 'No estimate' : estimateText(terms.effortHours as number));
      const r = obj(terms.recurrence);
      if (r.rule && r.end) {
        add('Repeats', '', describeRule(r.rule as SeriesRule, r.end as SeriesEnd));
        if (typeof r.leadDays === 'number') add('Create each copy', '', `${r.leadDays} working ${r.leadDays === 1 ? 'day' : 'days'} before it's due`);
      }
      add('Reason', '', str(terms.reason));
      break;
    }
    case 'stop_series':
      add('Reason', '', str(terms.reason));
      break;
    case 'authorise_proposal':
      description('');
      add('Assignee', '', person(terms));
      plannedStart('');
      add('Due date', '', str(terms.dueOn));
      startsAfter(false);
      add('Severity', '', str(terms.severity));
      add('Rationale', '', str(terms.rationale));
      break;
  }
  return rows;
}

/** "Waiting for 1 more approval": what a request still needs. */
export function waitingLine(view: { requiredApprovals: number; approvals: unknown[] }): string {
  const n = Math.max(view.requiredApprovals - view.approvals.length, 1);
  return `Waiting for ${n} more ${n === 1 ? 'approval' : 'approvals'}`;
}

/** The day in Malaysia (UTC+8) as YYYY-MM-DD. */
export const todayUtc8 = (now: number = Date.now()): string => new Date(now + 8 * 3600_000).toISOString().slice(0, 10);

/** A due date before today (UTC+8) is allowed, but the form warns that the task will be overdue at once. */
export const isPastDay = (day: string, now: number = Date.now()): boolean => day !== '' && day < todayUtc8(now);

export interface Readiness {
  ready: boolean;
  missing: Array<{ kind: string; id: string; why: string }>;
  deliveredAllowed?: boolean;
}

/** One line on whether Close may go ahead. */
export function closureSummary(readiness: Pick<Readiness, 'ready' | 'missing'>): string {
  const n = readiness.missing.length;
  if (readiness.ready && n === 0) return 'Ready to close.';
  return n === 1 ? '1 item still needs a disposition.' : `${n} items still need a disposition.`;
}

/** What a policy change does to requests already waiting; null when the count could not be loaded. */
export function waitingRequestsText(n: number | null): string {
  if (n === null) return 'The number of waiting requests could not be loaded; Keep is the safe choice.';
  if (n === 0) return 'No requests are waiting, so this changes nothing already in progress.';
  return `${n} ${n === 1 ? 'request is' : 'requests are'} waiting and will be affected.`;
}
