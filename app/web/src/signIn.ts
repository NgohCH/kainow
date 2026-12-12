/** Pure helpers of the sign-in page (spec 6.2, 6.5): the buttons, the failure words, and where a sign-in returns to. */

export interface SignInOptions {
  microsoft: boolean;
  google: boolean;
  emailCodes: boolean;
}
export type SignInContext = 'normal' | 'setup' | 'recovery' | 'invitation';
export type Provider = 'microsoft' | 'google';
export interface SignInChoice {
  kind: Provider | 'email';
  label: string;
}

const ACCOUNT =
  'Kainow could not sign you in with that account. Use the Microsoft or Google account for the address you were invited on, or ask the person who invited you.';
const MESSAGES: Record<string, string> = {
  account: ACCOUNT,
  staff_use_microsoft: "Use your organisation's Microsoft account.",
  link_code: 'We emailed a 6-digit code to the address on your account. Enter it to finish signing in.',
  expired: 'That sign-in took too long. Start again.',
  provider: 'Kainow could not reach Microsoft or Google just now. Try again in a few minutes; if it keeps happening, tell your Administrator.',
  busy: 'Too many sign-ins at once. Wait a minute and try again.',
};

/** What a failed sign-in says. Any reason not listed says the same as "account", so nothing is revealed. */
export const failureMessage = (reason: string): string => (Object.hasOwn(MESSAGES, reason) ? MESSAGES[reason] : ACCOUNT);

/**
 * The buttons, in order: Microsoft, Google (when set up), then the emailed code, which shows only while everyday codes
 * are On or on the setup and recovery pages. Until the options are known only the emailed code shows. An invitation to
 * an outside address never offers the emailed code: external partners do not sign in with one.
 */
export function signInChoices(options: SignInOptions | null, context: SignInContext, invitation: { outside?: boolean } = {}): SignInChoice[] {
  const out: SignInChoice[] = [];
  if (options?.microsoft) out.push({ kind: 'microsoft', label: 'Sign in with Microsoft' });
  if (options?.google) out.push({ kind: 'google', label: 'Sign in with Google' });
  const codes = !options || options.emailCodes || context === 'setup' || context === 'recovery';
  if (codes && !(context === 'invitation' && invitation.outside === true)) out.push({ kind: 'email', label: 'Sign in with an emailed code' });
  return out;
}

/** A page to return to must be inside this app: "#/", no "//" and no backslash. Anything else goes home. */
export function safeReturnTo(raw: string | null | undefined): string {
  if (typeof raw !== 'string' || !raw.startsWith('#/') || raw.includes('//') || raw.includes(String.fromCharCode(92))) return '#/';
  return raw;
}

/** The address that starts a provider sign-in: a sign-in button's, or an Administrator's Test (`purpose` test). */
export function providerUrl(provider: Provider, returnTo: string, purpose: 'sign_in' | 'test' = 'sign_in'): string {
  const back = safeReturnTo(returnTo);
  return `/api/auth/oidc/${provider}/start?purpose=${purpose}${back === '#/' ? '' : `&returnTo=${encodeURIComponent(back)}`}`;
}

const query = (hash: string): URLSearchParams => new URLSearchParams(hash.includes('?') ? hash.slice(hash.indexOf('?') + 1) : '');

/** Where the browser lands after a provider sign-in: the page asked for, or home. Null when the hash is not that landing. */
export function signedInTarget(hash: string): string | null {
  if (hash !== '#/signed-in' && !hash.startsWith('#/signed-in?')) return null;
  return safeReturnTo(query(hash).get('returnTo'));
}

/** The reason on the failure page (`#/sign-in?failed=...`), or null. */
export function hashFailure(hash: string): string | null {
  if (!hash.startsWith('#/sign-in?')) return null;
  return query(hash).get('failed');
}

export const SECOND_CHECK_NOTICE = "Please make sure your Microsoft or Google account has 2-step verification turned on. It protects this project's information.";

/** The first-sign-in notice of an external partner, until they have seen it. */
export const mustShowSecondCheckNotice = (user: { outside?: boolean }, prefs: { notices?: { secondCheck?: boolean } }): boolean =>
  user.outside === true && prefs.notices?.secondCheck !== true;

/** Said when no way to sign in is offered here (every method Off for this page). */
export const NO_METHOD_MESSAGE = 'Ask your Administrator how to sign in.';
/** Said when saving "I have seen the notice" failed: the notice stays closed for this visit. */
export const NOTICE_NOT_SAVED = 'We could not save that you have seen this, so it may appear again the next time you sign in.';

/** The server sends at most one code a minute to an address (its resend gap); asking sooner is quietly ignored. */
export const RESEND_GAP_SECONDS = 60;

/** Whole seconds until "Send a new code" may be used, from when the last code was asked for (browser clock, ms). */
export function resendWaitSeconds(sentAt: number, now: number, gapSeconds: number = RESEND_GAP_SECONDS): number {
  return Math.max(0, Math.ceil((sentAt + gapSeconds * 1000 - now) / 1000));
}

/** Said beside "Send a new code" while it cannot be used yet; null once it can. */
export function resendHint(waitSeconds: number): string | null {
  if (waitSeconds <= 0) return null;
  return `You can ask for a new code in ${waitSeconds} ${waitSeconds === 1 ? 'second' : 'seconds'}.`;
}

/** Said once a new code has been asked for: the same words whether or not the address has an account. */
export const NEW_CODE_SENT = 'If the address has an account, a new code is on its way. Use the newest code: earlier ones no longer work.';
