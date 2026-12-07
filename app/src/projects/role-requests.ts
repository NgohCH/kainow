/** A project's request that an Owner or Sponsor be appointed (D172): the words and the pure parts. */

/** Computed at read time from the invitations and appointments made since the request; `withdrawn` is stored. */
export type RoleRequestState = 'waiting' | 'invited' | 'met' | 'withdrawn';

export type RequestedRole = 'owner' | 'sponsor';

export const REQUEST_NAME_MAX = 200;
export const REQUEST_NOTE_MAX = 1000;

export const ROLE_REQUEST_MESSAGES = {
  mayNotAsk: 'Only the Project Manager or a Deputy can ask for an Owner or Sponsor.',
  notOpen: 'Ask for an Owner or Sponsor while the project is Draft, Planned or Active.',
  chooseRole: 'Choose Owner or Sponsor.',
  email: 'Enter a work email address, or leave it empty.',
  name: `Keep the name under ${REQUEST_NAME_MAX} characters.`,
  note: `Keep the note under ${REQUEST_NOTE_MAX} characters.`,
  hasOwner: 'This project already has an Owner.',
  askedOwner: 'An Owner has already been asked for.',
  askedSponsor: 'A Sponsor has already been asked for.',
  mayNotWithdraw: 'Only the person who asked, or the Project Manager, can withdraw this request.',
  closed: 'This request is already closed.',
} as const;

/** "Appoint an Owner: suggested Jane Tan (jane@example.org)"; the suggestion is left out when there is none. */
export function requestLabel(role: RequestedRole, name: string | null, email: string | null): string {
  const head = role === 'owner' ? 'Appoint an Owner' : 'Appoint a Sponsor';
  const n = name?.trim() || null;
  const e = email?.trim() || null;
  if (n && e) return `${head}: suggested ${n} (${e})`;
  if (n || e) return `${head}: suggested ${n ?? e}`;
  return head;
}
