import type { ProtectedKey, Sealed } from '../quarantine/protected-key';

export type SignInProvider = 'microsoft' | 'google';

/** The stored client secret cannot be opened: another protected key, another binding, or changed bytes. Never carries secret text. */
export class SignInSecretUnreadable extends Error {
  constructor() {
    super('The stored sign-in client secret cannot be read.');
    this.name = 'SignInSecretUnreadable';
  }
}

/** The binding of each sealed secret, so one provider's secret cannot be opened as the other's. */
export const SIGN_IN_CONNECTION_IDS: Record<SignInProvider, string> = { microsoft: 'signin-microsoft', google: 'signin-google' };

const aadFor = (connectionId: string): Buffer => Buffer.from(`kainow.signin-secret:${connectionId}`, 'utf8');

export function sealSignInSecret(key: ProtectedKey, secret: string, provider: SignInProvider): Sealed & { keyId: string } {
  return { ...key.encrypt(Buffer.from(secret, 'utf8'), aadFor(SIGN_IN_CONNECTION_IDS[provider])), keyId: key.id };
}

/** Only the sign-in settings service opens these; the plain value is never logged or returned to a page. */
export function openSignInSecret(key: ProtectedKey, sealed: Sealed & { keyId: string }, provider: SignInProvider): string {
  if (sealed.keyId !== key.id) throw new SignInSecretUnreadable();
  try {
    return key.decrypt(sealed, aadFor(SIGN_IN_CONNECTION_IDS[provider])).toString('utf8');
  } catch {
    throw new SignInSecretUnreadable();
  }
}
