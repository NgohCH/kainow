import type { PoolClient } from 'pg';
import { writeAudit } from '../audit/audit';
import { uuidv7 } from '../common/uuid7';

/** Fills in the authorise form of a copied action; nothing is authorised by it. */
export interface ProposedSubtask {
  title: string;
  description: string | null;
  due: string | null;
  /** Planned hours (D160); left out when there is no estimate. */
  effortHours?: number;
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
}

/** The one way a people's proposal is written, whoever proposes it. */
export async function insertHumanProposal(c: PoolClient, p: NewHumanProposal, userId: string, at: Date): Promise<string> {
  const id = p.id ?? uuidv7(at.getTime());
  await c.query(
    `INSERT INTO human_proposals (id, project_id, kind, text, owner, due, proposed_by, proposed_at, description, follows_task_id, copied_from_project_id, proposed_subtasks, planned_start, starts_after, is_milestone, effort_hours)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
    [
      id, p.projectId, p.kind, p.text, p.owner, p.due, userId, at, p.description, p.followsTaskId ?? null, p.copiedFromProjectId ?? null,
      p.proposedSubtasks && p.proposedSubtasks.length > 0 ? JSON.stringify(p.proposedSubtasks) : null,
      p.plannedStart ?? null, p.startsAfter ?? [], p.isMilestone === true, p.effortHours ?? null,
    ],
  );
  await writeAudit(c, {
    at, action: 'proposal.submitted', actorUserId: userId, subjectType: 'project', subjectId: p.projectId,
    detail: { proposalId: id, kind: p.kind, ...(p.followsTaskId ? { followsTaskId: p.followsTaskId } : {}) },
  });
  return id;
}
