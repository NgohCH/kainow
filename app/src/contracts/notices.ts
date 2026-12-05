/**
 * Contract bell notices (D167, design §10). A contract has no project, so its notices carry no project and are never
 * part of the per-project action-item email (`email_off`); the daily job sends its own "Contracts" email (design §22.2).
 * Wording carries only the contract number, title, obligation title and dates.
 */
import type { PoolClient } from 'pg';
import { uuidv7 } from '../common/uuid7';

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
