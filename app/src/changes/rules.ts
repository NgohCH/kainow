import type { ProjectStatus } from '../projects/matrix';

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
  // Shared items on a parent (D144): the common part changed or the item removed, and a copy's own dates.
  | 'amend_shared_item'
  | 'remove_shared_item'
  | 'set_own_dates'
  // Forecasts turned into new approved dates, one per task, in one batch (11a.4, spec §7).
  | 'reschedule_task'
  // A repeating task (D163): its terms changed for the copies still to come, or no more copies made.
  | 'amend_series'
  | 'stop_series';

export function effectiveCount(
  org: { required: number; projectsMayOverride: boolean },
  project: { requiredApprovals: number | null },
): number {
  if (org.projectsMayOverride && project.requiredApprovals !== null) return project.requiredApprovals;
  return org.required;
}

export function approvalOutcome(input: { required: number; approverIds: string[]; eligibleIds: string[] }): {
  state: 'pending' | 'authorised';
  have: number;
  need: number;
  enough: boolean;
} {
  const eligible = new Set(input.eligibleIds);
  const have = new Set(input.approverIds.filter((id) => eligible.has(id))).size;
  return {
    state: have >= input.required ? 'authorised' : 'pending',
    have,
    need: input.required,
    enough: eligible.size >= input.required,
  };
}

export function kindAllowedIn(
  kind: ChangeKind,
  projectStatus: ProjectStatus,
  phase: 'submit' | 'approve',
  opts: { closureBatch?: boolean } = {},
): boolean {
  switch (kind) {
    case 'authorise_proposal':
      return projectStatus === 'planned' || projectStatus === 'active';
    case 'amend_task':
    case 'supersede_decision':
    case 'withdraw_decision':
      return projectStatus === 'active';
    case 'cancel_task':
      return projectStatus === 'active' || (!!opts.closureBatch && projectStatus === 'deferred');
    case 'deadline_review':
    case 'reconcile_completion':
      return projectStatus === 'deferred' || projectStatus === 'closed' || projectStatus === 'active';
    case 'approve_output':
      return projectStatus === 'planned' || projectStatus === 'active';
    case 'risk_handover':
      return phase === 'submit'
        ? projectStatus === 'active' || projectStatus === 'deferred'
        : projectStatus === 'active';
    // Finance changes (spec 3.6): the matrix OPEN states for both phases; the handlers add the tracking check.
    case 'set_budget':
    case 'finance_adjustment':
      return projectStatus === 'draft' || projectStatus === 'planned' || projectStatus === 'active';
    // On the parent, while shared items can be added (as authorising a proposal).
    case 'amend_shared_item':
    case 'remove_shared_item':
      return projectStatus === 'planned' || projectStatus === 'active';
    // A copy's dates change as any task's do: while its sub-project is Active.
    case 'set_own_dates':
      return projectStatus === 'active';
    // Reschedule is offered on Active projects only; Deferred and Closed ones keep deadline review (Q05).
    case 'reschedule_task':
      return projectStatus === 'active';
    // A series changes as an approved task does: while the project is Active.
    case 'amend_series':
    case 'stop_series':
      return projectStatus === 'active';
  }
}

type Item = { kind: string; id: string; why: string };

export function closureReadiness(input: {
  tasks: Array<{ id: string; status: string }>;
  questions: Array<{ id: string; status: string }>;
  risks: Array<{ id: string; status: string; reviewOn: string | null }>;
  dispositions: Array<{ recordKind: string; recordId: string; disposition: string; affectsDelivery: boolean }>;
  /** The closure's cancellations and hand-overs, oldest first (the last for a target is its latest). */
  pendingRequests: Array<{ kind: string; targetId: string; status: string; reason?: string | null }>;
}): { ready: boolean; missing: Item[]; deliveredAllowed: boolean } {
  const missing: Item[] = [];
  const find = (kind: string, id: string) =>
    input.dispositions.find((d) => d.recordKind === kind && d.recordId === id);
  const latest = (kind: string, id: string) => input.pendingRequests.filter((r) => r.kind === kind && r.targetId === id).at(-1);
  /** Why the disposition is not in effect: how its latest request ended, or that it is waiting. */
  const ended = (kind: string, id: string, waiting: string, rejected: string, withdrawn: string) => {
    const r = latest(kind, id);
    if (r?.status === 'rejected') return `${rejected}: ${r.reason ?? ''}`;
    if (r?.status === 'withdrawn') return `${withdrawn}: ${r.reason ?? ''}`;
    return waiting;
  };

  const check = (kind: string, id: string, status: string) => {
    const d = find(kind, id);
    if (!d) {
      missing.push({ kind, id, why: 'No disposition yet' });
      return;
    }
    if (d.disposition === 'cancel' && kind === 'task' && status !== 'cancelled') {
      missing.push({ kind, id, why: ended('cancel_task', id, 'Cancellation waiting for authorisation', 'Cancellation rejected', 'Cancellation withdrawn') });
    } else if (d.disposition === 'handover') {
      const done = input.pendingRequests.some(
        (r) => r.kind === 'risk_handover' && r.targetId === id && r.status === 'authorised',
      );
      if (!done) missing.push({ kind, id, why: ended('risk_handover', id, 'Hand-over waiting for acceptance', 'Declined by the receiving project', 'Hand-over withdrawn') });
    }
  };

  for (const t of input.tasks) {
    if (t.status === 'completed' || t.status === 'cancelled') continue;
    check('task', t.id, t.status);
  }
  for (const q of input.questions) {
    if (q.status === 'resolved' || q.status === 'withdrawn') continue;
    check('question', q.id, q.status);
  }
  for (const r of input.risks) {
    if (r.status === 'resolved') continue;
    if (r.status === 'accepted' && r.reviewOn === null) continue;
    check('risk', r.id, r.status);
  }

  const deliveredAllowed = !input.dispositions.some(
    (d) => d.disposition === 'keep' || (d.disposition === 'unresolved' && d.affectsDelivery),
  );
  return { ready: missing.length === 0, missing, deliveredAllowed };
}

export function checkReplacementDate(input: { previous: string; proposed: string; today: string }): string | null {
  if (input.proposed === input.previous) return 'Choose a date different from the previous due date.';
  if (input.proposed < input.today) return 'Choose a date that is not in the past.';
  return null;
}

export function checkReconciliation(input: {
  completedOn: string;
  today: string;
  pausedOn: string;
  explanation: string;
}): string | null {
  if (input.completedOn > input.today) return 'The completion date cannot be in the future.';
  if (input.completedOn < input.pausedOn) return 'The completion date cannot be before the pause began.';
  if (input.explanation.trim() === '') return 'Explain how the work was completed.';
  return null;
}
