import type { PoolClient } from 'pg';
import { writeAudit } from '../audit/audit';
import { uuidv7 } from '../common/uuid7';
import type { Recurrence } from '../series/rules';

/** Fills in the authorise form of a copied action; nothing is authorised by it. */
export interface ProposedSubtask {
  title: string;
  description: string | null;
  due: string | null;
  /** Planned hours (D160); left out when there is no estimate. */
  effortHours?: number;
  /** The due date as a calendar date; set by an imported subtask (D161). */
  dueOn?: string;
  /** Who it is for: a project person, or an address to invite as a Member (imported subtasks). */
  assigneeId?: string;
  inviteEmail?: string;
}

/** A person's proposal, already checked. */
export interface NewHumanProposal {
  id?: string;
  projectId: string;
  kind: string;
  text: string;
  description: string | null;
  owner: string | null;
  due: string | null;
  followsTaskId?: string;
  /** Set only on a proposal carried over by duplicating a project (D140). */
  copiedFromProjectId?: string;
  proposedSubtasks?: ProposedSubtask[];
  /** A proposed planned start (11a.4); the authoriser may change it. */
  plannedStart?: string | null;
  /** The tasks it would start after: ids, checked when the proposal is authorised. */
  startsAfter?: string[];
  /** A milestone (D159): an action that marks a moment; the authoriser may change it. */
  isMilestone?: boolean;
  /** Planned hours (D160); the authoriser may change it. */
  effortHours?: number | null;
  /** Set only on a proposal made by importing a task list (D161): its batch, its line and Ref in the file, who it is for, and its due date. */
  importBatchId?: string;
  importLine?: number;
  importRef?: string | null;
  assigneeId?: string | null;
  inviteEmail?: string | null;
  dueOn?: string | null;
  /** A repeating task (D163): how it repeats; authorising it once makes a series. */
  recurrence?: Recurrence | null;
}

/** The one way a people's proposal is written, whoever proposes it. */
export async function insertHumanProposal(c: PoolClient, p: NewHumanProposal, userId: string, at: Date): Promise<string> {
  const id = p.id ?? uuidv7(at.getTime());
  await c.query(
    `INSERT INTO human_proposals (id, project_id, kind, text, owner, due, proposed_by, proposed_at, description, follows_task_id, copied_from_project_id, proposed_subtasks, planned_start, starts_after, is_milestone, effort_hours, import_batch_id, import_line, import_ref, assignee_id, invite_email, due_on, recurrence)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23)`,
    [
      id, p.projectId, p.kind, p.text, p.owner, p.due, userId, at, p.description, p.followsTaskId ?? null, p.copiedFromProjectId ?? null,
      p.proposedSubtasks && p.proposedSubtasks.length > 0 ? JSON.stringify(p.proposedSubtasks) : null,
      p.plannedStart ?? null, p.startsAfter ?? [], p.isMilestone === true, p.effortHours ?? null,
      p.importBatchId ?? null, p.importLine ?? null, p.importRef ?? null, p.assigneeId ?? null, p.inviteEmail ?? null, p.dueOn ?? null,
      p.recurrence ? JSON.stringify(p.recurrence) : null,
    ],
  );
  await writeAudit(c, {
    at, action: 'proposal.submitted', actorUserId: userId, subjectType: 'project', subjectId: p.projectId,
    detail: { proposalId: id, kind: p.kind, ...(p.followsTaskId ? { followsTaskId: p.followsTaskId } : {}) },
  });
  return id;
}
