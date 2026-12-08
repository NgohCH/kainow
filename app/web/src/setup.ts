/** What the page a setup or recovery link opens says (pure, so it can be tested). */
export type SetupKind = 'setup' | 'recovery';
export type SetupState = 'valid' | 'used' | 'expired' | 'superseded';

const USED = 'This setup link has been used. Sign in instead.';
const SETUP_ENDED = 'This setup link is no longer valid. Ask whoever installed Kainow to run the setup command again.';
const RECOVERY_ENDED = 'This link has expired. Ask your recovery custodian to run recover-admin again.';

/** Shown when the link could not be checked at all (the server is starting, the network failed, too many tries): the link may still be good. */
export const NOT_CHECKED = 'Could not check this link. It may still be valid: try again in a moment. Do not ask for a new link yet.';

/**
 * Why checking a link failed. The server answers every known or unknown link with its state, so only a refusal of the
 * request itself (400, 404 and the like) says the link is no good. No status or 0 (the network), 408, 429 and any 5xx
 * (for example 502 while the API starts) say nothing about the link.
 */
export function checkFailure(status: number | null): 'not_checked' | 'invalid' {
  if (status === null || status < 400 || status === 408 || status === 429 || status >= 500) return 'not_checked';
  return 'invalid';
}

export function setupText(kind: SetupKind | undefined): { heading: string; intro: string; message: (state: Exclude<SetupState, 'valid'>) => string } {
  if (kind === 'recovery') {
    return {
      heading: 'Restore Administrator access',
      intro: 'You are restoring Administrator access to Kainow. Sign in with the code Kainow emails you.',
      message: (state) => (state === 'used' ? USED : RECOVERY_ENDED),
    };
  }
  return {
    heading: 'Set up Kainow',
    intro:
      'You are setting up Kainow as its first Enterprise Administrator. Sign in with the code Kainow emails you; you will then set up your organisation.',
    message: (state) => (state === 'used' ? USED : SETUP_ENDED),
  };
}
