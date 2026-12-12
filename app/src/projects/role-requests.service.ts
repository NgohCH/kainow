import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { writeAudit } from '../audit/audit';
import { CLOCK, type AuthUser, type Clock } from '../auth/tokens';
import { readOptionalReason } from '../common/reason';
import { UUID, uuidv7 } from '../common/uuid7';
import { PG_POOL } from '../db/database.module';
import { LEADERSHIP_ON_PARENT } from './shared-leadership';
import { ProjectAccess } from './access.service';
import { membershipState } from './membership';
import {
  REQUEST_NAME_MAX, REQUEST_NOTE_MAX, ROLE_REQUEST_MESSAGES as M, type RequestedRole, type RoleRequestState,
} from './role-requests';

type Db = Pool | PoolClient;

const EMAIL = /^[^\s@]+@[^\s@][^\s@.]*\.[^\s@]+$/;
const EMAIL_MAX = 320;
const OPEN_STATUSES = ['draft', 'planned', 'active'];

/**
 * A CASE over a `project_role_requests` row aliased `alias`, giving its state (D172), computed at read time:
 * - `withdrawn`: the request was withdrawn;
 * - `met`: a membership of that role in the project was appointed (a `membership_events` 'appointed' row, which both
 *   accepting an invitation and a direct appointment write) at or after the request was raised;
 * - `invited`: an invitation for that role is waiting (status 'invited', not expired at `now`) and was issued at or after it;
 * - `waiting`: otherwise, including after a declined, revoked or expired invitation.
 *
 * `now` is the SQL placeholder (for example `'$2'`) of a timestamptz parameter the caller binds to the current instant,
 * so a test clock is honoured. The caller binds it; this helper adds no parameter of its own.
 */
export function roleRequestStateSql(alias: string, now: string): string {
  return `CASE
    WHEN ${alias}.withdrawn_at IS NOT NULL THEN 'withdrawn'
    WHEN EXISTS (SELECT 1 FROM memberships rm JOIN membership_events re ON re.membership_id = rm.id AND re.kind = 'appointed'
                  WHERE rm.project_id = ${alias}.project_id AND rm.role = ${alias}.role AND re.at >= ${alias}.created_at) THEN 'met'
    WHEN EXISTS (SELECT 1 FROM invitations ri WHERE ri.project_id = ${alias}.project_id AND ri.role = ${alias}.role
                  AND ri.status = 'invited' AND ri.expires_at > ${now} AND ri.issued_at >= ${alias}.created_at) THEN 'invited'
    ELSE 'waiting' END`;
}

export interface RoleRequestView {
  id: string;
  role: RequestedRole;
  suggestedName: string | null;
  suggestedEmail: string | null;
  note: string | null;
  requestedBy: { id: string; displayName: string };
  createdAt: Date;
  state: 'waiting' | 'invited';
}

/** A project's open (waiting or invited) requests, oldest first. */
export async function loadOpenRoleRequests(db: Db, projectId: string, now: Date): Promise<RoleRequestView[]> {
  const rows = (
    await db.query(
      `SELECT * FROM (
         SELECT r.id, r.role, r.suggested_name AS "suggestedName", r.suggested_email AS "suggestedEmail", r.note,
                json_build_object('id', u.id, 'displayName', u.display_name) AS "requestedBy", r.created_at AS "createdAt", ${roleRequestStateSql('r', '$2')} AS state
           FROM project_role_requests r JOIN users u ON u.id = r.requested_by WHERE r.project_id = $1
       ) x WHERE x.state IN ('waiting', 'invited') ORDER BY x."createdAt", x.id`,
      [projectId, now],
    )
  ).rows;
  return rows as RoleRequestView[];
}

/** { suggestedName?, suggestedEmail?, note? }: trimmed, and nothing typed is stored as null. */
function readText(v: unknown, max: number, refusal: string): string | null {
  return readOptionalReason(typeof v === 'string' ? v.normalize('NFC') : v, 'it', { max, refusal });
}

function readEmail(v: unknown): string | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== 'string') throw new BadRequestException(M.email);
  const email = v.trim().toLowerCase();
  if (email === '') return null;
  if (email.length > EMAIL_MAX || !EMAIL.test(email)) throw new BadRequestException(M.email);
  return email;
}

/**
 * A Project Manager (or Deputy) may not invite an Owner or Sponsor, so they ask: the Administrators (and, for a Sponsor,
 * the Owner) see the request and invite someone (D172).
 */
@Injectable()
export class RoleRequestsService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CLOCK) private readonly now: Clock,
    private readonly access: ProjectAccess,
  ) {}

  private async tx<T>(work: (c: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const out = await work(client);
      await client.query('COMMIT');
      return out;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  /** { role, suggestedName?, suggestedEmail?, note? } */
  async raise(user: AuthUser, projectId: string, input: Record<string, unknown>) {
    if (!UUID.test(projectId)) throw new NotFoundException();
    const at = this.now();
    return this.tx(async (c) => {
      const ctx = await this.access.load(projectId, user, c, true);
      if (!ctx) throw new NotFoundException();
      if (ctx.roles.length === 0 && !ctx.isAdmin) throw new NotFoundException();
      if (!ctx.roles.some((r) => r === 'pm' || r === 'deputy_pm')) throw new ForbiddenException(M.mayNotAsk);
      if (ctx.parentId) throw new ConflictException(LEADERSHIP_ON_PARENT);
      if (!OPEN_STATUSES.includes(ctx.project.status)) throw new ConflictException(M.notOpen);
      const role = input.role;
      if (role !== 'owner' && role !== 'sponsor') throw new BadRequestException(M.chooseRole);
      const suggestedEmail = readEmail(input.suggestedEmail);
      const suggestedName = readText(input.suggestedName, REQUEST_NAME_MAX, M.name);
      const note = readText(input.note, REQUEST_NOTE_MAX, M.note);
      if (role === 'owner') {
        const holds = ctx.rows.some((m) => m.role === 'owner' && ['active', 'scheduled', 'on_hold'].includes(membershipState(m, ctx.today)));
        const invited = (await c.query(`SELECT 1 FROM invitations WHERE project_id = $1 AND role = 'owner' AND status = 'invited' AND expires_at > $2 LIMIT 1`, [projectId, at])).rowCount;
        if (holds || invited) throw new ConflictException(M.hasOwner);
      }
      const open = (
        await c.query(
          `SELECT 1 FROM project_role_requests r WHERE r.project_id = $1 AND r.role = $2 AND ${roleRequestStateSql('r', '$3')} IN ('waiting', 'invited') LIMIT 1`,
          [projectId, role, at],
        )
      ).rowCount;
      if (open) throw new ConflictException(role === 'owner' ? M.askedOwner : M.askedSponsor);
      const id = uuidv7(at.getTime());
      await c.query(
        `INSERT INTO project_role_requests (id, project_id, role, requested_by, suggested_name, suggested_email, note, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [id, projectId, role, user.id, suggestedName, suggestedEmail, note, at],
      );
      await writeAudit(c, { at, action: 'project.role_request.raised', actorUserId: user.id, subjectType: 'project', subjectId: projectId, detail: { role } });
      const request = (await loadOpenRoleRequests(c, projectId, at)).find((r) => r.id === id);
      return { request };
    });
  }

  async withdraw(user: AuthUser, requestId: string) {
    if (!UUID.test(requestId)) throw new NotFoundException();
    const at = this.now();
    return this.tx(async (c) => {
      const row = (await c.query(`SELECT project_id AS "projectId", role, requested_by AS "requestedBy" FROM project_role_requests WHERE id = $1`, [requestId])).rows[0] as
        | { projectId: string; role: RequestedRole; requestedBy: string }
        | undefined;
      if (!row) throw new NotFoundException();
      const ctx = await this.access.load(row.projectId, user, c, true);
      if (!ctx || (ctx.roles.length === 0 && !ctx.isAdmin && ctx.grantKinds.length === 0)) throw new NotFoundException();
      if (row.requestedBy !== user.id && !ctx.roles.includes('pm')) throw new ForbiddenException(M.mayNotWithdraw);
      // Locked after the project, so two withdrawals or a withdrawal and an acceptance are seen in order.
      await c.query(`SELECT 1 FROM project_role_requests WHERE id = $1 FOR UPDATE`, [requestId]);
      const state = (await c.query(`SELECT ${roleRequestStateSql('r', '$2')} AS state FROM project_role_requests r WHERE r.id = $1`, [requestId, at])).rows[0].state as RoleRequestState;
      if (state !== 'waiting' && state !== 'invited') throw new ConflictException(M.closed);
      await c.query(`UPDATE project_role_requests SET withdrawn_at = $2, withdrawn_by = $3 WHERE id = $1`, [requestId, at, user.id]);
      await writeAudit(c, { at, action: 'project.role_request.withdrawn', actorUserId: user.id, subjectType: 'project', subjectId: row.projectId, detail: { role: row.role } });
      return { withdrawn: true };
    });
  }
}
