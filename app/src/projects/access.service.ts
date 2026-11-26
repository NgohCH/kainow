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
}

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
}): ProjectContext {
  const { project, rows, grants, user, today } = input;
  const required = requiredRolesCheck(rows, today, 'active', { parent: project.isParent === true });
  const missing = project.status === 'active' && !required.ok;
  const mine = grants.filter((g) => g.userId === user.id && grantGivesAccess(g, today, rows));
  return {
    project,
    roles: effectiveRoles(rows, user.id, today),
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
  };
}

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
    return buildProjectContext({ project, rows, grants, user, today: this.today(), parentId });
  }

  /** A participant, or an administrator (who may manage appointments and see the details, never content). */
  async context(user: AuthUser, projectId: string, db: Db = this.pool, lock = false): Promise<ProjectContext> {
    const ctx = await this.load(projectId, user, db, lock);
    if (!ctx || (ctx.roles.length === 0 && !ctx.isAdmin && ctx.grantKinds.length === 0)) throw new NotFoundException(NOT_FOUND);
    return ctx;
  }

  /** Allowed by the matrix for this person in this project now, or 404 (not a participant) / 403 (with the reason). */
  async authorize(user: AuthUser, action: ProjectAction, projectId: string, db: Db = this.pool, lock = false): Promise<ProjectContext> {
    const ctx = await this.load(projectId, user, db, lock);
    if (!ctx) throw new NotFoundException(NOT_FOUND);
    if (ctx.roles.length === 0) {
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
   * covers its sub-projects). Holds and suspensions are checked by the caller through load(), which applies the full rules.
   */
  async visibleProjectIds(userId: string, db: Db = this.pool): Promise<string[]> {
    const { rows } = await db.query(
      `SELECT m.project_id AS id FROM memberships m
        WHERE m.user_id = $1 AND m.revoked_at IS NULL AND m.starts_on <= $2::date AND (m.expires_on IS NULL OR m.expires_on >= $2::date)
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
