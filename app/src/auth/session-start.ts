import { createHash, randomBytes } from 'node:crypto';
import type { PoolClient } from 'pg';
import { writeAudit } from '../audit/audit';
import { uuidv7 } from '../common/uuid7';

export type SignInMethod = 'email_code' | 'microsoft' | 'google';

/** The one way a secret token (a session token, a sign-in request's state) is kept: its SHA-256, in hex. */
export const tokenHash = (token: string): string => createHash('sha256').update(token).digest('hex');

/**
 * The one place a session begins, for every way of signing in. The caller has already decided the person may
 * come in (and, for codes, consumed the code); this makes an invited account Active, clears its failed-code
 * count, stores the session with its method, records the sign-in and audits it. Runs in the caller's transaction.
 */
export async function startSession(
  c: PoolClient,
  user: { id: string; status: string },
  method: SignInMethod,
  secondCheckReported: boolean | null,
  now: Date,
  sessionHours: number,
): Promise<{ token: string; expiresAt: Date; sessionId: string }> {
  // The first successful sign-in of an invitee's account makes it Active.
  await c.query(`UPDATE users SET failed_code_attempts = 0, status = 'active', updated_at = $2 WHERE id = $1`, [user.id, now]);
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(now.getTime() + sessionHours * 3_600_000);
  const sessionId = uuidv7(now.getTime());
  await c.query('INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at, method, last_active_at) VALUES ($1, $2, $3, $4, $5, $6, $4)', [
    sessionId,
    user.id,
    tokenHash(token),
    now,
    expiresAt,
    method,
  ]);
  await c.query('INSERT INTO sign_ins (id, user_id, method, second_check_reported, at) VALUES ($1, $2, $3, $4, $5)', [
    uuidv7(now.getTime()),
    user.id,
    method,
    secondCheckReported,
    now,
  ]);
  await writeAudit(c, { at: now, action: 'auth.signed_in', actorUserId: user.id, subjectType: 'session', subjectId: sessionId, detail: { method } });
  return { token, expiresAt, sessionId };
}
