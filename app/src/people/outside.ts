import { ForbiddenException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';

export const OUTSIDE_MEMBERS_ONLY_MEMBERS = 'Outside members can only be Members.';

/** True when the address's domain is a live (not removed) approved domain of the organisation. */
export async function isOrganisationAddress(db: Pool | PoolClient, email: string): Promise<boolean> {
  const domain = email.slice(email.lastIndexOf('@') + 1).toLowerCase();
  const { rowCount } = await db.query(`SELECT 1 FROM eligible_domains WHERE domain = $1 AND removed_at IS NULL`, [domain]);
  return (rowCount ?? 0) > 0;
}

/** The mark for an account made now for an invitation (spec 4.1): fixed at creation, never recomputed. */
export async function outsideForNewAccount(db: Pool | PoolClient, email: string): Promise<boolean> {
  return !(await isOrganisationAddress(db, email));
}

/** Refuses any appointment other than Member for an outside member. */
export async function assertNotOutside(db: Pool | PoolClient, userId: string): Promise<void> {
  const { rows } = await db.query<{ outside: boolean }>(`SELECT outside FROM users WHERE id = $1`, [userId]);
  if (rows[0]?.outside) throw new ForbiddenException(OUTSIDE_MEMBERS_ONLY_MEMBERS);
}
