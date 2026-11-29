import type { Pool, PoolClient } from 'pg';
import type { AuthUser } from '../auth/tokens';
import { MEMBERSHIP_RECORD_COLUMNS, type MembershipRecord, type ProjectContext, SUB_PROJECT_ROWS_SQL, buildProjectContext } from '../projects/access.service';
import { loadArchiveStates } from '../projects/archive';
import type { GrantRow } from '../projects/grants';
import type { ProjectStatus } from '../projects/matrix';
import type { MembershipRow } from '../projects/membership';

/** Batched project loading shared by the personal dashboard and the leadership summary: a fixed number of queries however many projects. */

export function groupBy<T>(rows: T[], key: (r: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const r of rows) {
    const k = key(r);
    const list = m.get(k);
    if (list) list.push(r);
    else m.set(k, [r]);
  }
  return m;
}

/** Every candidate's context, built by the rule `ProjectAccess.load` uses, from at most four batched queries. */
export async function loadProjectContexts(pool: Pool | PoolClient, user: AuthUser, ids: string[], today: string) {
  const projects = (
    await pool.query(
      `SELECT p.id, p.name, p.status, to_char(p.created_at AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD') AS "createdOn", p.is_parent AS "isParent",
              p.parent_id AS "parentId", d.name AS "owningDepartment"
         FROM projects p JOIN departments d ON d.id = p.owning_department_id WHERE p.id = ANY($1::uuid[])`,
      [ids],
    )
  ).rows as Array<{ id: string; name: string; status: ProjectStatus; createdOn: string; isParent: boolean; parentId: string | null; owningDepartment: string }>;
  const members = groupBy(
    (
      await pool.query(
        `SELECT m.project_id AS "projectId", ${MEMBERSHIP_RECORD_COLUMNS}
           FROM memberships m JOIN users u ON u.id = m.user_id
          WHERE m.project_id = ANY($1::uuid[]) ORDER BY m.starts_on, m.id`,
        [ids],
      )
    ).rows as Array<MembershipRecord & { projectId: string }>,
    (r) => r.projectId,
  );
  const grants = groupBy(
    (
      await pool.query(
        // A parent's grants also count for each of its sub-projects (D144), as in `ProjectAccess.load`.
        `SELECT p.id AS "projectId", g.id, g.user_id AS "userId", g.kind, to_char(g.starts_on, 'YYYY-MM-DD') AS "startsOn",
                to_char(g.expires_on, 'YYYY-MM-DD') AS "expiresOn", g.requested_by AS "requestedBy", g.decision, g.suspended_at AS "suspendedAt",
                g.revoked_at AS "revokedAt", g.inspect_deleted AS "inspectDeleted"
           FROM access_grants g JOIN projects p ON p.id = g.project_id OR p.parent_id = g.project_id
          WHERE p.id = ANY($1::uuid[]) ORDER BY g.requested_at, g.id`,
        [ids],
      )
    ).rows as Array<GrantRow & { projectId: string }>,
    (r) => r.projectId,
  );
  // The person's memberships in sub-projects of the parents among them: how a sub-project's Member reaches its parent (D144).
  const parents = projects.filter((p) => p.isParent).map((p) => p.id);
  const subProjectRows = groupBy(
    parents.length === 0 ? [] : ((await pool.query(SUB_PROJECT_ROWS_SQL, [parents, user.id])).rows as Array<MembershipRow & { projectId: string; parentId: string }>),
    (r) => r.parentId,
  );
  const out = new Map<string, { ctx: ProjectContext; name: string; owningDepartment: string }>();
  for (const p of projects) {
    const strip = <T extends { projectId: string }>(rows: T[]) => rows.map(({ projectId: _p, ...rest }) => rest);
    const ctx = buildProjectContext({
      project: { id: p.id, status: p.status, createdOn: p.createdOn, isParent: p.isParent },
      rows: strip(members.get(p.id) ?? []) as MembershipRecord[],
      grants: strip(grants.get(p.id) ?? []) as GrantRow[],
      user,
      today,
      parentId: p.parentId,
      subProjectRows: subProjectRows.get(p.id) ?? [],
    });
    out.set(p.id, { ctx, name: p.name, owningDepartment: p.owningDepartment });
  }
  return out;
}

/** The archived ones among these Closed projects, by the archive rule (`loadArchiveStates`, with the family rule) and the settings in force. */
export async function archivedAmong(pool: Pool, closedIds: string[], today: string): Promise<Set<string>> {
  const states = await loadArchiveStates(pool, closedIds, today);
  return new Set(closedIds.filter((id) => states.get(id)?.archived));
}
