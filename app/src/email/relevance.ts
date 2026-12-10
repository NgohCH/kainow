import { handles, loadViewer, visibilityFor } from '../contracts/access';
import { loadContractSettings } from '../contracts/settings';
import { liveRecordSql, unheldRecordSql } from '../history/deleted-sql';
import { mentionReaderSql } from '../discussion/mentions-sql';
import { todayUtc8 } from '../projects/membership';
import type { Db } from './letterhead';

/** What must still be true for a queued email to be worth delivering (checked by the dispatcher before every attempt). */
export type Relevance =
  | { kind: 'task'; taskId: string; dueOn: string; reopenCount: number }
  | { kind: 'risk'; riskId: string; reviewOn: string }
  /**
   * `taskIds`: the tasks a digest lists; once any of them is Deleted or held this digest is not delivered, and the
   * dispatcher queues it again rebuilt without them (PO, 18 Nov 2026). `appUrl`: the link base it was built with.
   */
  | { kind: 'project_active'; projectId: string; taskIds?: string[]; appUrl?: string }
  /** An invitation email: worth sending only while the invitation is still open (not revoked, replaced or answered) and unexpired. */
  | { kind: 'invitation'; invitationId: string }
  /** A mention (D164): the message is still visible and unheld, and the person mentioned still reads it. */
  | { kind: 'message'; messageId: string; userId: string }
  /**
   * A "Contracts" email (design §22.2): the register is On, the person is Active and not an external partner, and at
   * least one listed item is still open (the contract not Draft, Closed or Withdrawn; the obligation, if any, Open)
   * and still visible to them.
   */
  | { kind: 'contracts'; userId: string; items: Array<{ contractId: string; obligationId: string | null }> }
  /**
   * A link request told to a handler (contract register §12, §22.5): the register is On, the request is still open, its
   * contract is not Closed or Withdrawn (a Draft can be linked), and the person is Active, not an external partner, and
   * still handles the contract's category.
   */
  | { kind: 'contract_link_request'; requestId: string; userId: string }
  | { kind: 'none' };

/**
 * Whose eligibility to check before sending: 'project' = holds an active role in the row's project today,
 * 'admin' = an Active Administrator, 'account' = the account is Active. Absent: 'account' when the row has a recipient user.
 */
export type EligibilityScope = 'project' | 'admin' | 'account';

/** A consolidated email lists several items, each with its own check. */
export type ConsolidatedRelevance = {
  scope?: EligibilityScope;
  projectName: string;
  items: Array<{ triggerId: string; projectId: string; check: Relevance; line: string }>;
};

export type SingleRelevance = Relevance & { scope?: EligibilityScope };

export type EmailRelevance = SingleRelevance | ConsolidatedRelevance;

/** A consolidated email has items and no kind (a "Contracts" email has items too, but is one kind). */
export const isConsolidated = (r: EmailRelevance): r is ConsolidatedRelevance => 'items' in r && !('kind' in r);

/**
 * Whether the thing an email is about is still as it was when the email was composed (`now`: the attempt time).
 * Reminders and escalations about a task or risk use the visible form (liveRecordSql): a record cleaned and under
 * review stays in view "so reminders and work continue" (history spec 7.5); one waiting for the protected key, or
 * Deleted, is not. A digest (project_active) uses the strict form: it is not delivered once a task it lists is held at
 * all (final review I4).
 */
export async function stillRelevant(db: Db, r: Relevance, now: Date = new Date()): Promise<boolean> {
  switch (r.kind) {
    case 'none':
      return true;
    case 'task': {
      const t = (
        await db.query(
          `SELECT status, to_char(due_on, 'YYYY-MM-DD') AS due_on, deadline_review_required,
                  (SELECT count(*)::int FROM task_events e WHERE e.task_id = tasks.id AND e.kind = 'reopened') AS reopened
             FROM tasks WHERE id = $1 AND ${liveRecordSql('tasks')}`,
          [r.taskId],
        )
      ).rows[0];
      return !!t && t.status !== 'completed' && t.status !== 'cancelled' && t.due_on === r.dueOn && !t.deadline_review_required && t.reopened === r.reopenCount;
    }
    case 'risk': {
      const k = (await db.query(`SELECT status, to_char(review_on, 'YYYY-MM-DD') AS review_on FROM risks k WHERE k.id = $1 AND ${liveRecordSql('k')}`, [r.riskId])).rows[0];
      return !!k && k.status !== 'resolved' && k.review_on === r.reviewOn;
    }
    case 'project_active': {
      const p = (await db.query(`SELECT status FROM projects WHERE id = $1`, [r.projectId])).rows[0];
      if (p?.status !== 'active') return false;
      if (!r.taskIds || r.taskIds.length === 0) return true;
      const gone = await db.query(`SELECT 1 FROM tasks t WHERE t.id = ANY($1::uuid[]) AND NOT ${unheldRecordSql('t')} LIMIT 1`, [r.taskIds]);
      return gone.rows.length === 0;
    }
    case 'message': {
      const m = await db.query(
        `SELECT 1 FROM discussion_messages m JOIN discussion_threads t ON t.id = m.thread_id JOIN audiences a ON a.id = t.audience_id
           JOIN users u ON u.id = $2::uuid
          WHERE m.id = $1 AND m.state = 'visible' AND m.held_case_id IS NULL AND t.held_case_id IS NULL
            AND ${mentionReaderSql('$2', 'u', 'm', 't', 'a', '$3')}`,
        [r.messageId, r.userId, todayUtc8(now)],
      );
      return m.rows.length > 0;
    }
    case 'contracts':
      return contractsStillRelevant(db, r);
    case 'contract_link_request':
      return linkRequestStillRelevant(db, r);
    case 'invitation': {
      const i = (await db.query(`SELECT 1 FROM invitations WHERE id = $1 AND status = 'invited' AND expires_at > $2`, [r.invitationId, now])).rows[0];
      return !!i;
    }
  }
}

const CONTRACT_GONE = new Set(['draft', 'closed', 'withdrawn']);

async function contractsStillRelevant(db: Db, r: Extract<Relevance, { kind: 'contracts' }>): Promise<boolean> {
  if (!(await loadContractSettings(db)).enabled) return false;
  const viewer = await loadViewer(db, r.userId);
  if (!viewer.active || viewer.outside) return false;
  for (const item of r.items) {
    const k = (
      await db.query<{ status: string; categoryId: string; ownerId: string; picId: string }>(
        `SELECT status, category_id AS "categoryId", owner_id AS "ownerId", pic_id AS "picId" FROM contracts WHERE id = $1`,
        [item.contractId],
      )
    ).rows[0];
    if (!k || CONTRACT_GONE.has(k.status)) continue;
    if (item.obligationId !== null) {
      const o = (await db.query<{ status: string }>(`SELECT status FROM contract_obligations WHERE id = $1 AND contract_id = $2`, [item.obligationId, item.contractId])).rows[0];
      if (o?.status !== 'open') continue;
    }
    const pics = (await db.query<{ picId: string }>(`SELECT DISTINCT pic_id AS "picId" FROM contract_obligations WHERE contract_id = $1`, [item.contractId])).rows;
    if (visibilityFor(viewer, { categoryId: k.categoryId, ownerId: k.ownerId, picId: k.picId, obligationPicIds: pics.map((p) => p.picId) })) return true;
  }
  return false;
}

async function linkRequestStillRelevant(db: Db, r: Extract<Relevance, { kind: 'contract_link_request' }>): Promise<boolean> {
  if (!(await loadContractSettings(db)).enabled) return false;
  const q = (
    await db.query<{ categoryId: string }>(
      `SELECT k.category_id AS "categoryId" FROM contract_link_requests q JOIN contracts k ON k.id = q.contract_id
        WHERE q.id = $1 AND q.status = 'open' AND k.status NOT IN ('closed', 'withdrawn')`,
      [r.requestId],
    )
  ).rows[0];
  if (!q) return false;
  const viewer = await loadViewer(db, r.userId);
  return viewer.active && !viewer.outside && handles(viewer, q.categoryId);
}
