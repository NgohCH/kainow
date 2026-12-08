import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { writeAudit } from '../audit/audit';
import { uuidv7 } from '../common/uuid7';
import { PG_POOL } from '../db/database.module';
import { normaliseEmail } from '../auth/auth.service';
import { CLOCK, type AuthUser, type Clock } from '../auth/tokens';
import { APP_CONFIG, type AppConfig } from '../config';
import { EMAIL_NUDGE, type EmailNudge } from '../email/nudge';
import { disableAccount, lockProjectsOf } from './disable';
import { queueUserSharing } from '../outputs/sharing-queue';
import { readReason } from '../common/reason';
import { isOrganisationAddress, outsideBlockers } from '../people/outside';
import { activeMembershipSql } from '../projects/access-sql';
import { todayUtc8 } from '../projects/membership';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A person's department as shown (D134): information only, nothing that decides access reads it. */
export interface PersonDepartment {
  id: string;
  name: string;
  /** Retired since it was chosen; it stays until changed. */
  retired: boolean;
}

const CHOOSE_DEPARTMENT = 'Choose an active department from the list, or none.';

/** SQL: the department `d` (left-joined) as PersonDepartment, or null. */
const DEPARTMENT_SQL = `CASE WHEN d.id IS NULL THEN NULL ELSE json_build_object('id', d.id, 'name', d.name, 'retired', d.status = 'retired') END AS department`;

@Injectable()
export class UsersService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CLOCK) private readonly clock: Clock,
    @Optional() @Inject(APP_CONFIG) private readonly config?: AppConfig,
    @Optional() @Inject(EMAIL_NUDGE) private readonly nudge?: EmailNudge,
  ) {}

  /** MVP: every user is an Enterprise Administrator (decision R03). */
  async create(input: { email: unknown; displayName: unknown; actorUserId?: string | null; requireEligibleDomain?: boolean }): Promise<AuthUser> {
    const email = normaliseEmail(input.email);
    if (!email) {
      throw new BadRequestException('A valid email address is required');
    }
    // Like invitations and recovery: once the organisation is registered, an Administrator must be on one of its domains.
    if (input.requireEligibleDomain && !(await this.domainAllowed(email))) {
      throw new BadRequestException("That email is not on one of the organisation's email domains");
    }
    const displayName = typeof input.displayName === 'string' ? input.displayName.trim() : '';
    if (displayName.length < 1 || displayName.length > 200) {
      throw new BadRequestException('A display name of 1 to 200 characters is required');
    }
    const now = this.clock();
    const id = uuidv7(now.getTime());
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO users (id, email, display_name, role, created_at, updated_at)
         VALUES ($1, $2, $3, 'enterprise_administrator', $4, $4)`,
        [id, email, displayName, now],
      );
      await writeAudit(client, { at: now, action: 'user.created', actorUserId: input.actorUserId ?? null, subjectType: 'user', subjectId: id });
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      if ((err as { code?: string }).code === '23505') {
        throw new ConflictException('A user with this email already exists');
      }
      throw err;
    } finally {
      client.release();
    }
    return { id, email, displayName, role: 'enterprise_administrator', outside: false };
  }

  private async domainAllowed(email: string): Promise<boolean> {
    const { rows } = await this.pool.query<{ ok: boolean }>(
      `SELECT NOT EXISTS (SELECT 1 FROM organisation WHERE id = 1 AND registered_at IS NOT NULL)
           OR EXISTS (SELECT 1 FROM eligible_domains WHERE domain = $1 AND removed_at IS NULL) AS ok`,
      [email.split('@')[1]],
    );
    return rows[0].ok;
  }

  async list(): Promise<
    Array<{
      id: string; email: string; displayName: string; role: string; status: string; lockedUntil: Date | null; createdAt: Date; department: PersonDepartment | null;
      outside: boolean; lastSignInAt: Date | null; lastSecondCheck: 'confirmed' | 'not_reported' | null; identities: Array<{ provider: string; linkedAt: Date }>;
      projects: number;
    }>
  > {
    const { rows } = await this.pool.query(
      `SELECT u.id, u.email, u.display_name AS "displayName", u.role, u.status, u.locked_until AS "lockedUntil", u.created_at AS "createdAt",
              ${DEPARTMENT_SQL}, u.outside,
              (SELECT max(s.at) FROM sign_ins s WHERE s.user_id = u.id) AS "lastSignInAt",
              (SELECT CASE WHEN s.second_check_reported THEN 'confirmed' ELSE 'not_reported' END
                 FROM sign_ins s WHERE s.user_id = u.id AND s.method <> 'email_code' ORDER BY s.at DESC, s.id DESC LIMIT 1) AS "lastSecondCheck",
              COALESCE((SELECT json_agg(json_build_object('provider', i.provider, 'linkedAt', i.linked_at) ORDER BY i.provider)
                          FROM user_identities i WHERE i.user_id = u.id AND i.unlinked_at IS NULL), '[]'::json) AS identities,
              -- The projects not yet Closed in which the person holds an Active role today (D180: who uses Kainow, and where).
              (SELECT count(DISTINCT m.project_id)::int FROM memberships m JOIN projects p ON p.id = m.project_id
                WHERE m.user_id = u.id AND p.status <> 'closed' AND ${activeMembershipSql('m', '$1')}) AS projects
         FROM users u LEFT JOIN departments d ON d.id = u.department_id ORDER BY u.created_at, u.id`,
      [todayUtc8(this.clock())],
    );
    return rows;
  }

  async department(userId: string): Promise<PersonDepartment | null> {
    const { rows } = await this.pool.query(`SELECT ${DEPARTMENT_SQL} FROM users u LEFT JOIN departments d ON d.id = u.department_id WHERE u.id = $1`, [userId]);
    return rows[0]?.department ?? null;
  }

  /**
   * Sets a person's department to an active one from the central list, or to none (null). Saving the one already held
   * changes and audits nothing; a retired one is refused even when already held.
   */
  async setDepartment(id: string, departmentId: unknown, actorUserId: string | null): Promise<PersonDepartment | null> {
    if (!UUID_PATTERN.test(id)) {
      throw new NotFoundException();
    }
    if (departmentId !== null && (typeof departmentId !== 'string' || !UUID_PATTERN.test(departmentId))) {
      throw new BadRequestException(CHOOSE_DEPARTMENT);
    }
    const now = this.clock();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const target = await client.query<{ departmentId: string | null }>(
        `SELECT department_id AS "departmentId" FROM users WHERE id = $1 FOR NO KEY UPDATE`,
        [id],
      );
      if (!target.rows[0]) {
        throw new NotFoundException();
      }
      let department: PersonDepartment | null = null;
      if (departmentId !== null) {
        // Locked, so it cannot be retired between this check and the save.
        const found = await client.query<{ id: string; name: string }>(
          `SELECT id, name FROM departments WHERE id = $1 AND status = 'active' FOR SHARE`,
          [departmentId],
        );
        if (!found.rows[0]) {
          throw new BadRequestException(CHOOSE_DEPARTMENT);
        }
        department = { ...found.rows[0], retired: false };
      }
      const before = target.rows[0].departmentId;
      if (before !== departmentId) {
        await client.query(`UPDATE users SET department_id = $2, updated_at = $3 WHERE id = $1`, [id, departmentId, now]);
        await writeAudit(client, {
          at: now,
          action: 'person.department_changed',
          actorUserId,
          subjectType: 'user',
          subjectId: id,
          detail: { fromDepartmentId: before, toDepartmentId: departmentId },
        });
      }
      await client.query('COMMIT');
      return department;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Ends everything a person is signed in with, as a mark change or an unlinking requires: live sessions revoked,
   * open emailed codes and link codes consumed. Returns how many sessions ended.
   */
  private async endSignIns(c: PoolClient, userId: string, now: Date): Promise<number> {
    const ended = await c.query('UPDATE sessions SET revoked_at = $2 WHERE user_id = $1 AND revoked_at IS NULL', [userId, now]);
    await c.query('UPDATE login_codes SET consumed_at = $2 WHERE user_id = $1 AND consumed_at IS NULL', [userId, now]);
    await c.query('UPDATE link_codes SET consumed_at = $2 WHERE user_id = $1 AND consumed_at IS NULL', [userId, now]);
    return ended.rowCount ?? 0;
  }

  /**
   * Changes a person's mark (spec 4.1), with a reason. To outside: refused while they hold anything an external partner
   * cannot (the refusal names it). To the organisation: their address must be on an approved domain. A change
   * unlinks every provider account and ends their sessions and pending codes. Setting the mark already held changes nothing.
   */
  async setOutside(id: string, outsideInput: unknown, reasonInput: unknown, actorUserId: string | null): Promise<{ outside: boolean }> {
    if (!UUID_PATTERN.test(id)) throw new NotFoundException();
    if (typeof outsideInput !== 'boolean') throw new BadRequestException('Choose whether this person is outside the organisation or from it.');
    const outside = outsideInput;
    const reason = readReason(reasonInput);
    const now = this.clock();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await lockProjectsOf(client, [id]);
      const target = (await client.query<{ email: string; outside: boolean }>(`SELECT email, outside FROM users WHERE id = $1 FOR NO KEY UPDATE`, [id])).rows[0];
      if (!target) throw new NotFoundException();
      if (target.outside !== outside) {
        if (outside) {
          const held = await outsideBlockers(client, id);
          if (held.length) throw new ConflictException(`This person holds roles that external partners cannot hold: ${held.join(', ')}.`);
        } else if (!(await isOrganisationAddress(client, target.email))) {
          throw new ConflictException("This person's email address is not on one of the organisation's approved domains.");
        }
        await client.query(`UPDATE users SET outside = $2, updated_at = $3 WHERE id = $1`, [id, outside, now]);
        const unlinked = await client.query(
          `UPDATE user_identities SET unlinked_at = $2, unlinked_by = $3, unlink_reason = $4 WHERE user_id = $1 AND unlinked_at IS NULL`,
          [id, now, actorUserId, reason],
        );
        const endedSessions = await this.endSignIns(client, id, now);
        await writeAudit(client, {
          at: now,
          action: 'person.outside_changed',
          actorUserId,
          subjectType: 'user',
          subjectId: id,
          detail: { from: target.outside, to: outside, reason, unlinked: unlinked.rowCount ?? 0, endedSessions },
        });
      }
      await client.query('COMMIT');
      return { outside };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Unlinks a person's provider account (spec 7), with a reason: for example after they lose access to it. It ends their
   * sessions and pending codes, and their next sign-in through the provider links again under the same rules.
   */
  async unlinkIdentity(id: string, provider: string, reasonInput: unknown, actorUserId: string | null): Promise<void> {
    if (!UUID_PATTERN.test(id) || (provider !== 'microsoft' && provider !== 'google')) throw new NotFoundException();
    const reason = readReason(reasonInput);
    const now = this.clock();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const person = await client.query(`SELECT 1 FROM users WHERE id = $1 FOR NO KEY UPDATE`, [id]);
      if (!person.rowCount) throw new NotFoundException();
      const unlinked = await client.query(
        `UPDATE user_identities SET unlinked_at = $3, unlinked_by = $4, unlink_reason = $5 WHERE user_id = $1 AND provider = $2 AND unlinked_at IS NULL`,
        [id, provider, now, actorUserId, reason],
      );
      if (!unlinked.rowCount) throw new NotFoundException('That person has no linked account with this provider.');
      const endedSessions = await this.endSignIns(client, id, now);
      await writeAudit(client, { at: now, action: 'person.identity_unlinked', actorUserId, subjectType: 'user', subjectId: id, detail: { provider, reason, endedSessions } });
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Disables a user: they can no longer sign in, and their sessions and unused codes stop working.
   * Users are never deleted. The last active administrator cannot be disabled, because nobody
   * would be left to recover access (decision log, 7 November 2026, item 3 on recovery).
   */
  async disable(id: string, actorUserId: string | null): Promise<void> {
    if (!UUID_PATTERN.test(id)) {
      throw new NotFoundException();
    }
    const now = this.clock();
    let alerted = 0;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await lockProjectsOf(client, [id]);
      const admins = await client.query<{ id: string }>(
        `SELECT id FROM users WHERE role = 'enterprise_administrator' AND status = 'active' ORDER BY id FOR UPDATE`,
      );
      const target = await client.query<{ status: string; role: string }>('SELECT status, role FROM users WHERE id = $1', [id]);
      if (!target.rows[0]) {
        throw new NotFoundException();
      }
      if (target.rows[0].status === 'disabled') {
        await client.query('COMMIT');
        return;
      }
      if (target.rows[0].role === 'enterprise_administrator' && admins.rows.length <= 1) {
        throw new ConflictException('The last active administrator cannot be disabled');
      }
      alerted = await disableAccount(client, id, actorUserId, now, this.config?.appUrl ?? 'http://localhost:3000');
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
    if (alerted > 0 && this.nudge) {
      try {
        await this.nudge.nudge();
      } catch {
        // The alerts are committed; the scheduled email tick still sends them.
        new Logger('UsersService').warn('Could not nudge the email worker after hold alerts; the scheduled tick still sends them');
      }
    }
  }

  /**
   * Re-enables a disabled user. Their old sessions and codes stay revoked, so they sign in again with
   * a new code. Any lock from failed attempts is cleared. Enabling someone already active changes nothing.
   */
  async enable(id: string, actorUserId: string | null): Promise<void> {
    if (!UUID_PATTERN.test(id)) {
      throw new NotFoundException();
    }
    const now = this.clock();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const target = await client.query<{ status: string }>('SELECT status FROM users WHERE id = $1 FOR UPDATE', [id]);
      if (!target.rows[0]) {
        throw new NotFoundException();
      }
      if (target.rows[0].status === 'disabled') {
        await client.query(
          `UPDATE users SET status = 'active', locked_until = NULL, failed_code_attempts = 0, updated_at = $2 WHERE id = $1`,
          [id, now],
        );
        await writeAudit(client, { at: now, action: 'user.enabled', actorUserId, subjectType: 'user', subjectId: id });
        // Access in SharePoint follows once their memberships are restored; any Audit/Oversight grant counts again now.
        await queueUserSharing(client, id, 'normal');
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }
}
