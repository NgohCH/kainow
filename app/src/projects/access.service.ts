import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { CLOCK, type AuthUser, type Clock } from '../auth/tokens';
import { UUID } from '../common/uuid7';
import { PG_POOL } from '../db/database.module';
import { type MembershipRow, type ProjectRole, effectiveRoles, membershipState, requiredRolesCheck, todayUtc8 } from './membership';
import { type GrantKind, type GrantRow, grantGivesAccess } from './grants';
import { GRANT_ACTIONS, GRANT_READ_ONLY, PROJECT_MATRIX, type ProjectAction, type ProjectStatus, decide } from './matrix';

export const NOT_FOUND = 'Project not found';

export interface MembershipRecord extends MembershipRow {
  id: string;
  holdReason?: string | null;
  displayName: string;
  email: string;
  /** A sub-project's copy of this parent membership (D144): changed only from the parent. Absent or null for a local one. */
  fromParent?: string | null;
  /** The sub-project lead (D144). Absent means false. */
  isLead?: boolean;
}

/** What a person may know about one project right now. */
export interface ProjectContext {
  /** `isParent`: a parent of sub-projects (D144); absent where a context is built by hand, which means false. */
  project: { id: string; status: ProjectStatus; createdOn: string; isParent?: boolean };
  roles: ProjectRole[];
  isAdmin: boolean;
  rows: MembershipRecord[];
  today: string;
  /** An Active project whose required roles are not all Active today. */
  missingAccountability: boolean;
  missingRoles: string[];
  /** A membership in this project is On Hold and needs investigating. */
  onHold: boolean;
  /** Every Audit/Oversight grant recorded for this project. */
  grants: GrantRow[];
  /** This person's grants that give read-only access right now. */
  grantKinds: GrantKind[];
  /** Who is asking. */
  viewerId: string;
  /**
   * This person holds a grant giving access right now that includes Inspect Deleted Content (history spec 4.7). Roles
   * never give it: only the grant does. Absent where a context is built by hand, which means false.
   */
  inspectDeleted?: boolean;
  /** The parent of a sub-project (D144), or null. Absent where a context is built by hand, which means none. */
  parentId?: string | null;
  /** A sub-project's marked lead, while that Deputy's membership is Active; `effectiveLead` falls back to the parent's PM. */
  leadUserId?: string | null;
  /**
   * On a parent (D144): the sub-projects through which this person reaches it, when their only link to the parent is an
   * Active membership in one of its sub-projects (then `roles` is empty). Such a context allows CHILD_MEMBER_ACTIONS only.
   * Empty otherwise; absent where a context is built by hand.
   */
  childMemberOf?: string[];
  /**
   * Those of `childMemberOf` that are open (Draft, Planned or Active): their Members read the parent's announcements
   * space and reply in it (spec §10). A Deferred or Closed (so also an archived) sub-project's Members do not.
   */
  openChildMemberOf?: string[];
}

/** All a sub-project's Member may do on its parent (D144, spec §5): read its name and its announcements, and reply. */
export const CHILD_MEMBER_ACTIONS: readonly ProjectAction[] = ['parent.view', 'announcement.read', 'announcement.reply'];

/**
 * Whether the person can read the project's content now: an Active role or a grant giving access (the rule search
 * uses). The Administrator role alone does not count: it admits project details, never content.
 */
export const canReadContent = (ctx: ProjectContext | null): ctx is ProjectContext => !!ctx && (ctx.roles.length > 0 || ctx.grantKinds.length > 0);

/** The Administrator, the Owner and Sponsors record, decide and manage Audit/Oversight grants. */
export function managesGrants(ctx: ProjectContext): boolean {
  return ctx.isAdmin || ctx.roles.some((r) => r === 'owner' || r === 'sponsor');
}

/** People who manage roles here (or the Administrator) see holds and their reasons. */
export function managesRoles(ctx: ProjectContext): boolean {
  return ctx.isAdmin || ctx.roles.some((r) => r === 'pm' || r === 'owner' || r === 'sponsor');
}

/**
 * A project context from rows already loaded (memberships with their people, ordered by start and id; grants ordered
 * by request time and id): the one rule `ProjectAccess.load` applies, for callers that load many projects at once.
 */
export function buildProjectContext(input: {
  project: ProjectContext['project'];
  rows: MembershipRecord[];
  grants: GrantRow[];
  user: AuthUser;
  today: string;
  parentId?: string | null;
  /** On a parent: this person's memberships in its sub-projects (any state), each with its sub-project and its status. */
  subProjectRows?: Array<MembershipRow & { projectId: string; projectStatus?: ProjectStatus }>;
}): ProjectContext {
  const { project, rows, grants, user, today } = input;
  const roles = effectiveRoles(rows, user.id, today);
  const required = requiredRolesCheck(rows, today, 'active', { parent: project.isParent === true });
  const missing = project.status === 'active' && !required.ok;
  const mine = grants.filter((g) => g.userId === user.id && grantGivesAccess(g, today, rows));
  return {
    project,
    roles,
    isAdmin: user.role === 'enterprise_administrator',
    rows,
    today,
    missingAccountability: missing,
    missingRoles: missing ? required.missing : [],
    onHold: rows.some((r) => membershipState(r, today) === 'on_hold'),
    grants,
    viewerId: user.id,
    grantKinds: [...new Set(mine.map((g) => g.kind))],
    inspectDeleted: mine.some((g) => g.inspectDeleted === true),
    parentId: input.parentId ?? null,
    leadUserId: rows.find((r) => r.isLead === true && membershipState(r, today) === 'active')?.userId ?? null,
    // Only when the person holds no role on the parent itself: the shared leadership acts through its own roles.
    childMemberOf: project.isParent === true && roles.length === 0 ? reachedThrough(input.subProjectRows ?? [], user.id, today) : [],
    openChildMemberOf:
      project.isParent === true && roles.length === 0
        ? reachedThrough((input.subProjectRows ?? []).filter((r) => OPEN_SUB_PROJECT.includes(r.projectStatus as ProjectStatus)), user.id, today)
        : [],
  };
}

/** The sub-project states whose Members read their parent's announcements (spec §10). */
export const OPEN_SUB_PROJECT: readonly ProjectStatus[] = ['draft', 'planned', 'active'];

/** The sub-projects in which this person holds an Active role today, by id. */
function reachedThrough(rows: Array<MembershipRow & { projectId: string }>, userId: string, today: string): string[] {
  const ids = new Set(rows.filter((r) => r.userId === userId && membershipState(r, today) === 'active').map((r) => r.projectId));
  return [...ids].sort();
}

/** A person whose only link to this parent is a sub-project membership: they may know its name and nothing else. */
export const reachesOnlyAsChildMember = (ctx: ProjectContext): boolean =>
  ctx.roles.length === 0 && ctx.grantKinds.length === 0 && (ctx.childMemberOf?.length ?? 0) > 0;

/** The SELECT of one person's memberships in the sub-projects of the given parents (`$1` parent ids, `$2` the person). */
export const SUB_PROJECT_ROWS_SQL = `SELECT s.parent_id AS "parentId", m.project_id AS "projectId", s.status AS "projectStatus", m.user_id AS "userId", m.role,
              to_char(m.starts_on, 'YYYY-MM-DD') AS "startsOn", to_char(m.expires_on, 'YYYY-MM-DD') AS "expiresOn",
              m.revoked_at AS "revokedAt", m.held_at AS "heldAt", m.restored_at AS "restoredAt"
         FROM memberships m JOIN projects s ON s.id = m.project_id
        WHERE s.parent_id = ANY($1::uuid[]) AND m.user_id = $2 AND m.revoked_at IS NULL`;

/** The SELECT list of a membership row as `MembershipRecord` (`m` memberships, `u` users). */
export const MEMBERSHIP_RECORD_COLUMNS = `m.id, m.user_id AS "userId", m.role, to_char(m.starts_on, 'YYYY-MM-DD') AS "startsOn",
              to_char(m.expires_on, 'YYYY-MM-DD') AS "expiresOn", m.revoked_at AS "revokedAt",
              m.held_at AS "heldAt", m.restored_at AS "restoredAt", m.hold_reason AS "holdReason",
              m.from_parent AS "fromParent", m.is_lead AS "isLead",
              u.display_name AS "displayName", u.email`;

type Db = Pool | PoolClient;

/**
 * The one place project access is decided: memberships Active today give roles, and the matrix says what
 * each role may do in each project status. A person with no role sees nothing of a project (404).
 */
@Injectable()
export class ProjectAccess {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CLOCK) private readonly now: Clock,
  ) {}

  today(): string {
    return todayUtc8(this.now());
  }

  /** Loads a project and its memberships. `lock` takes the project row for the rest of the transaction. */
  async load(projectId: string, user: AuthUser, db: Db = this.pool, lock = false): Promise<ProjectContext | null> {
    if (!UUID.test(projectId)) return null;
    const p = await db.query(
      `SELECT id, status, to_char(created_at AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD') AS "createdOn", is_parent AS "isParent",
              parent_id AS "parentId"
         FROM projects WHERE id = $1 ${lock ? 'FOR UPDATE' : ''}`,
      [projectId],
    );
    if (!p.rows[0]) return null;
    const m = await db.query(
      `SELECT ${MEMBERSHIP_RECORD_COLUMNS}
         FROM memberships m JOIN users u ON u.id = m.user_id
        WHERE m.project_id = $1 ORDER BY m.starts_on, m.id`,
      [projectId],
    );
    const rows = m.rows as MembershipRecord[];
    const parentId = p.rows[0].parentId as string | null;
    // A grant on the parent covers each of its sub-projects (D144); one on a sub-project covers that one only.
    const grants = (
      await db.query(
        `SELECT id, user_id AS "userId", kind, to_char(starts_on, 'YYYY-MM-DD') AS "startsOn", to_char(expires_on, 'YYYY-MM-DD') AS "expiresOn",
                requested_by AS "requestedBy", decision, suspended_at AS "suspendedAt", revoked_at AS "revokedAt",
                inspect_deleted AS "inspectDeleted"
           FROM access_grants WHERE project_id = $1 OR project_id = $2 ORDER BY requested_at, id`,
        [projectId, parentId],
      )
    ).rows as GrantRow[];
    const project = { id: p.rows[0].id, status: p.rows[0].status as ProjectStatus, createdOn: p.rows[0].createdOn, isParent: p.rows[0].isParent as boolean };
    const today = this.today();
    // A parent's sub-project Members reach it through a narrow context (D144); read only when there is no role here.
    const subProjectRows =
      project.isParent && effectiveRoles(rows, user.id, today).length === 0
        ? ((await db.query(SUB_PROJECT_ROWS_SQL, [[projectId], user.id])).rows as Array<MembershipRow & { projectId: string; projectStatus: ProjectStatus }>)
        : [];
    return buildProjectContext({ project, rows, grants, user, today, parentId, subProjectRows });
  }

  /** A participant, or an administrator (who may manage appointments and see the details, never content). */
  async context(user: AuthUser, projectId: string, db: Db = this.pool, lock = false): Promise<ProjectContext> {
    return this.admit(await this.load(projectId, user, db, lock));
  }

  /** The rule of `context` on a context already loaded: a participant, a grant holder or the Administrator, else 404. */
  admit(ctx: ProjectContext | null): ProjectContext {
    if (!ctx || (ctx.roles.length === 0 && !ctx.isAdmin && ctx.grantKinds.length === 0)) throw new NotFoundException(NOT_FOUND);
    return ctx;
  }

  /** Allowed by the matrix for this person in this project now, or 404 (not a participant) / 403 (with the reason). */
  async authorize(user: AuthUser, action: ProjectAction, projectId: string, db: Db = this.pool, lock = false): Promise<ProjectContext> {
    return this.allow(await this.load(projectId, user, db, lock), action);
  }

  /** The rule of `authorize` on a context already loaded. */
  allow(ctx: ProjectContext | null, action: ProjectAction): ProjectContext {
    if (!ctx) throw new NotFoundException(NOT_FOUND);
    if (ctx.roles.length === 0) {
      // A sub-project's Member on its parent (D144): the parent's name and its announcements, nothing more.
      if ((ctx.childMemberOf?.length ?? 0) > 0 && CHILD_MEMBER_ACTIONS.includes(action)) {
        const row = PROJECT_MATRIX[action];
        if (!row.states.includes(ctx.project.status)) throw new ForbiddenException(row.refusal);
        return ctx;
      }
      // A grant holder may read, nothing more; anyone else sees nothing of the project.
      if (ctx.grantKinds.length === 0) throw new NotFoundException(NOT_FOUND);
      if (!GRANT_ACTIONS.includes(action)) throw new ForbiddenException(GRANT_READ_ONLY);
      // A grant reaches only the states the action allows (asking the AI is not open in a Deferred or Closed project).
      const row = PROJECT_MATRIX[action];
      if (!row.states.includes(ctx.project.status)) throw new ForbiddenException(row.refusal);
      return ctx;
    }
    const verdict = decide({ action, roles: ctx.roles, status: ctx.project.status });
    if (!verdict.allowed) throw new ForbiddenException(verdict.reason);
    return ctx;
  }

  /**
   * Candidate projects for this person: a membership or an approved grant covering today (a parent's grant also
   * covers its sub-projects), and the parent of a sub-project they belong to (D144). Holds and suspensions are checked
   * by the caller through load(), which applies the full rules; a caller that lists content keeps only contexts that
   * pass `canReadContent`, which a sub-project's Member never does on the parent.
   */
  async visibleProjectIds(userId: string, db: Db = this.pool): Promise<string[]> {
    const { rows } = await db.query(
      `SELECT m.project_id AS id FROM memberships m
        WHERE m.user_id = $1 AND m.revoked_at IS NULL AND m.starts_on <= $2::date AND (m.expires_on IS NULL OR m.expires_on >= $2::date)
       UNION
       SELECT s.parent_id FROM memberships m JOIN projects s ON s.id = m.project_id
        WHERE m.user_id = $1 AND s.parent_id IS NOT NULL AND m.revoked_at IS NULL AND m.starts_on <= $2::date
          AND (m.expires_on IS NULL OR m.expires_on >= $2::date)
       UNION
       SELECT p.id FROM access_grants g JOIN projects p ON p.id = g.project_id OR p.parent_id = g.project_id
        WHERE g.user_id = $1 AND g.decision = 'approved' AND g.revoked_at IS NULL AND g.suspended_at IS NULL
          AND g.starts_on <= $2::date AND g.expires_on >= $2::date`,
      [userId, this.today()],
    );
    return rows.map((r) => r.id);
  }

  /** The project a note belongs to; notes from before projects belong to none and are not found. */
  async projectOfSource(sourceId: string, db: Db = this.pool): Promise<string> {
    if (!UUID.test(sourceId)) throw new NotFoundException();
    const { rows } = await db.query(`SELECT project_id FROM sources WHERE id = $1`, [sourceId]);
    if (!rows[0]?.project_id) throw new NotFoundException();
    return rows[0].project_id;
  }

  /** The project an extraction run belongs to, through its note. */
  async projectOfRun(runId: string, db: Db = this.pool): Promise<string> {
    if (!UUID.test(runId)) throw new NotFoundException();
    const { rows } = await db.query(
      `SELECT s.project_id FROM extraction_runs r JOIN source_versions v ON v.id = r.source_version_id JOIN sources s ON s.id = v.source_id
        WHERE r.id = $1`,
      [runId],
    );
    if (!rows[0]?.project_id) throw new NotFoundException();
    return rows[0].project_id;
  }

  /** Membership state of a row today (for display). */
  stateOf(row: MembershipRow): ReturnType<typeof membershipState> {
    return membershipState(row, this.today());
  }
}
