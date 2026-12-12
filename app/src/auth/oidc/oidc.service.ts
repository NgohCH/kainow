import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { BadRequestException, ForbiddenException, Inject, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { Configuration, IDToken } from 'openid-client';
import type { Pool, PoolClient } from 'pg';
import { writeAudit } from '../../audit/audit';
import { uuidv7 } from '../../common/uuid7';
import { APP_CONFIG, type AppConfig } from '../../config';
import { PG_POOL } from '../../db/database.module';
import { setupLapsed } from '../../organisation/setup-accept';
import { notifyAdmins } from '../../ops/notify';
import { isOrganisationAddress, outsideMembersAllowed } from '../../people/outside';
import {
  AuthService, SIGN_IN_STATUSES, accountForInvitation, findUserByEmail, findUserById, normaliseEmail, toAuthUser,
  type SignInResult, type UserRow,
} from '../auth.service';
import { can } from '../permissions';
import { startSession, tokenHash } from '../session-start';
import type { SignInProvider } from '../sign-in-secret';
import { SignInSettingsService, googleReady, microsoftReady, type SignInSettings } from '../sign-in-settings.service';
import { CLOCK, CODE_SENDER, type AuthContext, type Clock, type CodeSender } from '../tokens';
import { decideLink, type LinkToken } from './link-rules';
import { OidcProviders, openIdClient } from './providers';
import { secondCheckReported } from './second-check';

/**
 * Why a provider sign-in did not start a session, as the sign-in page is told (`#/sign-in?failed=<reason>`). `provider`:
 * Microsoft or Google could not be reached, or refused Kainow's request; `busy`: too many sign-ins at once.
 */
export type FailureReason = 'account' | 'staff_use_microsoft' | 'link_code' | 'expired' | 'provider' | 'busy';

/** Why an Administrator's Microsoft Test was refused, as the Sign-in settings page is told (`?test=failed&reason=<reason>`). */
type TestRefusal = 'account' | 'tenant' | 'other_user' | 'expired';
const TEST_REFUSAL: Partial<Record<string, TestRefusal>> = { not_same_user: 'other_user', staff_use_microsoft: 'tenant', expired: 'expired' };

/** The in-app notice to Enterprise Administrators when a provider fails ordinary sign-ins (at most one an hour per provider). */
export const PROVIDER_FAILING_KIND: Record<SignInProvider, string> = { microsoft: 'sign_in_microsoft_failing', google: 'sign_in_google_failing' };
const PROVIDER_FAILING_TEXT: Record<SignInProvider, string> = {
  microsoft: 'Sign-in with Microsoft is not working: Kainow could not reach Microsoft, or Microsoft refused the request. Check the Sign-in settings and run the Test.',
  google: 'Sign-in with Google is not working: Kainow could not reach Google, or Google refused the request. Check the Sign-in settings and run the Test.',
};

export type SignInPurpose = 'sign_in' | 'test';

/** The short-lived cookie that names the pending link while the person types the emailed proof. */
export const LINK_COOKIE = 'kainow_link';
/** The short-lived cookie that binds a sign-in request to the browser that started it (no login forgery). */
export const BROWSER_COOKIE = 'kainow_oidc';
/** At most this many address-proof codes per provider account per hour (review I1). */
export const LINK_CODES_PER_HOUR = 3;
/** Across all provider accounts claiming one person's address, so rotating subjects gains nothing (review R2-I1). */
export const LINK_CODES_PER_USER_HOUR = 6;
/** This many codes of one person dying of wrong tries within an hour stops new codes for the lockout period. */
export const DEAD_LINK_CODES_PER_USER = 2;
/** A sign-in request lives this long and is used once (spec 6.3). */
export const REQUEST_MINUTES = 10;
export const SCOPE = 'openid email profile';
/** Asks Google for the authentication methods used (its "security bundle"; spec 6.5). */
export const GOOGLE_CLAIMS = JSON.stringify({ id_token: { amr: { essential: true } } });

const NOT_SET_UP = 'This way of signing in is not set up.';
const UNREACHABLE = 'Signing in with this provider is not working right now. Try again later, or ask an Administrator.';

export function parseProvider(raw: unknown): SignInProvider {
  if (raw === 'microsoft' || raw === 'google') return raw;
  throw new NotFoundException();
}

export function parsePurpose(raw: unknown): SignInPurpose {
  if (raw === undefined || raw === 'sign_in') return 'sign_in';
  if (raw === 'test') return 'test';
  throw new BadRequestException('purpose must be sign_in or test.');
}

/** Only a route inside Kainow's own page: starts with `#/`, and holds no `//`, backslash or control character. */
export function safeReturnTo(raw: unknown): string {
  return typeof raw === 'string' && raw.length <= 500 && raw.startsWith('#/') && !raw.includes('//') && !raw.includes('\\') && !/[\u0000-\u001f\u007f]/.test(raw)
    ? raw
    : '#/';
}

/** What the callback does to the browser: where it goes next, and the cookie it gets, if any. */
export interface CallbackOutcome {
  location: string;
  /**
   * True once the request was found and the browser-binding cookie matched it: only then is that cookie cleared, so a
   * stray or cross-site callback cannot wipe a sign-in in flight in this browser (review R2-M2).
   */
  clearBrowser?: boolean;
  session?: { token: string; expiresAt: Date };
  /** The value of the link cookie, when the emailed proof was sent. */
  link?: string;
}

/** The provider account, as read from a verified ID token. */
interface Identity {
  provider: SignInProvider;
  issuer: string;
  subject: string;
  tenantId: string | null;
  /** Lower-cased; null when the token gives no usable address. */
  email: string | null;
  emailVerified: boolean;
  secondCheck: boolean | null;
}

interface RequestRow {
  id: string;
  nonce: string;
  code_verifier: string;
  purpose: 'sign_in' | 'link' | 'test';
  return_to: string;
  user_id: string | null;
  created_at: Date;
  browser_hash: string;
}

interface LinkRow {
  id: string;
  user_id: string;
  provider: SignInProvider;
  issuer: string;
  subject: string;
  tenant_id: string | null;
  code_hash: string;
  second_check_reported: boolean | null;
  return_to: string | null;
  attempts: number;
  expires_at: Date;
  consumed_at: Date | null;
}

const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const sameTenant = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Why the code exchange or the token failed: the provider could not be reached, it refused us, or the token was bad. */
type VerifyFailure = 'provider_unreachable' | 'provider_rejected' | 'token_invalid';
const TEST_REASON: Record<VerifyFailure, string> = { provider_unreachable: 'unreachable', provider_rejected: 'rejected', token_invalid: 'token' };

class VerifyFailed extends Error {
  constructor(
    readonly kind: VerifyFailure,
    /** The error's class and code only: never a secret, a token or an address. */
    readonly detail: string,
  ) {
    super(kind);
  }
}

/** Sorts an openid-client failure (review I2). Only names and OAuth error codes are read, never messages or bodies. */
function classify(err: unknown, client: typeof import('openid-client')): VerifyFailed {
  if (err instanceof VerifyFailed) return err;
  const e = err as { name?: string; code?: string; error?: string; cause?: unknown };
  const detail = [e?.name ?? typeof err, e?.code, e?.error].filter(Boolean).join(' ');
  if (err instanceof client.ResponseBodyError) {
    return new VerifyFailed(err.error === 'invalid_grant' ? 'token_invalid' : 'provider_rejected', detail);
  }
  if (err instanceof client.AuthorizationResponseError) return new VerifyFailed('provider_rejected', detail);
  if (err instanceof TypeError) return new VerifyFailed('provider_unreachable', detail); // fetch failed: network
  const unreachable = ['OAUTH_TIMEOUT', 'OAUTH_ABORT', 'OAUTH_RESPONSE_IS_NOT_CONFORM', 'OAUTH_RESPONSE_IS_NOT_JSON'];
  if (e?.code && unreachable.includes(e.code)) return new VerifyFailed('provider_unreachable', detail);
  return new VerifyFailed('token_invalid', detail);
}

/** A refusal decided inside the sign-in transaction: committed (with its audit row), then answered. */
class Refused {
  constructor(
    readonly reason: FailureReason,
    readonly audit: string,
    readonly userId: string | null,
  ) {}
}

/**
 * Sign-in with Microsoft or Google (spec 6.1, 6.3, 6.5, 6.6, 7): OpenID Connect authorisation code with PKCE, the
 * request kept server-side (state hashed, nonce, verifier; ten minutes, used once), the ID token verified by
 * openid-client, then the person found by their link or their invited address, the link rules applied, and a session
 * started exactly as an emailed code does. No provider token is kept. Every refusal is audited without the address.
 */
@Injectable()
export class OidcService {
  private readonly log = new Logger('ProviderSignIn');

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CODE_SENDER) private readonly sender: CodeSender,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly settings: SignInSettingsService,
    private readonly providers: OidcProviders,
    private readonly auth: AuthService,
  ) {}

  private get base(): string {
    return this.config.appUrl.replace(/\/+$/, '');
  }

  /** The redirect address registered with the provider (shown on the Sign-in settings page). */
  redirectUri(provider: SignInProvider): string {
    return `${this.base}/api/auth/oidc/${provider}/callback`;
  }

  /**
   * Stores the request and returns where to send the browser, with the value for the browser-binding cookie. Only its
   * hash is kept; the callback is accepted only from the browser holding it. A test needs a signed-in Enterprise
   * Administrator.
   */
  async start(provider: SignInProvider, purpose: SignInPurpose, rawReturnTo: unknown, auth: AuthContext | null): Promise<{ url: string; browser: string }> {
    if (purpose === 'test' && !(auth && can(auth.user.role, 'organisation.manage'))) throw new ForbiddenException();
    const now = this.clock();
    const settings = await this.settings.current();
    const config = await this.configuration(provider, settings).catch(() => {
      throw new ServiceUnavailableException(UNREACHABLE);
    });
    if (!config) throw new NotFoundException(NOT_SET_UP);
    const client = await openIdClient();
    const state = client.randomState();
    const nonce = client.randomNonce();
    const verifier = client.randomPKCECodeVerifier();
    const challenge = await client.calculatePKCECodeChallenge(verifier);
    const browser = randomBytes(32).toString('base64url');
    // Used and lapsed requests are removed as new ones come (spec 9.1); so is the page address (it may hold an
    // invitation token) of every link code that is used, replaced, dead of wrong tries or expired.
    await this.pool.query(`DELETE FROM oidc_requests WHERE used_at IS NOT NULL OR created_at < $1`, [new Date(now.getTime() - REQUEST_MINUTES * 60_000)]);
    await this.pool.query(`UPDATE link_codes SET return_to = NULL WHERE return_to IS NOT NULL AND (consumed_at IS NOT NULL OR expires_at <= $1)`, [now]);
    await this.pool.query(
      `INSERT INTO oidc_requests (id, state_hash, browser_hash, nonce, code_verifier, provider, purpose, return_to, user_id, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [uuidv7(now.getTime()), tokenHash(state), tokenHash(browser), nonce, verifier, provider, purpose, safeReturnTo(rawReturnTo), purpose === 'test' ? auth?.user.id : null, now],
    );
    const parameters: Record<string, string> = {
      redirect_uri: this.redirectUri(provider),
      scope: SCOPE,
      state,
      nonce,
      code_challenge: challenge,
      code_challenge_method: 'S256',
    };
    if (provider === 'google') parameters.claims = GOOGLE_CLAIMS;
    return { url: client.buildAuthorizationUrl(config, parameters).href, browser };
  }

  /**
   * The provider's answer. `search` is the callback's query string. `cookies.browser` is the browser-binding cookie set
   * at start: without it, or with another browser's, the answer is refused (review C1: no login forgery, so nobody can
   * finish their own provider sign-in in someone else's browser). `cookies.session` is the browser's current session,
   * ended when Microsoft's Test renews the Administrator's session.
   */
  async callback(provider: SignInProvider, search: string, cookies: { session?: string; browser?: string } = {}): Promise<CallbackOutcome> {
    const sessionToken = cookies.session;
    const now = this.clock();
    const query = new URLSearchParams(search);
    const state = query.get('state');
    const request = state
      ? (
          await this.pool.query<RequestRow>(
            `UPDATE oidc_requests SET used_at = $3 WHERE state_hash = $1 AND provider = $2 AND used_at IS NULL
             RETURNING id, nonce, code_verifier, purpose, return_to, user_id, created_at, browser_hash`,
            [tokenHash(state), provider, now],
          )
        ).rows[0]
      : undefined;
    if (!state || !request) return this.refuse(this.pool, provider, new Refused('expired', 'expired', null));
    if (!cookies.browser || !safeEqual(tokenHash(cookies.browser), request.browser_hash)) {
      return this.refuse(this.pool, provider, new Refused('expired', 'browser_mismatch', request.user_id));
    }
    return { ...(await this.boundCallback(provider, query, state, request, sessionToken, now)), clearBrowser: true };
  }

  /** The rest of the callback, for a request this browser started. */
  private async boundCallback(
    provider: SignInProvider,
    query: URLSearchParams,
    state: string,
    request: RequestRow,
    sessionToken: string | undefined,
    now: Date,
  ): Promise<CallbackOutcome> {
    if (now.getTime() - request.created_at.getTime() > REQUEST_MINUTES * 60_000) {
      return this.refuse(this.pool, provider, new Refused('expired', 'expired', request.user_id), request.purpose);
    }

    const settings = await this.settings.current();
    let identity: Identity;
    try {
      identity = await this.verify(provider, settings, query, state, request);
    } catch (err) {
      const client = await openIdClient();
      const failure = classify(err, client);
      this.log.warn(`${provider} sign-in failed: ${failure.kind} (${failure.detail})`);
      await this.audit(this.pool, now, provider, failure.kind, request.user_id);
      // An Administrator testing the connection is told which kind of failure, to put it right (review I2).
      if (request.purpose === 'test') return { location: `${this.base}/#/settings/sign-in?test=failed&reason=${TEST_REASON[failure.kind]}` };
      if (failure.kind === 'token_invalid') return { location: this.failed('account') };
      // The connection, not the person, is at fault: the person is told so, and the Administrators once an hour (M1).
      await this.noticeProviderFailing(provider, now);
      return { location: this.failed('provider') };
    }

    if (request.purpose === 'test' && provider === 'google') {
      // Google's Test checks the connection only: it links nothing and starts nothing (spec 6.6).
      await writeAudit(this.pool, { at: now, action: 'auth.provider_tested', actorUserId: request.user_id, detail: { method: provider } });
      return { location: `${this.base}/#/settings/sign-in?googleTest=ok&address=${encodeURIComponent(identity.email ?? '')}` };
    }

    let sendCode: { email: string; code: string } | null = null;
    const outcome = await this.tx(async (c): Promise<CallbackOutcome> => {
      try {
        const { user, linked } = await this.findAccount(c, identity, now);
        await this.refuseUnusable(c, user, now);
        if (request.purpose === 'test' && user.id !== request.user_id) throw new Refused('account', 'not_same_user', user.id);
        const decision = decideLink({ outside: user.outside, linked }, this.linkToken(identity), { tenantId: settings.microsoft.tenantId });
        if (decision === 'staff_use_microsoft') throw new Refused('staff_use_microsoft', 'staff_use_microsoft', user.id);
        // An organisation account first matched through the tenant must also have its address on an approved domain (M4).
        if (decision === 'link' && !user.outside && !linked && !(await isOrganisationAddress(c, user.email))) {
          throw new Refused('staff_use_microsoft', 'staff_use_microsoft', user.id);
        }
        if (decision === 'account') throw new Refused('account', provider === 'google' ? 'email_unverified' : 'organisation_tenant', user.id);
        if (decision === 'needs_proof') {
          const pending = await this.pendingLink(c, user, identity, now, request.return_to);
          sendCode = pending.send ? { email: user.email, code: pending.send } : null;
          await this.audit(c, now, provider, 'link_code', user.id);
          return { location: this.failed('link_code'), link: this.linkCookieValue(pending.id) };
        }
        if (linked) {
          await c.query(
            `UPDATE user_identities SET last_used_at = $4 WHERE provider = $1 AND issuer = $2 AND subject = $3 AND unlinked_at IS NULL`,
            [identity.provider, identity.issuer, identity.subject, now],
          );
        } else {
          await this.link(c, user, identity, now);
        }
        // The browser's session ends: Microsoft's Test renews the Administrator's own; any other is someone else's (M8).
        if (sessionToken) await this.endBrowserSession(c, sessionToken, now);
        const session = await startSession(c, user, provider, identity.secondCheck, now, this.config.auth.sessionHours);
        const to = request.return_to === '#/' ? `${this.base}/#/signed-in` : `${this.base}/#/signed-in?returnTo=${encodeURIComponent(request.return_to)}`;
        return { location: to, session: { token: session.token, expiresAt: session.expiresAt } };
      } catch (e) {
        if (e instanceof Refused) return this.refuse(c, provider, e, request.purpose);
        throw e;
      }
    }).catch(async (e) => {
      // Two sign-ins racing to link the same provider account: the loser is refused, not failed.
      if ((e as { code?: string }).code === '23505') return this.refuse(this.pool, provider, new Refused('account', 'already_linked', null), request.purpose);
      throw e;
    });

    const pending = sendCode as { email: string; code: string } | null;
    if (pending) {
      try {
        await this.sender.sendLinkCode(pending.email, pending.code, this.config.auth.codeTtlMinutes, provider === 'microsoft' ? 'Microsoft' : 'Google');
      } catch {
        console.error('An address-proof code could not be delivered');
        await writeAudit(this.pool, { at: now, action: 'auth.code_send_failed', detail: { method: provider } });
      }
    }
    return outcome;
  }

  /**
   * The one-time address proof (spec 7): the code emailed to the Kainow address links the waiting provider account and
   * signs the person in. Ten minutes and five tries (D66); used once. Returns null on any failure. `sessionToken` is the
   * browser's current session, ended when the new one starts (M8). `returnTo` is the page the sign-in started from (I1).
   */
  async linkCode(cookieValue: string | undefined, rawCode: unknown, sessionToken?: string): Promise<(SignInResult & { returnTo: string }) | null> {
    const now = this.clock();
    const code = typeof rawCode === 'string' ? rawCode.trim() : '';
    const id = this.linkIdFrom(cookieValue);
    if (!id || !/^\d{6}$/.test(code)) return null;
    const settings = await this.settings.current();
    return this.tx(async (c) => {
      const row = (await c.query<LinkRow>(`SELECT * FROM link_codes WHERE id = $1 FOR UPDATE`, [id])).rows[0];
      if (!row) return null;
      const fail = async (reason: string) => {
        await this.audit(c, now, row.provider, reason, row.user_id);
        return null;
      };
      if (row.consumed_at || row.expires_at <= now) return fail('no_valid_code');
      if (!safeEqual(row.code_hash, this.hashLinkCode(row.id, code))) {
        const attempts = row.attempts + 1;
        const dies = attempts >= this.config.auth.maxCodeAttempts;
        await c.query(`UPDATE link_codes SET attempts = $2, consumed_at = $3, return_to = CASE WHEN $4 THEN NULL ELSE return_to END WHERE id = $1`, [
          row.id, attempts, dies ? now : null, dies,
        ]);
        return fail('wrong_code');
      }
      // Used once; the page address it kept (row.return_to, read above) is not kept any longer.
      await c.query(`UPDATE link_codes SET consumed_at = $2, return_to = NULL WHERE id = $1`, [row.id, now]);
      const user = await findUserById(c, row.user_id, true);
      try {
        if (!user) throw new Refused('account', 'unknown', null);
        await this.refuseUnusable(c, user, now);
        // As at the callback: an outsider who was only invited may link only while outside invitations are acceptable (M3).
        if (user.outside && user.status === 'invited' && !(await outsideMembersAllowed(c))) throw new Refused('account', 'link_refused', user.id);
        const identity: Identity = {
          provider: row.provider, issuer: row.issuer, subject: row.subject, tenantId: row.tenant_id, email: user.email, emailVerified: false, secondCheck: null,
        };
        // The rules are asked again: the person's mark, or the settings, may have changed while the code was waiting.
        if (decideLink({ outside: user.outside, linked: false }, this.linkToken(identity), { tenantId: settings.microsoft.tenantId }) !== 'needs_proof') {
          throw new Refused('account', 'link_refused', user.id);
        }
        // A foreign-tenant Microsoft account is no longer accepted once "Accepts other organisations" is Off (review M3).
        if (row.provider === 'microsoft' && !settings.microsoft.acceptsOtherOrganisations && !sameTenant(row.tenant_id, settings.microsoft.tenantId)) {
          throw new Refused('account', 'link_refused', user.id);
        }
        await this.link(c, user, identity, now);
        if (sessionToken) await this.endBrowserSession(c, sessionToken, now);
        // The provider's report of a second check was kept with the code (review M5).
        const session = await startSession(c, user, row.provider, row.second_check_reported, now, this.config.auth.sessionHours);
        return { token: session.token, expiresAt: session.expiresAt, user: toAuthUser(user), returnTo: safeReturnTo(row.return_to) };
      } catch (e) {
        if (e instanceof Refused) return fail(e.audit);
        throw e;
      }
    }).catch((e) => {
      if ((e as { code?: string }).code === '23505') return null;
      throw e;
    });
  }

  /** The configuration for a provider that is set up, or null when it is not. Throws when it cannot be reached. */
  private async configuration(provider: SignInProvider, s: SignInSettings): Promise<Configuration | null> {
    if (provider === 'microsoft' ? !microsoftReady(s) : !googleReady(s)) return null;
    const clientId = (provider === 'microsoft' ? s.microsoft.clientId : s.google.clientId) as string;
    // With "Accepts other organisations" Kainow uses Microsoft's `common` endpoint; otherwise the tenant's own.
    // Lower-cased, as Microsoft writes tenant IDs in its issuers (review M1).
    const tenant = s.microsoft.acceptsOtherOrganisations ? 'common' : (s.microsoft.tenantId as string).toLowerCase();
    const secret = await this.settings.providerSecret(provider);
    return this.providers.configuration(this.providers.issuerFor(provider, tenant), clientId, secret);
  }

  /**
   * Exchanges the code and has openid-client verify the ID token (signature, issuer, audience, expiry, nonce; state and
   * PKCE). For Microsoft's `common` endpoint openid-client builds the expected issuer from the token's own `tid`; the
   * issuer is then checked again here against the same rule, and the tenant against the setting.
   */
  private async verify(provider: SignInProvider, s: SignInSettings, query: URLSearchParams, state: string, request: RequestRow): Promise<Identity> {
    // Not set up any more, or the provider's metadata cannot be fetched: the connection, not the person, is at fault.
    const config = await this.configuration(provider, s).catch((err: unknown) => {
      throw new VerifyFailed('provider_unreachable', [(err as Error)?.name, (err as { code?: string })?.code].filter(Boolean).join(' '));
    });
    if (!config) throw new VerifyFailed('provider_unreachable', 'not_set_up');
    const client = await openIdClient();
    const bad = (detail: string) => new VerifyFailed('token_invalid', detail);
    const current = new URL(this.redirectUri(provider));
    current.search = query.toString();
    const tokens = await client.authorizationCodeGrant(config, current, {
      expectedState: state,
      expectedNonce: request.nonce,
      pkceCodeVerifier: request.code_verifier,
      idTokenExpected: true,
    });
    const claims = tokens.claims() as (IDToken & Record<string, unknown>) | undefined;
    if (!claims) throw bad('no_id_token');
    const secondCheck = secondCheckReported(claims);
    if (provider === 'microsoft') {
      const tid = str(claims.tid);
      const oid = str(claims.oid);
      if (!tid || !oid || claims.iss !== this.providers.issuers.microsoft(tid)) throw bad('issuer_or_tenant');
      if (!s.microsoft.acceptsOtherOrganisations && !sameTenant(tid, s.microsoft.tenantId)) throw bad('tenant');
      // The organisation's own tenant vouches for preferred_username; any other tenant only for `email`.
      const email = normaliseEmail(claims.email) ?? (sameTenant(tid, s.microsoft.tenantId) ? normaliseEmail(claims.preferred_username) : null);
      return { provider, issuer: claims.iss, subject: oid, tenantId: tid, email, emailVerified: false, secondCheck };
    }
    if (claims.iss !== this.providers.issuers.google || !str(claims.sub)) throw bad('issuer');
    return { provider, issuer: claims.iss, subject: claims.sub, tenantId: null, email: normaliseEmail(claims.email), emailVerified: claims.email_verified === true, secondCheck };
  }

  /** Spec 7: the live link for this provider account; else the invited address (an account, or an open invitation). */
  private async findAccount(c: PoolClient, identity: Identity, now: Date): Promise<{ user: UserRow; linked: boolean }> {
    const link = (
      await c.query<{ user_id: string }>(
        `SELECT user_id FROM user_identities WHERE provider = $1 AND issuer = $2 AND subject = $3 AND unlinked_at IS NULL`,
        [identity.provider, identity.issuer, identity.subject],
      )
    ).rows[0];
    if (link) {
      const user = await findUserById(c, link.user_id, true);
      if (!user) throw new Refused('account', 'unknown', null);
      return { user, linked: true };
    }
    if (!identity.email) throw new Refused('account', 'no_address', null);
    const user =
      (await findUserByEmail(c, identity.email, true)) ??
      ((await accountForInvitation(c, identity.email, now, { organisationDomainsOnly: false })) && (await findUserByEmail(c, identity.email, true)));
    if (!user) throw new Refused('account', 'unknown', null);
    // An outsider who was only invited (never signed in) may sign in while an outside invitation is acceptable (spec 5.2).
    if (user.outside && user.status === 'invited' && !(await outsideMembersAllowed(c))) throw new Refused('account', 'unknown', null);
    // Only the linked provider account signs in to an account (spec 7): another one claiming the address is refused.
    const other = await c.query(`SELECT 1 FROM user_identities WHERE user_id = $1 AND provider = $2 AND unlinked_at IS NULL`, [user.id, identity.provider]);
    if (other.rowCount) throw new Refused('account', 'other_account_linked', user.id);
    return { user, linked: false };
  }

  /**
   * Disabled and setup-lapsed accounts cannot sign in by any method. Wrong emailed codes never stop a Microsoft or Google
   * sign-in: a stranger can type them (pentest P3).
   */
  private async refuseUnusable(c: PoolClient, user: UserRow, now: Date): Promise<void> {
    if (!SIGN_IN_STATUSES.includes(user.status)) throw new Refused('account', 'disabled', user.id);
    if (await setupLapsed(c, user.id, user.status, now)) throw new Refused('account', 'setup_lapsed', user.id);
  }

  private linkToken(identity: Identity): LinkToken {
    return { provider: identity.provider, tid: identity.tenantId, emailVerified: identity.emailVerified };
  }

  private async link(c: PoolClient, user: UserRow, identity: Identity, now: Date): Promise<void> {
    await c.query(
      `INSERT INTO user_identities (id, user_id, provider, issuer, subject, tenant_id, email_at_link, linked_at, last_used_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)`,
      [uuidv7(now.getTime()), user.id, identity.provider, identity.issuer, identity.subject, identity.tenantId, user.email, now],
    );
    await writeAudit(c, { at: now, action: 'auth.identity_linked', actorUserId: user.id, subjectType: 'user', subjectId: user.id, detail: { method: identity.provider } });
  }

  /**
   * The link waiting for the emailed proof, for one provider account (user, provider, issuer, subject). D66 rules, plus
   * limits on guessing across codes (reviews I1 and R2-I1), per provider account and per person:
   * - within the resend gap the open code is kept and nothing is sent again;
   * - at most LINK_CODES_PER_HOUR codes an hour per provider account, and LINK_CODES_PER_USER_HOUR per person (after
   *   that the open code is kept, or the sign-in is refused);
   * - once a provider account's code has died of wrong tries, no new code for it for the lockout period; once
   *   DEAD_LINK_CODES_PER_USER of a person's codes have, none for that person;
   * - one live code per person: a new one ends the others.
   * Signing in with an already linked account never comes here, so it is not affected.
   */
  private async pendingLink(c: PoolClient, user: UserRow, identity: Identity, now: Date, returnTo: string): Promise<{ id: string; send: string | null }> {
    const { codeResendSeconds, lockoutMinutes, maxCodeAttempts, codeTtlMinutes } = this.config.auth;
    const same = [user.id, identity.provider, identity.issuer, identity.subject];
    const SAME = 'user_id = $1 AND provider = $2 AND issuer = $3 AND subject = $4';
    const blocked = await c.query(`SELECT 1 FROM link_codes WHERE ${SAME} AND attempts >= $5 AND consumed_at > $6 LIMIT 1`, [
      ...same,
      maxCodeAttempts,
      new Date(now.getTime() - lockoutMinutes * 60_000),
    ]);
    if (blocked.rowCount) throw new Refused('account', 'link_blocked', user.id);
    // Per person, across subjects: two codes dead of wrong tries within an hour block new codes for the lockout period.
    const dead = (
      await c.query<{ consumed_at: Date }>(
        `SELECT consumed_at FROM link_codes WHERE user_id = $1 AND attempts >= $2 AND consumed_at > $3 ORDER BY consumed_at DESC LIMIT $4`,
        [user.id, maxCodeAttempts, new Date(now.getTime() - (60 + lockoutMinutes) * 60_000), DEAD_LINK_CODES_PER_USER],
      )
    ).rows;
    if (
      dead.length >= DEAD_LINK_CODES_PER_USER &&
      dead[0].consumed_at.getTime() > now.getTime() - lockoutMinutes * 60_000 &&
      dead[0].consumed_at.getTime() - dead[dead.length - 1].consumed_at.getTime() <= 3_600_000
    ) {
      throw new Refused('account', 'link_code_limit', user.id);
    }
    const open = (
      await c.query<{ id: string; created_at: Date }>(
        `SELECT id, created_at FROM link_codes WHERE ${SAME} AND consumed_at IS NULL AND expires_at > $5 ORDER BY created_at DESC LIMIT 1`,
        [...same, now],
      )
    ).rows[0];
    // A kept code returns to the page this latest sign-in started from.
    const keep = async (id: string) => {
      await c.query(`UPDATE link_codes SET return_to = $2 WHERE id = $1`, [id, returnTo]);
      return { id, send: null };
    };
    if (open && open.created_at.getTime() > now.getTime() - codeResendSeconds * 1000) return keep(open.id);
    const issued = (
      await c.query<{ n: number }>(`SELECT count(*)::int AS n FROM link_codes WHERE ${SAME} AND created_at > $5`, [...same, new Date(now.getTime() - 3_600_000)])
    ).rows[0].n;
    const issuedToUser = (
      await c.query<{ n: number }>(`SELECT count(*)::int AS n FROM link_codes WHERE user_id = $1 AND created_at > $2`, [user.id, new Date(now.getTime() - 3_600_000)])
    ).rows[0].n;
    if (issued >= LINK_CODES_PER_HOUR || issuedToUser >= LINK_CODES_PER_USER_HOUR) {
      if (open) return keep(open.id);
      throw new Refused('account', 'link_code_limit', user.id);
    }
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const id = uuidv7(now.getTime());
    // One live link code per person: a new one ends every other open one, whichever provider account it was for.
    await c.query(`UPDATE link_codes SET consumed_at = $2, return_to = NULL WHERE user_id = $1 AND consumed_at IS NULL`, [user.id, now]);
    await c.query(
      `INSERT INTO link_codes (id, user_id, provider, issuer, subject, tenant_id, code_hash, second_check_reported, expires_at, created_at, return_to)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [id, user.id, identity.provider, identity.issuer, identity.subject, identity.tenantId, this.hashLinkCode(id, code), identity.secondCheck,
        new Date(now.getTime() + codeTtlMinutes * 60_000), now, returnTo],
    );
    return { id, send: code };
  }

  /**
   * Ends the session this browser held before the new one starts: the same person's (Microsoft's Test renews it), or
   * someone else's, so a shared browser never keeps the earlier person's session alive behind the new cookie (M8).
   */
  private async endBrowserSession(c: PoolClient, token: string, now: Date): Promise<void> {
    const current = await this.auth.resolveSession(token);
    if (current) await c.query(`UPDATE sessions SET revoked_at = $2 WHERE id = $1 AND revoked_at IS NULL`, [current.sessionId, now]);
  }

  /** Tells the Enterprise Administrators that a provider is failing sign-ins, at most once an hour per provider. Never a secret or an address. */
  private async noticeProviderFailing(provider: SignInProvider, now: Date): Promise<void> {
    const kind = PROVIDER_FAILING_KIND[provider];
    try {
      const recent = await this.pool.query(`SELECT 1 FROM notifications WHERE kind = $1 AND created_at > $2 LIMIT 1`, [kind, new Date(now.getTime() - 3_600_000)]);
      if (recent.rowCount) return;
      await notifyAdmins(this.pool, { kind, summary: PROVIDER_FAILING_TEXT[provider], link: '#/settings/sign-in', now, urgent: true });
    } catch (err) {
      // The person is still told the provider failed: a notice that cannot be queued never turns that into an error page.
      this.log.error(`the notice that ${provider} sign-in is failing could not be queued (${(err as Error)?.name ?? typeof err})`);
    }
  }

  private hashLinkCode(id: string, code: string): string {
    return createHmac('sha256', this.config.authSecret).update(`link:${id}:${code}`).digest('hex');
  }

  /** `<link_codes id>.<keyed digest>`: names the waiting link, and cannot be made up without the server secret. */
  private linkCookieValue(id: string): string {
    return `${id}.${createHmac('sha256', this.config.authSecret).update(`link-cookie:${id}`).digest('base64url')}`;
  }

  private linkIdFrom(value: string | undefined): string | null {
    const dot = value?.indexOf('.') ?? -1;
    if (!value || dot < 1) return null;
    const id = value.slice(0, dot);
    return /^[0-9a-f-]{36}$/.test(id) && safeEqual(value, this.linkCookieValue(id)) ? id : null;
  }

  private failed(reason: FailureReason): string {
    return `${this.base}/#/sign-in?failed=${reason}`;
  }

  private async audit(db: Pool | PoolClient, at: Date, method: SignInProvider, reason: string, userId: string | null): Promise<void> {
    await writeAudit(db, { at, action: 'auth.sign_in_failed', actorUserId: userId, detail: { method, reason } });
  }

  /** Audits the refusal and says where the browser goes: the sign-in page, or for an Administrator's Test, the Sign-in settings page (I3). */
  private async refuse(db: Pool | PoolClient, provider: SignInProvider, r: Refused, purpose?: RequestRow['purpose']): Promise<CallbackOutcome> {
    await this.audit(db, this.clock(), provider, r.audit, r.userId);
    if (purpose === 'test') return { location: `${this.base}/#/settings/sign-in?test=failed&reason=${TEST_REFUSAL[r.audit] ?? 'account'}` };
    return { location: this.failed(r.reason) };
  }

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
