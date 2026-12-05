import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { writeAudit } from '../audit/audit';
import { readReason } from '../common/reason';
import { APP_CONFIG, type AppConfig } from '../config';
import { PG_POOL } from '../db/database.module';
import { membershipState, todayUtc8, type ProjectRole } from '../projects/membership';
import { PROTECTED_KEY, type ProtectedKey } from '../quarantine/protected-key';
import { normaliseClientSecret } from '../storage/secret';
import { AuthService } from './auth.service';
import { SignInSecretUnreadable, openSignInSecret, sealSignInSecret, type SignInProvider } from './sign-in-secret';
import { CLOCK, type AuthUser, type Clock } from './tokens';

export const NO_PROTECTED_KEY = 'Sign-in secrets cannot be saved until the protected key is installed. See INSTALL.md.';
export const OUTSIDE_NEEDS_PROVIDER = 'Set up Google sign-in, or Microsoft sign-in for other organisations, first.';
const CODES_OFF_NEEDS_MICROSOFT = 'Set up Microsoft sign-in first, and sign in with Microsoft yourself, before turning everyday emailed codes Off.';
const CODES_OFF_NEEDS_MICROSOFT_SESSION = 'Sign in with Microsoft yourself before turning everyday emailed codes Off, so that nobody is locked out.';
const MICROSOFT_REMOVE_REFUSED = 'Microsoft sign-in cannot be removed while everyday emailed codes are Off. Turn them On first.';
const LAST_OUTSIDER_REFUSED = 'This is the last sign-in that accepts external partners. Turn "Allow external partners" Off first.';

/** What the page may see. Secrets are never part of it: only whether one is saved. */
export interface SignInSettings {
  microsoft: { tenantId: string | null; clientId: string | null; acceptsOtherOrganisations: boolean; hasSecret: boolean };
  google: { clientId: string | null; hasSecret: boolean };
  emailCodesEveryday: boolean;
  outsideMembersAllowed: boolean;
}

/** Microsoft is set up when the tenant ID, the application ID and a secret are all saved. */
export const microsoftReady = (s: SignInSettings): boolean => !!s.microsoft.tenantId && !!s.microsoft.clientId && s.microsoft.hasSecret;
export const googleReady = (s: SignInSettings): boolean => !!s.google.clientId && s.google.hasSecret;
/** A provider that external partners can use: Google, or Microsoft that accepts other organisations. */
export const outsiderProviderReady = (s: SignInSettings): boolean =>
  googleReady(s) || (microsoftReady(s) && s.microsoft.acceptsOtherOrganisations);

export type ConnectionState = 'set_up' | 'not_set_up' | 'failing';

type Db = Pool | PoolClient;
type Sets = Record<string, unknown>;
type SecretCols = { ciphertext: Buffer | null; nonce: Buffer | null; tag: Buffer | null; key_id: string | null };

const ROW = `SELECT microsoft_tenant_id, microsoft_client_id, microsoft_accepts_other_orgs, (microsoft_secret_ciphertext IS NOT NULL) AS microsoft_has_secret,
                    google_client_id, (google_secret_ciphertext IS NOT NULL) AS google_has_secret, email_codes_everyday, outside_members_allowed
               FROM sign_in_settings`;

async function load(db: Db): Promise<SignInSettings> {
  const r = (await db.query(ROW)).rows[0];
  return {
    microsoft: { tenantId: r.microsoft_tenant_id, clientId: r.microsoft_client_id, acceptsOtherOrganisations: r.microsoft_accepts_other_orgs, hasSecret: r.microsoft_has_secret },
    google: { clientId: r.google_client_id, hasSecret: r.google_has_secret },
    emailCodesEveryday: r.email_codes_everyday,
    outsideMembersAllowed: r.outside_members_allowed,
  };
}

const asObject = (body: unknown): Record<string, unknown> => {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new BadRequestException('Send the details as a JSON object.');
  return body as Record<string, unknown>;
};

/** Checked loosely: non-empty, at most 200 characters, no whitespace. */
function identifier(v: unknown, label: string): string {
  const t = typeof v === 'string' ? v.trim() : '';
  if (t === '' || t.length > 200 || /\s/.test(t)) throw new BadRequestException(`This does not look like ${label}.`);
  return t;
}

function flag(v: unknown, label: string): boolean {
  if (typeof v !== 'boolean') throw new BadRequestException(`${label} must be on or off.`);
  return v;
}

export function parseMicrosoftBody(body: unknown): { reason: string; tenantId: string; clientId: string; acceptsOtherOrganisations: boolean } {
  const b = asObject(body);
  const reason = readReason(b.reason);
  return {
    reason,
    tenantId: identifier(b.tenantId, 'a tenant ID'),
    clientId: identifier(b.clientId, 'an application (client) ID'),
    acceptsOtherOrganisations: flag(b.acceptsOtherOrganisations, 'Accepts other organisations'),
  };
}

export function parseGoogleBody(body: unknown): { reason: string; clientId: string } {
  const b = asObject(body);
  return { reason: readReason(b.reason), clientId: identifier(b.clientId, 'a client ID') };
}

/** The secret is checked for shape last and never appears in any message. */
export function parseSecretBody(body: unknown): { reason: string; clientSecret: string } {
  const b = asObject(body);
  const reason = readReason(b.reason);
  return { reason, clientSecret: normaliseClientSecret(b.clientSecret) };
}

export function parseReasonBody(body: unknown): { reason: string } {
  return { reason: readReason(asObject(body ?? {}).reason) };
}

export function parseEmailCodesBody(body: unknown): { reason: string; everyday: boolean } {
  const b = asObject(body);
  return { reason: readReason(b.reason), everyday: flag(b.everyday, 'Everyday emailed codes') };
}

export function parseOutsideBody(body: unknown): { reason: string; allowed: boolean } {
  const b = asObject(body);
  return { reason: readReason(b.reason), allowed: flag(b.allowed, 'Allow external partners') };
}

@Injectable()
export class SignInSettingsService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(PROTECTED_KEY) private readonly protectedKey: ProtectedKey | null,
    private readonly auth: AuthService,
  ) {}

  /** The settings without any secret (for the sign-in code and the page). */
  current(): Promise<SignInSettings> {
    return load(this.pool);
  }

  /** With a session id (the page's own GET) it also says how that session was signed in, so the page can explain a disabled Off choice. */
  async viewFor(sessionId: string) {
    return { ...(await this.view()), sessionMethod: (await this.auth.sessionMethod(sessionId)) as 'email_code' | 'microsoft' | 'google' };
  }

  async view() {
    const s = await load(this.pool);
    const base = this.config.appUrl.replace(/\/+$/, '');
    return {
      microsoft: { ...s.microsoft, redirectUri: `${base}/api/auth/oidc/microsoft/callback` },
      google: { ...s.google, redirectUri: `${base}/api/auth/oidc/google/callback` },
      emailCodesEveryday: s.emailCodesEveryday,
      outsideMembersAllowed: s.outsideMembersAllowed,
    };
  }

  /** Set up, not set up, or failing (set up but its secret cannot be opened with the protected key). For the Settings hub. */
  async connectionStates(): Promise<{ microsoft: ConnectionState; google: ConnectionState }> {
    const s = await load(this.pool);
    const state = async (provider: SignInProvider, ready: boolean): Promise<ConnectionState> => {
      if (!ready) return 'not_set_up';
      try {
        await this.providerSecret(provider);
        return 'set_up';
      } catch (e) {
        if (e instanceof SignInSecretUnreadable || e instanceof ConflictException) return 'failing';
        throw e;
      }
    };
    return { microsoft: await state('microsoft', microsoftReady(s)), google: await state('google', googleReady(s)) };
  }

  /** The opened client secret, for the provider sign-in code only. Never logged or returned to a page. */
  async providerSecret(provider: SignInProvider): Promise<string> {
    if (!this.protectedKey) throw new ConflictException(NO_PROTECTED_KEY);
    const p = provider; // 'microsoft' | 'google' are the column prefixes
    const r = (
      await this.pool.query<SecretCols>(
        `SELECT ${p}_secret_ciphertext AS ciphertext, ${p}_secret_nonce AS nonce, ${p}_secret_tag AS tag, ${p}_secret_key_id AS key_id FROM sign_in_settings`,
      )
    ).rows[0];
    if (!r || !r.ciphertext || !r.nonce || !r.tag || !r.key_id) throw new SignInSecretUnreadable();
    return openSignInSecret(this.protectedKey, { ciphertext: r.ciphertext, nonce: r.nonce, tag: r.tag, keyId: r.key_id }, provider);
  }

  async saveMicrosoft(input: { tenantId: string; clientId: string; acceptsOtherOrganisations: boolean }, reason: string, user: AuthUser) {
    await this.change(user, reason, (before) => {
      const microsoft = { ...before.microsoft, ...input };
      const after = { ...before, microsoft };
      this.refuseLosingOutsiders(before, after);
      const sets: Sets = {};
      const fields: string[] = [];
      if (before.microsoft.tenantId !== input.tenantId) (sets.microsoft_tenant_id = input.tenantId), fields.push('microsoftTenantId');
      if (before.microsoft.clientId !== input.clientId) (sets.microsoft_client_id = input.clientId), fields.push('microsoftClientId');
      if (before.microsoft.acceptsOtherOrganisations !== input.acceptsOtherOrganisations) {
        sets.microsoft_accepts_other_orgs = input.acceptsOtherOrganisations;
        fields.push('microsoftAcceptsOtherOrganisations');
      }
      return { sets, fields, after };
    });
    return this.view();
  }

  async saveGoogle(input: { clientId: string }, reason: string, user: AuthUser) {
    await this.change(user, reason, (before) => {
      const after = { ...before, google: { ...before.google, clientId: input.clientId } };
      const changed = before.google.clientId !== input.clientId;
      return { sets: changed ? { google_client_id: input.clientId } : {}, fields: changed ? ['googleClientId'] : [], after };
    });
    return this.view();
  }

  async saveSecret(provider: SignInProvider, clientSecret: string, reason: string, user: AuthUser) {
    if (!this.protectedKey) throw new ConflictException(NO_PROTECTED_KEY);
    const sealed = sealSignInSecret(this.protectedKey, clientSecret, provider);
    await this.change(user, reason, (before) => ({
      sets: {
        [`${provider}_secret_ciphertext`]: sealed.ciphertext,
        [`${provider}_secret_nonce`]: sealed.nonce,
        [`${provider}_secret_tag`]: sealed.tag,
        [`${provider}_secret_key_id`]: sealed.keyId,
      },
      fields: [`${provider}Secret`],
      after: { ...before, [provider]: { ...before[provider], hasSecret: true } } as SignInSettings,
    }));
    return this.view();
  }

  async remove(provider: SignInProvider, reason: string, user: AuthUser) {
    await this.change(user, reason, (before) => {
      const c = before[provider];
      const unset = !c.clientId && !c.hasSecret && (provider === 'google' || (!before.microsoft.tenantId && !before.microsoft.acceptsOtherOrganisations));
      if (unset) return { sets: {}, fields: [], after: before };
      if (provider === 'microsoft' && !before.emailCodesEveryday) throw new ConflictException(MICROSOFT_REMOVE_REFUSED);
      const after: SignInSettings =
        provider === 'microsoft'
          ? { ...before, microsoft: { tenantId: null, clientId: null, acceptsOtherOrganisations: false, hasSecret: false } }
          : { ...before, google: { clientId: null, hasSecret: false } };
      this.refuseLosingOutsiders(before, after);
      const sets: Sets =
        provider === 'microsoft'
          ? { microsoft_tenant_id: null, microsoft_client_id: null, microsoft_accepts_other_orgs: false }
          : { google_client_id: null };
      for (const c of ['ciphertext', 'nonce', 'tag', 'key_id']) sets[`${provider}_secret_${c}`] = null;
      return { sets, fields: [`${provider}Removed`], after };
    });
    return this.view();
  }

  async setEmailCodes(everyday: boolean, reason: string, user: AuthUser, sessionId: string) {
    await this.change(user, reason, async (before) => {
      if (!everyday && before.emailCodesEveryday) {
        if (!microsoftReady(before)) throw new ConflictException(CODES_OFF_NEEDS_MICROSOFT);
        if ((await this.auth.sessionMethod(sessionId)) !== 'microsoft') throw new ConflictException(CODES_OFF_NEEDS_MICROSOFT_SESSION);
      }
      const changed = before.emailCodesEveryday !== everyday;
      return { sets: changed ? { email_codes_everyday: everyday } : {}, fields: changed ? ['emailCodesEveryday'] : [], after: { ...before, emailCodesEveryday: everyday } };
    });
    return this.view();
  }

  async setOutsideMembers(allowed: boolean, reason: string, user: AuthUser) {
    await this.change(user, reason, (before) => {
      if (allowed && !before.outsideMembersAllowed && !outsiderProviderReady(before)) throw new ConflictException(OUTSIDE_NEEDS_PROVIDER);
      const changed = before.outsideMembersAllowed !== allowed;
      return { sets: changed ? { outside_members_allowed: allowed } : {}, fields: changed ? ['outsideMembersAllowed'] : [], after: { ...before, outsideMembersAllowed: allowed } };
    });
    return this.view();
  }

  /** Shown before the switch is turned Off (spec 5.1): who is affected. */
  async preview(): Promise<{ activeOrScheduled: number; openInvitations: number }> {
    const now = this.clock();
    const today = todayUtc8(now);
    const memberships = (
      await this.pool.query<{ userId: string; role: ProjectRole; startsOn: string; expiresOn: string | null; revokedAt: Date | null; heldAt: Date | null; restoredAt: Date | null }>(
        `SELECT m.user_id AS "userId", m.role, to_char(m.starts_on, 'YYYY-MM-DD') AS "startsOn", to_char(m.expires_on, 'YYYY-MM-DD') AS "expiresOn",
                m.revoked_at AS "revokedAt", m.held_at AS "heldAt", m.restored_at AS "restoredAt"
           FROM memberships m JOIN users u ON u.id = m.user_id
          WHERE u.outside AND m.revoked_at IS NULL`,
      )
    ).rows;
    const activeOrScheduled = new Set(
      memberships.filter((m) => {
        const state = membershipState(m, today);
        return state === 'active' || state === 'scheduled';
      }).map((m) => m.userId),
    ).size;
    const openInvitations = (
      await this.pool.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM invitations i
          WHERE i.status = 'invited' AND i.expires_at > $1
            AND NOT EXISTS (SELECT 1 FROM eligible_domains d WHERE d.removed_at IS NULL AND lower(d.domain) = lower(split_part(i.email, '@', 2)))`,
        [now],
      )
    ).rows[0].n;
    return { activeOrScheduled, openInvitations };
  }

  private refuseLosingOutsiders(before: SignInSettings, after: SignInSettings): void {
    if (before.outsideMembersAllowed && outsiderProviderReady(before) && !outsiderProviderReady(after)) throw new ConflictException(LAST_OUTSIDER_REFUSED);
  }

  /**
   * One change under a lock on the single settings row: `work` decides (and may refuse), then the columns are set and
   * one audit row records the changed keys and the reason, never a secret. Nothing is written when nothing changed.
   */
  private async change(
    user: AuthUser,
    reason: string,
    work: (before: SignInSettings) => { sets: Sets; fields: string[]; after: SignInSettings } | Promise<{ sets: Sets; fields: string[]; after: SignInSettings }>,
  ): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT 1 FROM sign_in_settings FOR UPDATE`);
      const before = await load(client);
      const { sets, fields, after } = await work(before);
      const cols = Object.keys(sets);
      if (cols.length > 0) {
        const at = this.clock();
        const assignments = cols.map((c, i) => `${c} = $${i + 3}`);
        await client.query(`UPDATE sign_in_settings SET ${assignments.join(', ')}, updated_by = $1, updated_at = $2`, [user.id, at, ...cols.map((c) => sets[c])]);
        await writeAudit(client, {
          at,
          action: 'sign_in_settings.changed',
          actorUserId: user.id,
          subjectType: 'sign_in_settings',
          detail: { fields, reason, previous: before, next: after },
        });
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
