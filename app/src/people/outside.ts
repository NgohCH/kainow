import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { contractNo } from '../contracts/rules';

export const OUTSIDE_MEMBERS_ONLY_MEMBERS = 'External partners can only be Members.';
/** Why an admission was refused, so callers can tell the two refusals apart without reading messages. */
export class AdmissionRefused extends BadRequestException {
  constructor(readonly reason: 'outside_not_allowed' | 'outside_not_member', message: string) {
    super(message);
  }
}

export const OUTSIDE_NOT_ALLOWED = 'That address is not in an eligible organisation domain. External partners are not allowed in this organisation.';

/** True when the address's domain is a live (not removed) approved domain of the organisation. */
export async function isOrganisationAddress(db: Pool | PoolClient, email: string): Promise<boolean> {
  const domain = email.slice(email.lastIndexOf('@') + 1).toLowerCase();
  const { rowCount } = await db.query(`SELECT 1 FROM eligible_domains WHERE lower(domain) = $1 AND removed_at IS NULL`, [domain]);
  return (rowCount ?? 0) > 0;
}

/** The mark for an account made now for an invitation (spec 4.1): fixed at creation, never recomputed. */
export async function outsideForNewAccount(db: Pool | PoolClient, email: string): Promise<boolean> {
  return !(await isOrganisationAddress(db, email));
}

/**
 * Refuses any appointment other than Member for an external partner. The row is read with a share lock, so a mark change
 * to outside (which locks it and then looks for roles) cannot slip past an appointment in progress, or the reverse.
 */
export async function assertNotOutside(db: Pool | PoolClient, userId: string): Promise<void> {
  const { rows } = await db.query<{ outside: boolean }>(`SELECT outside FROM users WHERE id = $1 FOR SHARE`, [userId]);
  if (rows[0]?.outside) throw new ForbiddenException(OUTSIDE_MEMBERS_ONLY_MEMBERS);
}

/** True while the organisation allows new external partners (spec 5.1). Read on the caller's connection, so it joins its transaction. */
export async function outsideMembersAllowed(db: Pool | PoolClient): Promise<boolean> {
  const { rows } = await db.query<{ outside_members_allowed: boolean }>(`SELECT outside_members_allowed FROM sign_in_settings`);
  return rows[0]?.outside_members_allowed === true;
}

/** An existing account's mark is fixed at creation (spec 4.1) and decides, whatever the domains say now; a new address goes by its domain. */
export async function isOutsideAddress(db: Pool | PoolClient, email: string): Promise<boolean> {
  const mark = (await db.query<{ outside: boolean }>(`SELECT outside FROM users WHERE email = $1`, [email.trim().toLowerCase()])).rows[0];
  return mark ? mark.outside : !(await isOrganisationAddress(db, email));
}

/**
 * Whether this address may be admitted to a project in this role now (spec 5.2): an address on an approved domain always;
 * any other address only while the switch is On, and only as a Member. Admission is new (an invitation, its resending or
 * its acceptance); restoring or extending a membership never calls this.
 */
export async function admissionCheck(db: Pool | PoolClient, email: string, role: string): Promise<'organisation' | 'outside'> {
  if (!(await isOutsideAddress(db, email))) return 'organisation';
  if (!(await outsideMembersAllowed(db))) throw new AdmissionRefused('outside_not_allowed', OUTSIDE_NOT_ALLOWED);
  if (role !== 'member') throw new AdmissionRefused('outside_not_member', OUTSIDE_MEMBERS_ONLY_MEMBERS);
  return 'outside';
}

const ROLE_NAMES: Record<string, string> = { pm: 'Project Manager', deputy_pm: 'Deputy Project Manager', owner: 'Owner', sponsor: 'Sponsor' };

/**
 * The contract roles an external partner cannot hold (D167, D168): owner or PIC of a contract that is not Closed or
 * Withdrawn, or PIC of one of its open obligations ("owner and PIC of contract C-0142", by number only), and membership
 * of a contract access group ("member of contract access group Legal"). Counted whether the register is On or Off,
 * because turning it On would give the access back.
 */
async function contractBlockers(db: Pool | PoolClient, userId: string): Promise<string[]> {
  const out: string[] = [];
  const contracts = await db.query<{ number: number; owner: boolean; pic: boolean }>(
    `SELECT k.number, k.owner_id = $1 AS owner,
            (k.pic_id = $1 OR EXISTS (SELECT 1 FROM contract_obligations o WHERE o.contract_id = k.id AND o.status = 'open' AND o.pic_id = $1)) AS pic
       FROM contracts k
      WHERE k.status NOT IN ('closed', 'withdrawn')
        AND (k.owner_id = $1 OR k.pic_id = $1 OR EXISTS (SELECT 1 FROM contract_obligations o WHERE o.contract_id = k.id AND o.status = 'open' AND o.pic_id = $1))
      ORDER BY k.number`,
    [userId],
  );
  for (const k of contracts.rows) out.push(`${k.owner && k.pic ? 'owner and PIC' : k.owner ? 'owner' : 'PIC'} of contract ${contractNo(k.number)}`);
  const groups = await db.query<{ name: string }>(
    `SELECT g.name FROM contract_group_members m JOIN contract_groups g ON g.id = m.group_id
      WHERE m.user_id = $1 AND m.removed_at IS NULL ORDER BY lower(g.name), g.id`,
    [userId],
  );
  for (const g of groups.rows) out.push(`member of contract access group ${g.name}`);
  return out;
}

/**
 * What a person holds now that an external partner cannot (spec 4.1, 4.2), named for the refusal of a change to outside:
 * "Enterprise Administrator", "security reviewer", "storage Administrator", "resource catalogue maintainer",
 * "Deputy Project Manager in Apollo", "Audit grant in Apollo", "leadership grant", "PIC of contract C-0142",
 * "member of contract access group Legal". Anything not revoked counts, an
 * expired role or grant too, because a later date would revive it. Projects are named because only an Enterprise Administrator changes the mark.
 */
export async function outsideBlockers(db: Pool | PoolClient, userId: string): Promise<string[]> {
  const out: string[] = [];
  const u = (await db.query<{ role: string; security_reviewer: boolean }>(`SELECT role, security_reviewer FROM users WHERE id = $1`, [userId])).rows[0];
  if (u?.role === 'enterprise_administrator') out.push('Enterprise Administrator');
  if (u?.security_reviewer) out.push('security reviewer');
  if ((await db.query(`SELECT 1 FROM storage_admins WHERE user_id = $1 AND ended_at IS NULL`, [userId])).rowCount) out.push('storage Administrator');
  if ((await db.query(`SELECT 1 FROM resource_catalogue_maintainers WHERE user_id = $1`, [userId])).rowCount) out.push('resource catalogue maintainer');
  const roles = await db.query<{ role: string; name: string }>(
    `SELECT m.role, p.name FROM memberships m JOIN projects p ON p.id = m.project_id
      WHERE m.user_id = $1 AND m.role <> 'member' AND m.revoked_at IS NULL
      ORDER BY lower(p.name), p.id, m.role`,
    [userId],
  );
  for (const r of roles.rows) out.push(`${ROLE_NAMES[r.role] ?? r.role} in ${r.name}`);
  // A request not yet answered counts too: approving it would give an external partner the access.
  const grants = await db.query<{ kind: string; name: string }>(
    `SELECT g.kind, p.name FROM access_grants g JOIN projects p ON p.id = g.project_id
      WHERE g.user_id = $1 AND g.revoked_at IS NULL AND g.decision IS DISTINCT FROM 'declined'
      ORDER BY lower(p.name), p.id, g.kind`,
    [userId],
  );
  for (const g of grants.rows) out.push(`${g.kind === 'audit' ? 'Audit' : 'Oversight'} grant in ${g.name}`);
  const lead = await db.query(`SELECT 1 FROM leadership_grants WHERE user_id = $1 AND revoked_at IS NULL`, [userId]);
  if (lead.rowCount) out.push('leadership grant');
  out.push(...(await contractBlockers(db, userId)));
  return out;
}
