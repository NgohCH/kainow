/**
 * Contract bell notices (D167, design §10). A contract has no project, so its notices carry no project and are never
 * part of the per-project action-item email (`email_off`); the daily job sends its own "Contracts" email (design §22.2).
 * Wording carries only the contract number, title, obligation title and dates.
 */
import type { Pool, PoolClient } from 'pg';
import { uuidv7 } from '../common/uuid7';
import { writeOutbox } from '../email/outbox';

export interface ContractNotice {
  userId: string;
  kind: 'contract_reminder' | 'contract_overdue';
  urgent: boolean;
  summary: string;
  contractId: string;
  obligationId: string | null;
}

/** One bell notice, linked to the contract page. */
export async function writeContractNotice(c: PoolClient, n: ContractNotice, now: Date): Promise<void> {
  await c.query(
    `INSERT INTO notifications (id, user_id, trigger_id, project_id, kind, urgent, summary, link, created_at, email_off)
     VALUES ($1, $2, NULL, NULL, $3, $4, $5, $6, $7, true)`,
    [uuidv7(now.getTime()), n.userId, n.kind, n.urgent, n.summary, `#/contracts/${n.contractId}`, now],
  );
}

/**
 * Records a reminder key: true when it is new (the reminder goes now), false when it was recorded before. `sent` false
 * marks a reminder skipped by catching up (design §22.3), so it never goes later either.
 */
export async function fireOnce(c: PoolClient, key: string, sent: boolean, now: Date): Promise<boolean> {
  const r = await c.query(`INSERT INTO contract_notice_keys (key, at, sent) VALUES ($1, $2, $3) ON CONFLICT (key) DO NOTHING`, [key, now, sent]);
  return r.rowCount === 1;
}

/**
 * The people who handle this category now: Active, not external partners, a live member of a group with a live Handle
 * right that covers it (the category itself, all Financial categories when it is marked Financial, or all categories).
 */
export async function handleHolders(db: Pool | PoolClient, categoryId: string): Promise<string[]> {
  const { rows } = await db.query<{ id: string }>(
    `SELECT DISTINCT u.id
       FROM contract_categories k
       JOIN contract_group_rights r ON r.removed_at IS NULL AND r.level = 'handle'
        AND (r.scope = 'all' OR (r.scope = 'financial' AND k.financial) OR (r.scope = 'category' AND r.category_id = k.id))
       JOIN contract_group_members m ON m.group_id = r.group_id AND m.removed_at IS NULL
       JOIN users u ON u.id = m.user_id AND u.status = 'active' AND NOT u.outside
      WHERE k.id = $1
      ORDER BY u.id`,
    [categoryId],
  );
  return rows.map((r) => r.id);
}

const reminders = (n: number) => `${n} ${n === 1 ? 'reminder' : 'reminders'}`;

/**
 * One "Contracts" email per person (design §22.2), listing that run's notices for them, each with its link. Queued in
 * the caller's transaction; the dispatcher drops it if, when it sends, nothing listed is still open and visible to them.
 * Returns how many emails were queued.
 */
export async function sendContractEmails(c: PoolClient, byUser: Map<string, ContractNotice[]>, appUrl: string, now: Date): Promise<number> {
  let queued = 0;
  for (const [userId, list] of byUser) {
    if (list.length === 0) continue;
    const to = (await c.query<{ email: string | null }>(`SELECT email FROM users WHERE id = $1 AND status = 'active' AND NOT outside`, [userId])).rows[0];
    if (!to?.email) continue;
    const body = ['Contract reminders for you today:', ...list.map((n) => `${n.summary}\n${appUrl}/#/contracts/${n.contractId}`)].join('\n\n');
    const items: Array<{ contractId: string; obligationId: string | null }> = [];
    for (const n of list) {
      if (!items.some((i) => i.contractId === n.contractId && i.obligationId === n.obligationId)) items.push({ contractId: n.contractId, obligationId: n.obligationId });
    }
    await writeOutbox(c, {
      toUserId: userId,
      toAddress: to.email,
      subject: `Contracts: ${reminders(list.length)}`,
      body,
      kind: 'contracts',
      projectId: null,
      initiatedBy: 'schedule',
      relevance: { kind: 'contracts', userId, items, scope: 'account' },
      now,
    });
    queued += 1;
  }
  return queued;
}
