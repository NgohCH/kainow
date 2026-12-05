/** The wording of emails that are queued in the outbox (pure: no clock, no database). */
export interface EmailText {
  subject: string;
  body: string;
}

export function invitationEmail(projectName: string, role: string, link: string, expiresAt: Date): EmailText {
  return {
    subject: `You are invited to ${projectName} in Kainow`,
    body:
      `You have been invited to the project "${projectName}" in Kainow as ${role}.\n\n` +
      `Open this link, sign in with the code Kainow emails you, then accept or decline:\n${link}\n\n` +
      `The invitation expires on ${expiresAt.toISOString().slice(0, 16).replace('T', ' ')} UTC.`,
  };
}

/** Which providers an external partner can use, as the organisation has set them up (spec 6.6). */
export interface OutsideProviders {
  google: boolean;
  /** Microsoft set up and accepting accounts from other organisations. */
  microsoft: boolean;
}

/**
 * An invitation to an address outside the organisation: names who invited them and explains, step by step, how to
 * sign in with a Google or Microsoft account that uses their own address, including one made for an address whose
 * mail is not run by Google or Microsoft (spec 5.2). Only the providers the organisation offers are mentioned.
 */
export function outsideInvitationEmail(
  organisationName: string,
  projectName: string,
  role: string,
  email: string,
  link: string,
  signInLink: string,
  expiresAt: Date,
  providers: OutsideProviders = { google: true, microsoft: true },
): EmailText {
  const both = providers.google && providers.microsoft;
  const which = both ? 'a Google or Microsoft account' : providers.google ? 'a Google account' : 'a Microsoft account';
  const button = both ? '"Sign in with Google" or "Sign in with Microsoft"' : providers.google ? '"Sign in with Google"' : '"Sign in with Microsoft"';
  const already = both
    ? 'your company uses Google Workspace or Microsoft 365'
    : providers.google
      ? 'your company uses Google Workspace'
      : 'your company uses Microsoft 365';
  const create: string[] = [];
  if (providers.google) {
    create.push(
      `   - Google: go to https://accounts.google.com/signup and choose the option to use your existing email address, then enter ${email}. Google emails a code to that address to confirm it.`,
    );
  }
  if (providers.microsoft) {
    create.push(
      `   - Microsoft: go to https://signup.live.com and enter ${email} as the account name (do not make a new outlook.com address). Microsoft emails a code to that address to confirm it.`,
    );
  }
  const twoStep: string[] = [];
  if (providers.google) twoStep.push('   - Google: https://myaccount.google.com/signinoptions/twosv');
  if (providers.microsoft) twoStep.push('   - Microsoft: https://account.microsoft.com/security');
  const expires = expiresAt.toISOString().slice(0, 16).replace('T', ' ');
  return {
    subject: `You are invited to ${projectName} in Kainow`,
    body: [
      `${organisationName} has invited you to the project "${projectName}" in Kainow as ${role}.`,
      '',
      'HOW TO SIGN IN',
      `Kainow does not use passwords. You sign in with ${which} whose sign-in name is this email address: ${email}`,
      'You do not need a Gmail or Outlook mailbox: your email stays with your own provider, and the account only proves who you are.',
      '',
      `1. Already have ${which} for ${email} (for example, ${already})? Go to step 3.`,
      `2. If not, create one with this email address. It is free and takes a few minutes:`,
      ...create,
      '3. In that account\'s security settings, turn on 2-step verification and add an authenticator app (Google Authenticator or Microsoft Authenticator) or your phone. This protects the project\'s information.',
      ...twoStep,
      `4. Open Kainow and choose ${button}, signing in as ${email}:`,
      `   ${signInLink}`,
      ...(providers.microsoft
        ? ['   The first time you sign in with Microsoft, Kainow emails a one-time code to this address. Type it in to confirm the address is yours.']
        : []),
      '5. Then open this link to accept or decline the invitation:',
      `   ${link}`,
      '',
      `The invitation expires on ${expires} UTC. If you need help, contact the person who invited you (this mailbox is not read).`,
    ].join('\n'),
  };
}

export function holdAlertEmail(projectName: string, link: string): EmailText {
  return {
    subject: `Kainow: action needed in ${projectName}`,
    body:
      `A member of the project "${projectName}" is On Hold and needs investigating.\n\n` +
      `Open the project's People tab to record a finding and restore or remove the membership:\n${link}`,
  };
}

export function closureNoticeEmail(projectName: string, outcome: string, link: string): EmailText {
  return {
    subject: `${projectName} was closed by its Project Manager`,
    body:
      `The Project Manager closed the project "${projectName}" in Kainow, as you allowed, with the outcome ${outcome}.\n\n` +
      `Open the project to see what was kept outstanding or left unresolved:\n${link}`,
  };
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Mon 9 Nov 2026, 10:00 (UTC+8)". */
function utc8DateTime(at: Date): string {
  const d = new Date(at.getTime() + 8 * 3_600_000);
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${d.toISOString().slice(11, 16)} (UTC+8)`;
}

/**
 * To an Administrator that recover-admin disabled. It never carries the recovery link or the recipient's address,
 * only when and why.
 */
export function recoveryNoticeEmail(at: Date, reason: string): EmailText {
  return {
    subject: 'Your Kainow Administrator access was disabled',
    body:
      `Your Kainow Administrator account was disabled on ${utc8DateTime(at)} so that Administrator access could be restored. ` +
      `Reason given: ${reason}. If you did not expect this, contact your organisation's recovery custodian.`,
  };
}
