/** Pure helpers of the Sign-in settings page, the External partners box and the people page additions (spec 4.1, 5.1, 6.4 to 6.6). */
import { formatWhen, plural } from './format.ts';
import { providerUrl } from './signIn.ts';

export const SIGN_IN_PAGE = '#/settings/sign-in';
export type Provider = 'microsoft' | 'google';

/** What GET /admin/sign-in returns. Secrets are never part of it: only whether one is saved. */
export interface SignInView {
  microsoft: { tenantId: string | null; clientId: string | null; acceptsOtherOrganisations: boolean; hasSecret: boolean; redirectUri: string };
  google: { clientId: string | null; hasSecret: boolean; redirectUri: string };
  emailCodesEveryday: boolean;
  outsideMembersAllowed: boolean;
  /** How this session was signed in. */
  sessionMethod: 'email_code' | 'microsoft' | 'google';
}

export type ConnectionState = 'Set up' | 'Not set up' | 'Failing';

/** A connection is set up when everything it needs is saved (Microsoft also needs its tenant). Only the Settings hub knows "Failing", so this page never passes it. */
export function connectionState(c: { tenantId?: string | null; clientId: string | null; hasSecret: boolean; failing?: boolean }): ConnectionState {
  const ready = !!c.clientId && c.hasSecret && (!('tenantId' in c) || !!c.tenantId);
  if (!ready) return 'Not set up';
  return c.failing ? 'Failing' : 'Set up';
}

/** What the External partners box shows before the switch is turned Off (spec 5.1). */
export function switchOffSummary(p: { activeOrScheduled: number; openInvitations: number }): string {
  const members = p.activeOrScheduled === 1 ? '1 external partner keeps their place' : `${p.activeOrScheduled} external partners keep their place`;
  const invitations = p.openInvitations === 1 ? '1 open invitation will stop working' : `${plural(p.openInvitations, 'open invitation')} will stop working`;
  return `${members}; ${invitations}.`;
}

/** Test buttons: a real sign-in for Microsoft, a connection check for Google, back to this page. */
export const startTestUrl = (provider: Provider): string => providerUrl(provider, SIGN_IN_PAGE, 'test');

const TEST_FAILURES: Record<string, string> = {
  unreachable: 'The test did not work: Kainow could not reach the provider. Check the address and the network, then try again.',
  rejected: 'The test did not work: the provider rejected the sign-in request. Check the application (client) ID and the client secret, and the redirect address, then try again.',
  token: 'The test did not work: the answer from the provider could not be checked. Check the tenant ID and the application settings, then try again.',
  account: 'The test did not work: Kainow could not sign you in with that Microsoft account. Sign in at Microsoft with your own work account, then try again.',
  tenant: "The test did not work: that Microsoft account is not from your organisation's tenant, or its address is not on an approved domain. Check the tenant ID, and sign in with your work account.",
  other_user: 'The test did not work: you signed in at Microsoft as someone else. Sign in at Microsoft as yourself, then try again.',
  expired: 'The test took too long. Start it again.',
  busy: 'Too many sign-ins at once. Wait a minute and try again.',
};

/** The plain result line a test sign-in leaves in the address (`?test=failed&reason=` or `?googleTest=ok&address=`), or null. */
export function testReturn(hash: string): { ok: boolean; text: string } | null {
  const q = new URLSearchParams(hash.includes('?') ? hash.slice(hash.indexOf('?') + 1) : '');
  if (q.get('googleTest') === 'ok') {
    const address = q.get('address');
    return { ok: true, text: `Google sign-in works.${address ? ` Kainow reached Google as ${address}.` : ''}` };
  }
  if (q.get('test') === 'failed') {
    const reason = q.get('reason') ?? '';
    return { ok: false, text: Object.hasOwn(TEST_FAILURES, reason) ? TEST_FAILURES[reason] : 'The test did not work. Try again.' };
  }
  return null;
}

/**
 * The test result to show: the one in the address, until a change is saved on the page. After a save the old result may
 * no longer be true, so it is not left beside "Saved." (audit L29); a new test gives a new one.
 */
export function visibleTestResult(hash: string, savedSinceTest: boolean): { ok: boolean; text: string } | null {
  return savedSinceTest ? null : testReturn(hash);
}

/** Why the Off choice for everyday emailed codes is unavailable, or null. The server decides in the end and its refusal is shown. */
export function codesOffBlock(s: { microsoftSetUp: boolean; everyday: boolean; sessionMethod: string }): string | null {
  return s.everyday && (!s.microsoftSetUp || s.sessionMethod !== 'microsoft') ? 'Sign in with Microsoft first, so we know it works for you.' : null;
}

export const phoneCheckText = (v: 'confirmed' | 'not_reported' | null | undefined): string | null =>
  v === 'confirmed' ? 'Phone check: confirmed at last sign-in' : v === 'not_reported' ? 'Phone check: not reported' : null;

export const lastSignInText = (at: string | null): string => (at ? `Last sign-in ${formatWhen(at)}` : 'Never signed in');

export const identityWord = (provider: string): string => (provider === 'microsoft' ? 'Microsoft' : provider === 'google' ? 'Google' : provider);
