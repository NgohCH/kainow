import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { writeAudit } from '../audit/audit';
import { CLOCK, type AuthUser, type Clock } from '../auth/tokens';
import { readOptionalReason, readReason } from '../common/reason';
import { UUID, uuidv7 } from '../common/uuid7';
import { PG_POOL } from '../db/database.module';
import { isCalendarDate } from '../extraction/due';
import { loadAccessSettings } from '../organisation/access-settings';
import { type ProjectContext, ProjectAccess, managesGrants } from './access.service';
import { GRANT_KINDS, type GrantKind, type GrantRow, EXPIRED_NO_EXTEND, defaultGrantEnd, grantSpanOk, grantState, mayDecide, mayExtend } from './grants';
import { queueProjectSharing } from '../outputs/sharing-queue';
import { assertNotOutside } from '../people/outside';

const NOT_MANAGER = 'Only an Enterprise Administrator, the Owner or a Sponsor can manage Audit and Oversight access.';
const spanMessage = (max: number) => `Access can be granted for at most ${max} days at a time.`;
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
export const SCOPE_FIXED = 'Inspect Deleted Content is chosen when access is requested and cannot be changed; record a new request instead.';
const SCOPE_CHOICE = 'Say whether the access includes Inspect Deleted Content (true or false).';

/** Inspect Deleted Content is set only on the request (history spec 4.7): any later attempt to send it is refused. */
function refuseScopeChange(input: Record<string, unknown>): void {
  if (Object.prototype.hasOwnProperty.call(input, 'inspectDeleted')) throw new BadRequestException(SCOPE_FIXED);
}

type Kind = 'approved' | 'declined' | 'extended' | 'suspended' | 'restored' | 'revoked';

/** Audit and Oversight access (V1.0 account lifecycle §8): recorded requests, independent decisions, time limits. */
@Injectable()
export class GrantsService {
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

  private mustManage(ctx: ProjectContext): void {
    if (!managesGrants(ctx)) throw new ForbiddenException(NOT_MANAGER);
  }

  private view(g: GrantRow & { purpose: string; scope: string }, today: string) {
    return {
      id: g.id, userId: g.userId, kind: g.kind, purpose: g.purpose, scope: g.scope, startsOn: g.startsOn, expiresOn: g.expiresOn,
      inspectDeleted: g.inspectDeleted === true, state: grantState(g, today),
    };
  }

  private async event(c: PoolClient, grantId: string, kind: Kind | 'requested', actorId: string, at: Date, reason: string | null, prev?: string, next?: string) {
    await c.query(
      `INSERT INTO grant_events (id, grant_id, kind, previous_expires_on, new_expires_on, actor_id, reason, at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [uuidv7(at.getTime()), grantId, kind, prev ?? null, next ?? null, actorId, reason, at],
    );
    // An Audit/Oversight grant that starts, ends or changes changes who may read the project's outputs (spec 5.5).
    if (kind !== 'requested' && kind !== 'declined') {
      const projectId = (await c.query<{ project_id: string }>(`SELECT project_id FROM access_grants WHERE id = $1`, [grantId])).rows[0].project_id;
      const priority = kind === 'approved' || kind === 'extended' || kind === 'restored' ? 'normal' : 'urgent';
      await queueProjectSharing(c, projectId, priority);
      // A grant on a parent project covers each of its sub-projects (D144), so their readers change with it.
      const subs = (await c.query<{ id: string }>(`SELECT id FROM projects WHERE parent_id = $1 ORDER BY id`, [projectId])).rows;
      for (const s of subs) await queueProjectSharing(c, s.id, priority);
    }
  }

  /**
   * The people a request may name (the same test `request` applies): every account that is not disabled and not an
   * external partner, in the whole organisation, since an auditor is usually not yet in the project. Grant managers only.
   */
  async candidates(user: AuthUser, projectId: string) {
    const ctx = await this.access.context(user, projectId, this.pool);
    this.mustManage(ctx);
    const people = (
      await this.pool.query(
        `SELECT id, display_name AS "displayName", email FROM users WHERE status <> 'disabled' AND NOT outside ORDER BY lower(display_name), email, id`,
      )
    ).rows as { id: string; displayName: string; email: string }[];
    return { people };
  }

  async request(user: AuthUser, projectId: string, input: Record<string, unknown>) {
    const kind = input.kind as GrantKind;
    if (!GRANT_KINDS.includes(kind)) throw new BadRequestException('Choose audit or oversight.');
    const purpose = readReason(input.purpose, 'the purpose', { max: 2000, refusal: 'Give the purpose (up to 2000 characters).' });
    const scope = readReason(input.scope, 'the requested scope', { max: 2000, refusal: 'Give the requested scope (up to 2000 characters).' });
    if (!isCalendarDate(input.startsOn)) throw new BadRequestException('Dates must be in the form YYYY-MM-DD.');
    const startsOn = input.startsOn as string;
    if (typeof input.userId !== 'string' || !UUID.test(input.userId)) throw new BadRequestException('Choose the person the access is for.');
    const inspectDeleted = input.inspectDeleted === undefined ? false : input.inspectDeleted;
    if (typeof inspectDeleted !== 'boolean') throw new BadRequestException(SCOPE_CHOICE);
    const at = this.now();
    return this.tx(async (c) => {
      const ctx = await this.access.context(user, projectId, c, true);
      this.mustManage(ctx);
      const limits = await loadAccessSettings(c);
      const expiresOn = input.expiresOn === undefined || input.expiresOn === null || input.expiresOn === '' ? defaultGrantEnd(startsOn, limits.grantDefaultDays) : input.expiresOn;
      if (!isCalendarDate(expiresOn)) throw new BadRequestException('Dates must be in the form YYYY-MM-DD.');
      if (!grantSpanOk(startsOn, expiresOn, limits.grantMaxDays)) throw new BadRequestException(spanMessage(limits.grantMaxDays));
      if (startsOn < ctx.project.createdOn) throw new BadRequestException('Access cannot start before the project was created.');
      const target = (await c.query(`SELECT id FROM users WHERE id = $1 AND status <> 'disabled'`, [input.userId])).rows[0];
      if (!target) throw new BadRequestException('Choose an enabled account.');
      await assertNotOutside(c, target.id);
      const id = uuidv7(at.getTime());
      await c.query(
        `INSERT INTO access_grants (id, project_id, user_id, kind, purpose, scope, starts_on, expires_on, requested_by, requested_at, inspect_deleted)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [id, projectId, target.id, kind, purpose, scope, startsOn, expiresOn, user.id, at, inspectDeleted],
      );
      await this.event(c, id, 'requested', user.id, at, null, undefined, expiresOn);
      await writeAudit(c, { at, action: 'grant.requested', actorUserId: user.id, subjectType: 'project', subjectId: projectId, detail: { grantId: id, kind, inspectDeleted } });
      const row: GrantRow & { purpose: string; scope: string } = {
        id, userId: target.id, kind, purpose, scope, startsOn, expiresOn, requestedBy: user.id, decision: null, suspendedAt: null, revokedAt: null, inspectDeleted,
      };
      return { grant: this.view(row, ctx.today) };
    });
  }

  /** Loads a grant under lock with its project context; only grant managers may act on it. */
  private async load(c: PoolClient, user: AuthUser, grantId: string) {
    if (!UUID.test(grantId)) throw new NotFoundException();
    const g = (
      await c.query(
        `SELECT id, project_id AS "projectId", user_id AS "userId", kind, purpose, scope, to_char(starts_on, 'YYYY-MM-DD') AS "startsOn",
                to_char(expires_on, 'YYYY-MM-DD') AS "expiresOn", requested_by AS "requestedBy", decision, suspended_at AS "suspendedAt", revoked_at AS "revokedAt",
                inspect_deleted AS "inspectDeleted"
           FROM access_grants WHERE id = $1 FOR UPDATE`,
        [grantId],
      )
    ).rows[0] as (GrantRow & { projectId: string; purpose: string; scope: string }) | undefined;
    if (!g) throw new NotFoundException();
    const ctx = await this.access.context(user, g.projectId, c, true);
    this.mustManage(ctx);
    return { g, ctx };
  }

  private reasonOf(input: Record<string, unknown>): string {
    const reason = readReason(input.reason, 'a reason', { refusal: 'A reason is required.' });
    return reason;
  }

  async decide(user: AuthUser, grantId: string, decision: 'approved' | 'declined', input: Record<string, unknown>) {
    refuseScopeChange(input);
    const reason = decision === 'declined' ? this.reasonOf(input) : readOptionalReason(input.reason);
    const at = this.now();
    return this.tx(async (c) => {
      const { g, ctx } = await this.load(c, user, grantId);
      const may = mayDecide({ deciderId: user.id, grant: g });
      if (!may.allowed) throw new ForbiddenException(may.reason);
      if (g.revokedAt) throw new ConflictException('This access was revoked; record a new request instead.');
      if (g.decision !== null) throw new ConflictException('This request has already been decided.');
      await c.query(`UPDATE access_grants SET decision = $2, decided_by = $3, decided_at = $4, decision_reason = $5 WHERE id = $1`, [g.id, decision, user.id, at, reason]);
      await this.event(c, g.id, decision, user.id, at, reason);
      await writeAudit(c, { at, action: `grant.${decision}`, actorUserId: user.id, subjectType: 'project', subjectId: g.projectId, detail: { grantId: g.id } });
      return { grant: this.view({ ...g, decision }, ctx.today) };
    });
  }

  async extend(user: AuthUser, grantId: string, input: Record<string, unknown>) {
    refuseScopeChange(input);
    const at = this.now();
    return this.tx(async (c) => {
      const { g, ctx } = await this.load(c, user, grantId);
      const may = mayExtend({ extenderId: user.id, grant: g });
      if (!may.allowed) throw new ForbiddenException(may.reason);
      await assertNotOutside(c, g.userId);
      if (g.revokedAt) throw new ConflictException('This access was revoked; record a new request instead.');
      if (g.decision !== 'approved') throw new ConflictException('Only approved access can be extended.');
      if (grantState(g, ctx.today) === 'expired') throw new ConflictException(EXPIRED_NO_EXTEND);
      if (!isCalendarDate(input.expiresOn)) throw new BadRequestException('Dates must be in the form YYYY-MM-DD.');
      const next = input.expiresOn as string;
      if (next <= g.expiresOn) throw new BadRequestException('The new end must be later than the current one.');
      const maxDays = (await loadAccessSettings(c)).grantMaxDays;
      if (!grantSpanOk(g.expiresOn, next, maxDays)) throw new BadRequestException(spanMessage(maxDays));
      await c.query(`UPDATE access_grants SET expires_on = $2 WHERE id = $1`, [g.id, next]);
      await this.event(c, g.id, 'extended', user.id, at, null, g.expiresOn, next);
      await writeAudit(c, { at, action: 'grant.extended', actorUserId: user.id, subjectType: 'project', subjectId: g.projectId, detail: { grantId: g.id } });
      return { grant: this.view({ ...g, expiresOn: next }, ctx.today) };
    });
  }

  async suspend(user: AuthUser, grantId: string, input: Record<string, unknown>) {
    refuseScopeChange(input);
    const reason = this.reasonOf(input);
    const at = this.now();
    return this.tx(async (c) => {
      const { g, ctx } = await this.load(c, user, grantId);
      if (g.revokedAt) throw new ConflictException('This access was revoked; record a new request instead.');
      if (g.decision !== 'approved') throw new ConflictException('Only approved access can be suspended.');
      if (g.suspendedAt) throw new ConflictException('This access is already suspended.');
      await c.query(`UPDATE access_grants SET suspended_at = $2, suspended_by = $3, suspend_reason = $4 WHERE id = $1`, [g.id, at, user.id, reason]);
      await this.event(c, g.id, 'suspended', user.id, at, reason);
      await writeAudit(c, { at, action: 'grant.suspended', actorUserId: user.id, subjectType: 'project', subjectId: g.projectId, detail: { grantId: g.id } });
      return { grant: this.view({ ...g, suspendedAt: at }, ctx.today) };
    });
  }

  async restore(user: AuthUser, grantId: string, input: Record<string, unknown>) {
    refuseScopeChange(input);
    const reason = this.reasonOf(input);
    const at = this.now();
    return this.tx(async (c) => {
      const { g, ctx } = await this.load(c, user, grantId);
      if (g.userId === user.id) throw new ForbiddenException('Nobody can restore their own access.');
      if (g.revokedAt) throw new ConflictException('This access was revoked; record a new request instead.');
      if (!g.suspendedAt) throw new ConflictException('This access is not suspended.');
      await c.query(`UPDATE access_grants SET suspended_at = NULL, suspended_by = NULL, suspend_reason = NULL WHERE id = $1`, [g.id]);
      await this.event(c, g.id, 'restored', user.id, at, reason);
      await writeAudit(c, { at, action: 'grant.restored', actorUserId: user.id, subjectType: 'project', subjectId: g.projectId, detail: { grantId: g.id } });
      return { grant: this.view({ ...g, suspendedAt: null }, ctx.today) };
    });
  }

  async revoke(user: AuthUser, grantId: string, input: Record<string, unknown>) {
    refuseScopeChange(input);
    const reason = this.reasonOf(input);
    const at = this.now();
    return this.tx(async (c) => {
      const { g, ctx } = await this.load(c, user, grantId);
      if (g.revokedAt) throw new ConflictException('This access was revoked; record a new request instead.');
      await c.query(`UPDATE access_grants SET revoked_at = $2, revoked_by = $3, revoke_reason = $4 WHERE id = $1`, [g.id, at, user.id, reason]);
      await this.event(c, g.id, 'revoked', user.id, at, reason);
      await writeAudit(c, { at, action: 'grant.revoked', actorUserId: user.id, subjectType: 'project', subjectId: g.projectId, detail: { grantId: g.id } });
      return { grant: this.view({ ...g, revokedAt: at }, ctx.today) };
    });
  }
}
