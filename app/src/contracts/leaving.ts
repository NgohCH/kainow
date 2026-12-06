/**
 * Nobody left in charge (D167, design §10): when an account is disabled, each contract (not Closed or Withdrawn) where
 * the person was the owner or PIC, or the PIC of an open obligation, needs someone new. The category's handlers are
 * told (a bell notice and an email each); when it has no active handler, the Enterprise Administrators are. Nothing
 * while the register is Off.
 */
import type { PoolClient } from 'pg';
import { writeOutbox } from '../email/outbox';
import { notifyAdmins } from '../ops/notify';
import { handleHolders, writeContractNotice } from './notices';
import { contractNo } from './rules';
import { loadContractSettings } from './settings';

/** "C-0142 needs a new PIC" (or owner, or owner and PIC): the number only. */
export const needsText = (number: number, owner: boolean, pic: boolean): string =>
  `${contractNo(number)} needs a new ${owner && pic ? 'owner and PIC' : owner ? 'owner' : 'PIC'}`;

/** Runs inside `disableAccount`'s transaction, after the account is marked disabled; `appUrl` is the emails' link base. */
export async function onContractPersonDisabled(c: PoolClient, userId: string, now: Date, appUrl: string): Promise<void> {
  if (!(await loadContractSettings(c)).enabled) return;
  const { rows } = await c.query<{ id: string; number: number; categoryId: string; owner: boolean; pic: boolean }>(
    `SELECT k.id, k.number, k.category_id AS "categoryId", k.owner_id = $1 AS owner,
            (k.pic_id = $1 OR EXISTS (SELECT 1 FROM contract_obligations o WHERE o.contract_id = k.id AND o.status = 'open' AND o.pic_id = $1)) AS pic
       FROM contracts k
      WHERE k.status NOT IN ('closed', 'withdrawn')
        AND (k.owner_id = $1 OR k.pic_id = $1 OR EXISTS (SELECT 1 FROM contract_obligations o WHERE o.contract_id = k.id AND o.status = 'open' AND o.pic_id = $1))
      ORDER BY k.number`,
    [userId],
  );
  for (const k of rows) {
    const summary = needsText(k.number, k.owner, k.pic);
    const handlers = (await handleHolders(c, k.categoryId)).filter((h) => h !== userId);
    if (handlers.length === 0) {
      await notifyAdmins(c, { kind: 'contract_needs_person', summary, link: `#/contracts/${k.id}`, now, urgent: true, except: userId });
      continue;
    }
    const emails = new Map(
      (await c.query<{ id: string; email: string | null }>(`SELECT id, email FROM users WHERE id = ANY($1::uuid[])`, [handlers])).rows.map((r) => [r.id, r.email]),
    );
    for (const h of handlers) {
      await writeContractNotice(c, { userId: h, kind: 'contract_reminder', urgent: false, summary, contractId: k.id, obligationId: null }, now);
      const email = emails.get(h);
      if (!email) continue;
      await writeOutbox(c, {
        toUserId: h,
        toAddress: email,
        subject: summary,
        body: `${summary}

${appUrl}/#/contracts/${k.id}`,
        kind: 'contract_needs_person',
        projectId: null,
        initiatedBy: 'system',
        relevance: { kind: 'none', scope: 'account' },
        now,
      });
    }
  }
}
