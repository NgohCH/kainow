import { BadRequestException } from '@nestjs/common';
import { UUID } from '../common/uuid7';
import { type ProjectContext, canReadContent } from '../projects/access.service';
import { activeMembershipSql, grantGivesAccessSql, holdsActiveRoleSql } from '../projects/access-sql';
import type { ProjectRole } from '../projects/membership';

/**
 * `parent_wide`: a thread in a parent's announcements space (D144, spec §10), read by the parent's leadership (and its
 * grant holders, as any Project-wide thread) and by every Active Member of every open sub-project. Never chosen by a
 * person: every thread on a parent has it, and nothing else does.
 */
export type AudienceMode = 'project' | 'restricted' | 'parent_wide';

export interface AudienceRow {
  id: string;
  projectId: string | null;
  mode: AudienceMode;
  namedUserIds: string[];
}

/** A change a person asks for: Project-wide or Restricted (a `parent_wide` audience is never chosen). */
export interface AudienceChange {
  mode: Exclude<AudienceMode, 'parent_wide'>;
  namedUserIds: string[];
}

export interface Person {
  id: string;
  displayName: string;
  /** Set where the response is built from SQL carrying the mark (person-sql.ts); absent in places that only name a person to the server. */
  outside?: boolean;
  outsideDomain?: string | null;
}

/** Who sees a Restricted source through their role alone (spec 6.1). */
export const RESTRICTED_ROLES: readonly ProjectRole[] = ['pm', 'deputy_pm', 'owner', 'sponsor'];

/**
 * Whether the person is in the audience. `ctx.roles` holds only Active memberships and `grantKinds` only
 * grants giving access today, so validity of a membership or grant is already applied. An Administrator
 * with no role or grant is never in an audience.
 */
export function inAudience(ctx: ProjectContext, a: AudienceRow): boolean {
  if (a.projectId !== ctx.project.id) return false;
  if (a.mode === 'parent_wide') return (ctx.openChildMemberOf?.length ?? 0) > 0 || canReadContent(ctx);
  if (!canReadContent(ctx)) return false;
  if (a.mode === 'project') return true;
  return ctx.roles.some((r) => RESTRICTED_ROLES.includes(r)) || a.namedUserIds.includes(ctx.viewerId);
}

/**
 * The SQL twin of `inAudience`: a boolean expression over the audience row `audienceAlias`. The caller must
 * already have established that the person can read the project (a valid role or grant), except for a `parent_wide`
 * audience, which this decides in full (a sub-project's Member holds no role on the parent). The role test mirrors
 * `membershipState(...) === 'active'`: not revoked, not past its expiry day, not held, already started.
 * `userParam` and `todayParam` are placeholders such as `$1` and `$2` (a uuid and a UTC+8 'YYYY-MM-DD').
 */
export function audienceVisibleSql(audienceAlias: string, userParam: string, todayParam: string): string {
  const a = audienceAlias;
  return `(${a}.mode = 'project'
    OR EXISTS (SELECT 1 FROM audience_members am WHERE am.audience_id = ${a}.id AND am.user_id = ${userParam}::uuid)
    OR ${activeManagerSql(`${a}.project_id`, userParam, todayParam)}
    OR (${a}.mode = 'parent_wide' AND ${parentWideReaderSql(`${a}.project_id`, userParam, todayParam)}))`;
}

/** The roles of the shared leadership on a parent (D144; LEADERSHIP_ROLES in shared-leadership.ts): they read every reply. */
const LEADERSHIP_ROLES: readonly ProjectRole[] = ['pm', 'deputy_pm', 'owner', 'sponsor'];
/** Every project role: any of them, Active, makes a person one of a project's people. */
const ANY_ROLE: readonly ProjectRole[] = ['pm', 'deputy_pm', 'owner', 'sponsor', 'member'];

/**
 * SQL: the person reads the announcements space of the parent `parentExpr` today (the `parent_wide` rule of `inAudience`):
 * an Active role on the parent (its leadership), a grant on it giving access, or an Active membership in one of its open
 * sub-projects.
 */
function parentWideReaderSql(parentExpr: string, userParam: string, todayParam: string): string {
  return `(${holdsActiveRoleSql(parentExpr, userParam, todayParam, ANY_ROLE, 'pwr')}
    OR ${grantGivesAccessSql(parentExpr, userParam, todayParam)}
    OR EXISTS (SELECT 1 FROM projects pws JOIN memberships pwm ON pwm.project_id = pws.id
                WHERE pws.parent_id = ${parentExpr} AND pws.status IN ('draft', 'planned', 'active') AND pwm.user_id = ${userParam}::uuid
                  AND ${activeMembershipSql('pwm', todayParam)}))`;
}

/** SQL: the person is the shared leadership of the project `parentExpr` today (an Active PM, Deputy, Owner or Sponsor role). */
export function parentLeadershipSql(parentExpr: string, userParam: string, todayParam: string): string {
  return holdsActiveRoleSql(parentExpr, userParam, todayParam, LEADERSHIP_ROLES, 'rsl');
}

/**
 * The one reply-scope rule (D144, spec §10), as SQL over the message row `m` of a thread in the project `projectExpr`:
 * a message with no scope (the leadership's posts, and every message outside a parent's announcements space) follows
 * its thread's audience alone; a message with a scope (a sub-project Member's reply, and any answer to it) is read only by
 * the parent's leadership and by that sub-project's Active Members. An Audit or Oversight grant never widens it. Every
 * reader of messages applies it: the thread view and its counts, search, AI material and passages, the deleted list.
 */
export function replyScopeVisibleSql(m: string, projectExpr: string, userParam: string, todayParam: string): string {
  return `(${m}.reply_scope_project_id IS NULL
    OR ${parentLeadershipSql(projectExpr, userParam, todayParam)}
    OR ${holdsActiveRoleSql(`${m}.reply_scope_project_id`, userParam, todayParam, ANY_ROLE, 'rsm')})`;
}

/**
 * SQL: the message row `m` is one every reader of its thread reads, so no reply that stays within a sub-project (D144).
 * What a parent's space offers as a whole: an AI answer shared into the thread, and analysis (its transcript, the
 * unanalysed count, the Analyse button and its cursor).
 */
export const unscopedMessageSql = (m: string): string => `${m}.reply_scope_project_id IS NULL`;

/**
 * SQL: the number this person sees on message `m` (D144, spec §10). In a parent's announcements space (`modeExpr` is the
 * thread's audience mode) messages are numbered 1, 2, 3… among those the person may read by the reply-scope rule, so
 * no gap shows that another sub-project replied; elsewhere it is the stored `message_no` (nothing there is hidden by
 * scope). For the leadership, who read everything, the two are the same.
 */
export function viewerMessageNoSql(m: string, projectExpr: string, modeExpr: string, userParam: string, todayParam: string): string {
  return `CASE WHEN ${modeExpr} = 'parent_wide'
      THEN (SELECT count(*)::int FROM discussion_messages vno
             WHERE vno.thread_id = ${m}.thread_id AND vno.message_no <= ${m}.message_no
               AND ${replyScopeVisibleSql('vno', projectExpr, userParam, todayParam)})
      ELSE ${m}.message_no END`;
}

/** SQL: the person holds an Active role among `roleList` (default: PM, Deputy, Owner or Sponsor) on the project `projectExpr` today. */
export function activeManagerSql(projectExpr: string, userParam: string, todayParam: string, roleList: readonly ProjectRole[] = RESTRICTED_ROLES): string {
  return holdsActiveRoleSql(projectExpr, userParam, todayParam, roleList, 'rm');
}

const BAD_CHANGE = 'Choose Project-wide or Restricted, and name people only for a Restricted audience.';

/** Reads `{ mode, namedUserIds }` from a request body. Whether the named people belong to the project is checked later. */
export function parseAudienceChange(body: unknown): AudienceChange {
  const b = (body ?? {}) as Record<string, unknown>;
  if (b.mode !== 'project' && b.mode !== 'restricted') throw new BadRequestException(BAD_CHANGE);
  const raw = b.namedUserIds ?? [];
  if (!Array.isArray(raw) || raw.length > 200 || raw.some((x) => typeof x !== 'string' || !UUID.test(x))) {
    throw new BadRequestException('Name people by their account id.');
  }
  const namedUserIds = [...new Set(raw as string[])];
  if (b.mode === 'project' && namedUserIds.length > 0) throw new BadRequestException(BAD_CHANGE);
  return { mode: b.mode, namedUserIds };
}
