/** Injection tokens and small shared types for sign-in. */
export const CODE_SENDER = Symbol('CODE_SENDER');
export const CLOCK = Symbol('CLOCK');

export type Clock = () => Date;

/** Delivers a one-time sign-in code. The code is plain text here and must never be logged by callers. */
export interface CodeSender {
  send(email: string, code: string, validForMinutes: number): Promise<void>;
  /** The one-time proof that links a provider account to this Kainow address (spec 7). Worded apart from a sign-in code. */
  sendLinkCode(email: string, code: string, validForMinutes: number, provider: LinkProviderName): Promise<void>;
  /** The one-time link that makes the first Enterprise Administrator, or (kind 'recovery') restores Administrator access. */
  sendSetupInvitation(email: string, link: string, expiresAt: Date, kind?: SetupKind): Promise<void>;
}

/** A setup link makes the first Enterprise Administrator; a recovery link (recover-admin) restores Administrator access. */
export type SetupKind = 'setup' | 'recovery';

/** The provider named in a link-proof email. */
export type LinkProviderName = 'Microsoft' | 'Google';

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  role: string;
  /** True for an external partner: an account made for an address that was not on an approved domain (spec 4.1). */
  outside: boolean;
}

/** Set on the request by the guard once a valid session is found. */
export interface AuthContext {
  user: AuthUser;
  sessionId: string;
}

export const SESSION_COOKIE = 'kainow_session';
