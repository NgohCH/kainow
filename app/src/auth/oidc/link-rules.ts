import type { SignInProvider } from '../sign-in-secret';

/** The tenant Microsoft gives every personal (consumer) Microsoft account. */
export const PERSONAL_MICROSOFT_TENANT = '9188040d-6c67-4c5b-b112-36a304b66dad';

/** What decides a link: the Kainow account's mark, and whether this provider account is already the one linked to it. */
export interface LinkAccount {
  outside: boolean;
  linked: boolean;
}

/** What the verified ID token says about where the provider account comes from. */
export interface LinkToken {
  provider: SignInProvider;
  /** Microsoft: the token's `tid`. */
  tid?: string | null;
  /** Google: the token's `email_verified`. */
  emailVerified?: boolean;
}

export type LinkDecision = 'link' | 'needs_proof' | 'staff_use_microsoft' | 'account';

const sameTenant = (a: string | null | undefined, b: string | null | undefined): boolean => !!a && !!b && a.toLowerCase() === b.toLowerCase();

/**
 * Spec 6.1 and 7. Organisation people use Microsoft from the organisation's tenant only. External partners use Google with
 * a verified address, or Microsoft from any other tenant (or a personal account) after a one-time emailed proof; never
 * the organisation's own tenant. A provider account already linked to the Kainow account proved itself when it linked.
 */
export function decideLink(account: LinkAccount, token: LinkToken, settings: { tenantId: string | null }): LinkDecision {
  const ownTenant = token.provider === 'microsoft' && sameTenant(token.tid, settings.tenantId);
  if (!account.outside) return ownTenant ? 'link' : 'staff_use_microsoft';
  if (ownTenant) return 'account';
  if (account.linked) return 'link';
  if (token.provider === 'google') return token.emailVerified === true ? 'link' : 'account';
  return 'needs_proof';
}
