/**
 * The leadership a parent project shares with its sub-projects (D144, spec §5 and §9). The parent's Project Manager,
 * Owner, Sponsors and Deputies hold real memberships in every sub-project, each a copy (`from_parent`) of the parent
 * membership it follows. Copies are written and changed only from the parent, for every sub-project in the parent's
 * transaction, so access is never half-changed. A sub-project's own roles are its Deputies and Members; one local
 * Deputy may be marked as its lead by the parent's Project Manager.
 */
import { ConflictException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { writeAudit } from '../audit/audit';
import { endDelegation } from '../changes/closure';
import { UUID, uuidv7 } from '../common/uuid7';
import { endRecordDelegation } from '../history/delegation';
import { type SharingPriority, queueProjectSharing } from '../outputs/sharing-queue';
import { requeueRefused } from '../shared-items/fan-out';
import type { ProjectContext } from './access.service';
import { type MembershipRow, type ProjectRole, isHeld, membershipState, separationCheck, todayUtc8 } from './membership';

/** The parent's memberships every sub-project shares. */
export const LEADERSHIP_ROLES: readonly ProjectRole[] = ['pm', 'owner', 'sponsor', 'deputy_pm'];

export const MANAGED_FROM_PARENT = 'This role comes from the parent project. Change it on the parent project, and every sub-project follows.';
export const NO_MEMBERS_ON_PARENT = 'A parent project has no Members; invite them to a sub-project.';
export const LEADERSHIP_ON_PARENT = "A sub-project's Project Manager, Owner and Sponsors are the parent project's. Appoint them on the parent project.";
export const HELD_IN_SUB_PROJECT = 'That person already holds this role in a sub-project. End that role there first, then appoint them on the parent project.';
/** Separation of roles holds in each sub-project, counting the shared leadership (spec §5). */
export const SEPARATION_IN_SUB_PROJECT = (count: number): string =>
  `With seven or more people in a sub-project, its Project Manager, Owner and Sponsors must be different people. ` +
  `This change would break that in ${count === 1 ? 'one sub-project' : `${count} sub-projects`}.`;
export const LEAD_BY_PARENT_PM = "Only the parent project's Project Manager marks a sub-project's lead.";
export const LEAD_NOT_LOCAL_DEPUTY = 'The lead must be a Deputy Project Manager invited to this sub-project, with an Active role.';

/** The history reason of the copies a new sub-project starts with. */
export const SHARED_AT_CREATION = 'Shared from the parent project when this sub-project was created';

interface Copied {
  id: string;
  projectId: string;
  fromParent: string | null;
  userId: string;
  role: ProjectRole;
  startsOn: string;
  expiresOn: string | null;
  revokedAt: Date | null;
  heldAt: Date | null;
  heldBy: string | null;
  holdReason: string | null;
  restoredAt: Date | null;
  restoredBy: string | null;
  restoreReason: string | null;
}

const COLUMNS = `id, project_id AS "projectId", from_parent AS "fromParent", user_id AS "userId", role,
  to_char(starts_on, 'YYYY-MM-DD') AS "startsOn", to_char(expires_on, 'YYYY-MM-DD') AS "expiresOn", revoked_at AS "revokedAt",
  held_at AS "heldAt", held_by AS "heldBy", hold_reason AS "holdReason", restored_at AS "restoredAt", restored_by AS "restoredBy",
  restore_reason AS "restoreReason"`;

const sameInstant = (a: Date | null, b: Date | null) => (a === null ? b === null : b !== null && a.getTime() === b.getTime());

/** A role a project may not give itself: Members on a parent, and the shared leadership roles inside a sub-project. */
export function refuseRoleHere(ctx: ProjectContext, role: ProjectRole): void {
  if (ctx.project.isParent === true && role === 'member') throw new ConflictException(NO_MEMBERS_ON_PARENT);
  if (ctx.parentId && (role === 'pm' || role === 'owner' || role === 'sponsor')) throw new ConflictException(LEADERSHIP_ON_PARENT);
}

/** A sub-project's copy of a parent membership is changed only from the parent. */
export function refuseManagedFromParent(row: { fromParent?: string | null }): void {
  if (row.fromParent) throw new ConflictException(MANAGED_FROM_PARENT);
}

/**
 * Who leads a sub-project now (spec §11): its marked lead while that Deputy is Active, otherwise the parent's Project
 * Manager (through the copy of the parent's PM membership). Null for a project that is not a sub-project.
 */
export function effectiveLead(ctx: ProjectContext): string | null {
  if (!ctx.parentId) return null;
  if (ctx.leadUserId) return ctx.leadUserId;
  return ctx.rows.find((r) => r.role === 'pm' && r.fromParent && membershipState(r, ctx.today) === 'active')?.userId ?? null;
}

/** A sub-project's lead as the project page shows it: who, and whether marked (else the parent's PM stands in). */
export function subProjectLead(ctx: ProjectContext): { userId: string; displayName: string; marked: boolean } | null {
  const userId = effectiveLead(ctx);
  if (userId === null) return null;
  const displayName = ctx.rows.find((r) => r.userId === userId)?.displayName ?? '';
  return { userId, displayName, marked: userId === ctx.leadUserId };
}

/**
 * Locks a parent's sub-projects, in id order, after the parent's own row (which the caller holds): the lock order of
 * every rule that takes both. Taking a row lock it already holds again is a no-op, so callers need not track it.
 */
export async function lockSubProjects(c: PoolClient, parentId: string): Promise<string[]> {
  return (await c.query<{ id: string }>(`SELECT id FROM projects WHERE parent_id = $1 ORDER BY id FOR UPDATE`, [parentId])).rows.map((r) => r.id);
}

/**
 * A membership change inside a sub-project first takes its parent's row (shared), before the sub-project's own, so
 * it is ordered with the parent's leadership changes, which lock the parent and then each sub-project (D144). No-op
 * for a project without a parent, and for an id that is not a project.
 */
export async function lockParentFirst(c: PoolClient, projectId: string): Promise<void> {
  if (!UUID.test(projectId)) return;
  await c.query(
    `SELECT p.id FROM projects p WHERE p.id = (SELECT s.parent_id FROM projects s WHERE s.id = $1::uuid) FOR SHARE`,
    [projectId],
  );
}

/**
 * Separation of roles in each sub-project (spec §5), for a change of the parent's memberships: each sub-project's own
 * memberships together with the parent's leadership as it would be afterwards. Refuses, naming how many sub-projects it
 * would block, when any sub-project that keeps the rule today would break it. No-op for a project that is not a parent.
 * The caller holds the parent's row lock. Each sub-project's row is locked before its people are read, so a change
 * under way inside one (a seventh person joining) finishes first and is counted; the sync that follows keeps the locks.
 */
export async function checkSubProjectsAfter(c: PoolClient, ctx: ProjectContext, after: MembershipRow[]): Promise<void> {
  if (ctx.project.isParent !== true) return;
  await lockSubProjects(c, ctx.project.id);
  const { rows } = await c.query<MembershipRow & { projectId: string }>(
    `SELECT m.project_id AS "projectId", m.user_id AS "userId", m.role, to_char(m.starts_on, 'YYYY-MM-DD') AS "startsOn",
            to_char(m.expires_on, 'YYYY-MM-DD') AS "expiresOn", m.revoked_at AS "revokedAt", m.held_at AS "heldAt", m.restored_at AS "restoredAt"
       FROM memberships m JOIN projects s ON s.id = m.project_id
      WHERE s.parent_id = $1 AND m.from_parent IS NULL`,
    [ctx.project.id],
  );
  const leadership = (list: MembershipRow[]) => list.filter((r) => LEADERSHIP_ROLES.includes(r.role));
  const before = leadership(ctx.rows);
  const next = leadership(after);
  const bySub = new Map<string, MembershipRow[]>();
  for (const r of rows) bySub.set(r.projectId, [...(bySub.get(r.projectId) ?? []), r]);
  let blocked = 0;
  for (const own of bySub.values()) {
    if (separationCheck([...own, ...before], ctx.today).ok && !separationCheck([...own, ...next], ctx.today).ok) blocked++;
  }
  if (blocked > 0) throw new ConflictException(SEPARATION_IN_SUB_PROJECT(blocked));
}

/**
 * Makes every sub-project's copies match the parent's leadership memberships (Project Manager, Owner, Sponsors and
 * Deputies): a copy for each current one (the same person, role, dates and hold), the copy's dates and hold kept equal,
 * and a copy revoked when its parent membership is. Each change is in that sub-project's membership history with
 * `reason`. Runs inside the caller's transaction, which holds the parent's row lock; each sub-project's row is locked
 * here in id order after it (the lock order every parent rule uses), so a sub-project mid-change finishes first and
 * none keeps a removed leader.
 */
export async function syncLeadership(c: PoolClient, parentId: string, actorId: string, reason: string, at: Date): Promise<void> {
  const subs = await lockSubProjects(c, parentId);
  if (subs.length === 0) return;
  const today = todayUtc8(at);
  const leaders = (
    await c.query<Copied>(`SELECT ${COLUMNS} FROM memberships WHERE project_id = $1 AND role = ANY($2::text[]) ORDER BY starts_on, id`, [parentId, LEADERSHIP_ROLES])
  ).rows;
  const inSubs = (await c.query<Copied>(`SELECT ${COLUMNS} FROM memberships WHERE project_id = ANY($1::uuid[])`, [subs])).rows;
  const changed = new Map<string, SharingPriority>();
  const mark = (sub: string, priority: SharingPriority) => {
    if (changed.get(sub) !== 'urgent') changed.set(sub, priority);
  };
  const event = (membershipId: string, kind: string, prev: { startsOn: string; expiresOn: string | null } | null, next: { startsOn: string; expiresOn: string | null } | null) =>
    c.query(
      `INSERT INTO membership_events (id, membership_id, kind, previous_starts_on, previous_expires_on, new_starts_on, new_expires_on, actor_id, reason, at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [uuidv7(at.getTime()), membershipId, kind, prev?.startsOn ?? null, prev?.expiresOn ?? null, next?.startsOn ?? null, next?.expiresOn ?? null, actorId, reason, at],
    );
  let changes = 0;
  for (const sub of subs) {
    for (const p of leaders) {
      const copy = inSubs.find((m) => m.projectId === sub && m.fromParent === p.id);
      if (!copy) {
        // Only a current membership is shared: one already revoked or ended never reaches a sub-project.
        if (p.revokedAt || membershipState(p, today) === 'expired') continue;
        if (inSubs.some((m) => m.projectId === sub && m.fromParent === null && !m.revokedAt && m.userId === p.userId && m.role === p.role)) {
          throw new ConflictException(HELD_IN_SUB_PROJECT);
        }
        const id = uuidv7(at.getTime());
        await c.query(
          `INSERT INTO memberships (id, project_id, user_id, role, starts_on, expires_on, from_parent, held_at, held_by, hold_reason, restored_at, restored_by, restore_reason)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
          [id, sub, p.userId, p.role, p.startsOn, p.expiresOn, p.id, p.heldAt, p.heldBy, p.holdReason, p.restoredAt, p.restoredBy, p.restoreReason],
        );
        await event(id, 'appointed', null, p);
        // A new Project Manager ends any permission the previous one was given to close or delete (as on any project).
        if (p.role === 'pm') {
          await endDelegation(c, sub, actorId, at, 'pm_changed');
          await endRecordDelegation(c, sub, actorId, at, 'pm_changed');
        }
        mark(sub, 'normal');
        changes++;
        continue;
      }
      if (copy.revokedAt) continue;
      if (p.revokedAt) {
        await c.query(`UPDATE memberships SET revoked_at = $2, revoked_by = $3, revoke_reason = $4 WHERE id = $1`, [copy.id, at, actorId, reason]);
        await event(copy.id, 'revoked', copy, null);
        mark(sub, 'urgent');
        changes++;
        continue;
      }
      if (copy.startsOn !== p.startsOn || copy.expiresOn !== p.expiresOn) {
        await c.query(`UPDATE memberships SET starts_on = $2, expires_on = $3 WHERE id = $1`, [copy.id, p.startsOn, p.expiresOn]);
        const extended = copy.startsOn === p.startsOn && copy.expiresOn !== null && (p.expiresOn === null || p.expiresOn > copy.expiresOn);
        await event(copy.id, extended ? 'extended' : 'dates_changed', copy, p);
        mark(sub, extended ? 'normal' : 'urgent');
        changes++;
      }
      if (!sameInstant(copy.heldAt, p.heldAt) || !sameInstant(copy.restoredAt, p.restoredAt)) {
        await c.query(
          `UPDATE memberships SET held_at = $2, held_by = $3, hold_reason = $4, restored_at = $5, restored_by = $6, restore_reason = $7 WHERE id = $1`,
          [copy.id, p.heldAt, p.heldBy, p.holdReason, p.restoredAt, p.restoredBy, p.restoreReason],
        );
        const held = isHeld(p);
        if (held !== isHeld(copy)) {
          await event(copy.id, held ? 'held' : 'restored', held ? copy : null, null);
          mark(sub, held ? 'urgent' : 'normal');
          changes++;
        }
      }
    }
  }
  // SharePoint follows each sub-project's people (spec 5.5), as for any membership change.
  for (const [sub, priority] of changed) await queueProjectSharing(c, sub, priority);
  // A sub-project whose people changed tries again what it refused of the parent's shared items.
  await requeueRefused(c, [...changed.keys()], at);
  if (changes > 0) {
    await writeAudit(c, {
      at,
      action: 'membership.shared',
      actorUserId: actorId,
      subjectType: 'project',
      subjectId: parentId,
      detail: { subProjects: changed.size, changes },
    });
  }
}
