import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { ConflictException, HttpException, HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { writeAudit } from '../audit/audit';
import { uuidv7 } from '../common/uuid7';
import { APP_CONFIG, DEFAULT_AUTH_SETTINGS, type AppConfig } from '../config';
import { PG_POOL } from '../db/database.module';
import { RECOVERY_NO_LONGER_USABLE, acceptSetupOnSignIn, setupLapsed } from '../organisation/setup-accept';
import { outsideForNewAccount } from '../people/outside';
import { AuditSampler, TOO_MANY_REQUESTS } from './request-limit';
import { startSession, tokenHash } from './session-start';
import { CODE_SENDER, CLOCK, type AuthContext, type AuthUser, type Clock, type CodeSender } from './tokens';

export interface UserRow {
  id: string;
  email: string;
  display_name: string;
  role: string;
  status: string;
  outside: boolean;
  locked_until: Date | null;
  failed_code_attempts: number;
}

/** Account states that may sign in: Active, and Invited (an invitee who has not signed in yet). */
export const SIGN_IN_STATUSES = ['active', 'invited'];

export interface SignInResult {
  token: string;
  expiresAt: Date;
  user: AuthUser;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@][^\s@.]*\.[^\s@]+$/;

/** Trims and lower-cases an address. Returns null if it is not plausibly an email address. */
export function normaliseEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const email = raw.trim().toLowerCase();
  return email.length <= 254 && EMAIL_PATTERN.test(email) ? email : null;
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

const addMinutes = (date: Date, minutes: number): Date => new Date(date.getTime() + minutes * 60_000);

/**
 * At most this many emailed codes for one account in any hour (pentest P3). With five tries a code, that bounds the
 * guesses on one account to twenty an hour, without an account lock a stranger could set off. Beyond it, requests are
 * ignored with the usual answer until the oldest of them is an hour old.
 */
export const EMAIL_CODES_PER_HOUR = DEFAULT_AUTH_SETTINGS.emailCodesPerHour;

/**
 * Says whether a request that costs something (a code to send, a guess on a real account) may still be served this
 * minute; it counts the request against the overall limit when it may (pentest P5). Absent in direct calls and tests.
 */
export type OverallGate = () => boolean;

@Injectable()
export class AuthService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CODE_SENDER) private readonly sender: CodeSender,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /**
   * Starts a sign-in. The caller always gets the same answer, whether or not the address belongs
   * to an active account, so the endpoint cannot be used to discover who has an account.
   */
  async requestCode(rawEmail: unknown, overall?: OverallGate): Promise<void> {
    const now = this.clock();
    const email = normaliseEmail(rawEmail);
    const user = email ? ((await this.findUser(this.pool, email)) ?? (await this.accountForInvitee(email, now))) : null;
    // An external partner never uses an emailed code (spec 6.4): to this endpoint such an account is unknown.
    if (!user || !SIGN_IN_STATUSES.includes(user.status) || user.outside) {
      await this.ignored(now, 'unknown_or_disabled');
      return;
    }
    if (await setupLapsed(this.pool, user.id, user.status, now)) {
      await this.ignored(now, 'setup_lapsed', user.id);
      return;
    }
    // While everyday codes are Off, only a person holding an open setup or recovery link is sent one (spec 6.4).
    if (!(await this.everydayCodesOn()) && !(await this.holdsOpenSetupLink(user.id, now))) {
      await this.ignored(now, 'codes_off', user.id);
      return;
    }
    const since = new Date(now.getTime() - this.config.auth.codeResendSeconds * 1000);
    const recent = await this.pool.query('SELECT 1 FROM login_codes WHERE user_id = $1 AND created_at > $2 LIMIT 1', [
      user.id,
      since,
    ]);
    if (recent.rowCount) {
      await this.ignored(now, 'too_soon', user.id);
      return;
    }
    const issued = await this.pool.query<{ n: number }>('SELECT count(*)::int AS n FROM login_codes WHERE user_id = $1 AND created_at > $2', [
      user.id,
      new Date(now.getTime() - 3_600_000),
    ]);
    if (issued.rows[0].n >= this.config.auth.emailCodesPerHour) {
      await this.ignored(now, 'hourly_limit', user.id);
      return;
    }
    // The overall limit counts only codes really sent, so requests for unknown addresses cannot use it up (pentest P5).
    if (overall && !overall()) {
      await this.ignored(now, 'busy', user.id);
      return;
    }

    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const { codeTtlMinutes } = this.config.auth;
    await this.tx(async (c) => {
      // A newer code replaces any earlier unused one.
      await c.query('UPDATE login_codes SET consumed_at = $2 WHERE user_id = $1 AND consumed_at IS NULL', [user.id, now]);
      await c.query(
        'INSERT INTO login_codes (id, user_id, code_hash, expires_at, created_at) VALUES ($1, $2, $3, $4, $5)',
        [uuidv7(now.getTime()), user.id, this.hashCode(user.id, code), addMinutes(now, codeTtlMinutes), now],
      );
      await writeAudit(c, { at: now, action: 'auth.code_requested', actorUserId: user.id, subjectType: 'user', subjectId: user.id });
    });

    // Not awaited (pentest P4): the answer goes back before the email is delivered, so its timing is the same for an
    // address with an account as for one without. A failure is logged and recorded without the code.
    this.lastDelivery = this.deliver(user.id, user.email, code, codeTtlMinutes, now);
  }

  /** The latest code delivery, for tests that need to wait for it. Never rejects. */
  lastDelivery: Promise<void> = Promise.resolve();

  private async deliver(userId: string, email: string, code: string, ttlMinutes: number, now: Date): Promise<void> {
    try {
      await this.sender.send(email, code, ttlMinutes);
    } catch {
      console.error('A sign-in code could not be delivered');
      await writeAudit(this.pool, { at: now, action: 'auth.code_send_failed', actorUserId: userId, subjectType: 'user', subjectId: userId }).catch((err: unknown) =>
        this.log.error(`the failed delivery of a sign-in code could not be recorded (${(err as Error)?.name ?? typeof err})`),
      );
    }
  }

  private readonly log = new Logger('SignIn');

  private async everydayCodesOn(): Promise<boolean> {
    return (await this.pool.query(`SELECT email_codes_everyday FROM sign_in_settings`)).rows[0]?.email_codes_everyday !== false;
  }

  private async holdsOpenSetupLink(userId: string, now: Date): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `SELECT 1 FROM setup_invitations WHERE user_id = $1 AND accepted_at IS NULL AND superseded_at IS NULL AND expires_at > $2 LIMIT 1`,
      [userId, now],
    );
    return (rowCount ?? 0) > 0;
  }

  /**
   * Checks a code. Returns a session on success and null on any failure, for the same reason as above. Five wrong tries
   * use up the code (pentest P3); there is no account lock, so a stranger's guesses never stop the person signing in
   * with a new code, or with Microsoft or Google. `previousToken` is the session cookie this browser sent: that session
   * ends when the new one starts, so a shared browser never keeps the earlier person's session alive (pentest S1).
   */
  async verifyCode(rawEmail: unknown, rawCode: unknown, opts: { overall?: OverallGate; previousToken?: string } = {}): Promise<SignInResult | null> {
    const now = this.clock();
    const email = normaliseEmail(rawEmail);
    const code = typeof rawCode === 'string' ? rawCode.trim() : '';
    if (!email || !/^\d{6}$/.test(code)) {
      return null;
    }
    const { maxCodeAttempts, sessionHours } = this.config.auth;
    // Set when the code was right but the person's recovery link can no longer be used; said after the link is ended.
    let recoveryRefused = false;

    const result = await this.tx(async (c) => {
      // Lock the account row so concurrent guesses are counted one at a time.
      const user = await this.findUser(c, email, true);
      if (!user || !SIGN_IN_STATUSES.includes(user.status)) {
        // Unknown addresses cost nothing and do not count towards the overall limit, so their rows are sampled (pentest P5).
        this.unknownVerifySampler ??= new AuditSampler(this.config.signInLimits.ignoredAuditPerMinute, this.clock);
        const next = this.unknownVerifySampler.next();
        if (next) await writeAudit(c, { at: now, action: 'auth.sign_in_failed', detail: { reason: 'unknown_or_disabled', ...next } });
        return null;
      }
      if (opts.overall && !opts.overall()) throw new HttpException(TOO_MANY_REQUESTS, HttpStatus.TOO_MANY_REQUESTS);
      // A setup invitation that expired or was replaced no longer lets its person in.
      if (await setupLapsed(c, user.id, user.status, now)) {
        await writeAudit(c, { at: now, action: 'auth.sign_in_failed', actorUserId: user.id, detail: { reason: 'setup_lapsed' } });
        return null;
      }
      const open = await c.query<{ id: string; code_hash: string; attempts: number }>(
        `SELECT id, code_hash, attempts FROM login_codes
          WHERE user_id = $1 AND consumed_at IS NULL AND expires_at > $2
          ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
        [user.id, now],
      );
      const current = open.rows[0];
      if (!current) {
        await writeAudit(c, { at: now, action: 'auth.sign_in_failed', actorUserId: user.id, detail: { reason: 'no_valid_code' } });
        return null;
      }

      if (!safeEqual(current.code_hash, this.hashCode(user.id, code))) {
        // Counted on the code itself; the fifth wrong try uses it up.
        const attempts = current.attempts + 1;
        const usedUp = attempts >= maxCodeAttempts;
        await c.query('UPDATE login_codes SET attempts = $2, consumed_at = $3 WHERE id = $1', [current.id, attempts, usedUp ? now : null]);
        await writeAudit(c, { at: now, action: 'auth.sign_in_failed', actorUserId: user.id, detail: { reason: usedUp ? 'wrong_code_used_up' : 'wrong_code' } });
        return null;
      }

      // An open setup or recovery link is accepted now; a recovery link is refused once an Administrator is active.
      const accepted = await acceptSetupOnSignIn(c, user.id, now);
      if (accepted === 'refused') {
        recoveryRefused = true;
        return null;
      }
      if (accepted === 'accepted') user.role = 'enterprise_administrator';
      await c.query('UPDATE login_codes SET consumed_at = $2 WHERE id = $1', [current.id, now]);
      if (opts.previousToken) {
        await c.query('UPDATE sessions SET revoked_at = $2 WHERE token_hash = $1 AND revoked_at IS NULL', [tokenHash(opts.previousToken), now]);
      }
      const { token, expiresAt } = await startSession(c, user, 'email_code', null, now, sessionHours);
      return { token, expiresAt, user: toAuthUser(user) };
    });
    if (recoveryRefused) throw new ConflictException(RECOVERY_NO_LONGER_USABLE);
    return result;
  }

  /** Finds the signed-in person for a session token, or null if it is unknown, expired, revoked or the account is disabled. */
  async resolveSession(token: string): Promise<AuthContext | null> {
    const { rows } = await this.pool.query<UserRow & { session_id: string }>(
      `SELECT s.id AS session_id, u.id, u.email, u.display_name, u.role, u.status, u.outside, u.locked_until, u.failed_code_attempts
         FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > $2 AND u.status = 'active'
          AND ($3 = 0 OR s.last_active_at > $2 - make_interval(mins => $3))`,
      [tokenHash(token), this.clock(), this.config.auth.idleMinutes],
    );
    const row = rows[0];
    return row ? { user: toAuthUser(row), sessionId: row.session_id } : null;
  }

  /** Records that the person is using the page (the only thing besides signing in that keeps a session from going idle). */
  async touch(sessionId: string): Promise<void> {
    await this.pool.query('UPDATE sessions SET last_active_at = $2 WHERE id = $1 AND revoked_at IS NULL', [sessionId, this.clock()]);
  }

  /** When the session ends for being idle (null when the limit is off) and when it ends at the latest. Does not count as activity. */
  async sessionTimes(sessionId: string): Promise<{ idleEndsAt: string | null; endsAt: string }> {
    const { rows } = await this.pool.query<{ last_active_at: Date; expires_at: Date }>('SELECT last_active_at, expires_at FROM sessions WHERE id = $1', [sessionId]);
    const row = rows[0];
    const idle = this.config.auth.idleMinutes;
    const idleEnd = row && idle > 0 ? new Date(row.last_active_at.getTime() + idle * 60_000) : null;
    return { idleEndsAt: idleEnd ? idleEnd.toISOString() : null, endsAt: (row?.expires_at ?? this.clock()).toISOString() };
  }

  /** How a session was started: email_code, microsoft or google. */
  async sessionMethod(sessionId: string): Promise<string> {
    const { rows } = await this.pool.query<{ method: string }>('SELECT method FROM sessions WHERE id = $1', [sessionId]);
    return rows[0]?.method ?? 'email_code';
  }

  /** The anti-forgery token for one session. Derived, so nothing more is stored; useless without the secret. */
  csrfToken(sessionId: string): string {
    return createHmac('sha256', this.config.authSecret).update(`csrf:${sessionId}`).digest('hex');
  }

  /** Ends every session of the signed-in person (V1.0: "Sign out all sessions"). */
  async signOutAll(auth: AuthContext): Promise<void> {
    const now = this.clock();
    await this.pool.query('UPDATE sessions SET revoked_at = $2 WHERE user_id = $1 AND revoked_at IS NULL', [auth.user.id, now]);
    await writeAudit(this.pool, { at: now, action: 'auth.signed_out_everywhere', actorUserId: auth.user.id, subjectType: 'user', subjectId: auth.user.id });
  }

  async signOut(auth: AuthContext): Promise<void> {
    const now = this.clock();
    await this.pool.query('UPDATE sessions SET revoked_at = $2 WHERE id = $1 AND revoked_at IS NULL', [auth.sessionId, now]);
    await writeAudit(this.pool, { at: now, action: 'auth.signed_out', actorUserId: auth.user.id, subjectType: 'session', subjectId: auth.sessionId });
  }

  private hashCode(userId: string, code: string): string {
    return createHmac('sha256', this.config.authSecret).update(`${userId}:${code}`).digest('hex');
  }

  /**
   * The only way a new account is made outside the administrator screens: an address with an open project
   * invitation (not answered, not replaced or revoked, not expired) on a currently eligible domain gets an
   * ordinary member account when it first asks for a code. Any other unknown address gets nothing.
   */
  private accountForInvitee(email: string, now: Date): Promise<UserRow | null> {
    return accountForInvitation(this.pool, email, now, { organisationDomainsOnly: true });
  }

  private findUser(db: Pool | PoolClient, email: string, forUpdate = false): Promise<UserRow | null> {
    return findUserByEmail(db, email, forUpdate);
  }

  /**
   * Records that a request was not acted on. Never records the submitted address. Requests for unknown or disabled
   * addresses cost an attacker nothing, so only the first few each minute are written; the next row written carries
   * the count skipped (review G03). Requests tied to a real account are always written.
   */
  private async ignored(at: Date, reason: string, userId?: string): Promise<void> {
    let extra: { suppressed?: number } = {};
    if (reason === 'unknown_or_disabled') {
      this.unknownSampler ??= new AuditSampler(this.config.signInLimits.ignoredAuditPerMinute, this.clock);
      const next = this.unknownSampler.next();
      if (next === null) return;
      extra = next;
    }
    await writeAudit(this.pool, { at, action: 'auth.code_request_ignored', actorUserId: userId ?? null, detail: { reason, ...extra } });
  }

  private unknownSampler: AuditSampler | undefined;
  private unknownVerifySampler: AuditSampler | undefined;

  private async tx<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }
}

export function toAuthUser(row: UserRow): AuthUser {
  return { id: row.id, email: row.email, displayName: row.display_name, role: row.role, outside: row.outside };
}

const USER_COLUMNS = 'id, email, display_name, role, status, outside, locked_until, failed_code_attempts';

export async function findUserByEmail(db: Pool | PoolClient, email: string, forUpdate = false): Promise<UserRow | null> {
  const { rows } = await db.query<UserRow>(`SELECT ${USER_COLUMNS} FROM users WHERE email = $1${forUpdate ? ' FOR UPDATE' : ''}`, [email]);
  return rows[0] ?? null;
}

export async function findUserById(db: Pool | PoolClient, id: string, forUpdate = false): Promise<UserRow | null> {
  const { rows } = await db.query<UserRow>(`SELECT ${USER_COLUMNS} FROM users WHERE id = $1${forUpdate ? ' FOR UPDATE' : ''}`, [id]);
  return rows[0] ?? null;
}

/**
 * Makes the Invited member account for an address with an open project invitation (not answered, not replaced or
 * revoked, not expired), as the first sign-in of an invitee does. With `organisationDomainsOnly` (emailed codes) the
 * address must be on a current approved domain; a provider sign-in also serves outside invitees (spec 7). The mark is
 * fixed here (spec 4.1). Returns the account, or null when there is no such invitation.
 */
export async function accountForInvitation(
  db: Pool | PoolClient,
  email: string,
  now: Date,
  opts: { organisationDomainsOnly: boolean },
): Promise<UserRow | null> {
  const { rows } = await db.query<{ display_name: string | null }>(
    `SELECT i.display_name FROM invitations i
      WHERE i.email = $1 AND i.status = 'invited' AND i.expires_at > $2
        AND (EXISTS (SELECT 1 FROM eligible_domains d WHERE d.domain = split_part(i.email, '@', 2) AND d.removed_at IS NULL)
             -- An outside invitation (a Member one, while the switch is On) is acceptable, so its invitee may sign in through a provider (spec 5.2).
             OR ($3::boolean IS FALSE AND i.role = 'member' AND i.kind = 'role' AND (SELECT outside_members_allowed FROM sign_in_settings)))
      ORDER BY i.issued_at DESC LIMIT 1`,
    [email, now, opts.organisationDomainsOnly],
  );
  if (!rows[0]) return null;
  const id = uuidv7(now.getTime());
  const displayName = rows[0].display_name?.trim() || email.split('@')[0];
  const made = await db.query(
    `INSERT INTO users (id, email, display_name, role, status, outside, created_at, updated_at) VALUES ($1, $2, $3, 'member', 'invited', $5, $4, $4)
     ON CONFLICT DO NOTHING`,
    [id, email, displayName, now, await outsideForNewAccount(db, email)],
  );
  if (made.rowCount) await writeAudit(db, { at: now, action: 'user.created_for_invitation', subjectType: 'user', subjectId: id });
  return findUserByEmail(db, email);
}
