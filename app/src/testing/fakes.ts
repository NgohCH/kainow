import { linkCodeEmail } from '../auth/code-senders';
import type { CodeSender, LinkProviderName, SetupKind } from '../auth/tokens';

/** Environment for tests. Codes are logged, cookies are not Secure, the secret is a throwaway. */
export function testEnv(databaseUrl: string): NodeJS.ProcessEnv {
  return {
    DATABASE_URL: databaseUrl,
    AUTH_SECRET: 'test-only-secret-'.padEnd(48, 'x'),
    LOG_SIGN_IN_CODES: 'true',
    COOKIE_SECURE: 'false',
  };
}

/** Remembers every code instead of sending it, so tests can sign in. */
export class CaptureSender implements CodeSender {
  readonly sent: { email: string; code: string; validForMinutes: number }[] = [];
  failNext = false;

  async send(email: string, code: string, validForMinutes: number): Promise<void> {
    if (this.failNext) {
      this.failNext = false;
      throw new Error('mail server unavailable');
    }
    this.sent.push({ email, code, validForMinutes });
  }

  /** Link-proof codes (spec 7), kept apart from sign-in codes, with the email the person would read. */
  readonly linkCodes: { email: string; code: string; validForMinutes: number; provider: LinkProviderName; subject: string; body: string }[] = [];

  async sendLinkCode(email: string, code: string, validForMinutes: number, provider: LinkProviderName): Promise<void> {
    if (this.failNext) {
      this.failNext = false;
      throw new Error('mail server unavailable');
    }
    this.linkCodes.push({ email, code, validForMinutes, provider, ...linkCodeEmail(code, validForMinutes, provider) });
  }

  lastLinkCode(email: string): string {
    const found = [...this.linkCodes].reverse().find((s) => s.email === email);
    if (!found) throw new Error(`no link code was sent to ${email}`);
    return found.code;
  }

  readonly setupInvitations: { email: string; link: string; expiresAt: Date; kind: SetupKind }[] = [];

  async sendSetupInvitation(email: string, link: string, expiresAt: Date, kind: SetupKind = 'setup'): Promise<void> {
    this.setupInvitations.push({ email, link, expiresAt, kind });
  }

  lastCode(email: string): string {
    const found = [...this.sent].reverse().find((s) => s.email === email);
    if (!found) {
      throw new Error(`no code was sent to ${email}`);
    }
    return found.code;
  }
}

/** A clock the test moves by hand. */
export class FakeClock {
  constructor(public ms: number) {}

  readonly now = (): Date => new Date(this.ms);

  advanceSeconds(seconds: number): void {
    this.ms += seconds * 1000;
  }

  advanceMinutes(minutes: number): void {
    this.ms += minutes * 60_000;
  }
}

/** A six-digit code that is not the given one. */
export function differentCode(code: string): string {
  return String((Number(code) + 1) % 1_000_000).padStart(6, '0');
}

/**
 * A shared-item fan-out nudge that does nothing, for suites that build the app with `createApp` themselves. Without it the
 * app starts a real queue client in the background on start-up; when the test closes the app before that client is ready
 * (the first run on a database without the queue's schema takes seconds to create it), the client starts afterwards and
 * keeps the test process from ever exiting.
 */
export const NO_FAN_OUT_NUDGE = { nudge: async (): Promise<void> => undefined };
