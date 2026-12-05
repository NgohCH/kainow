/** How a project names a person who is outside the organisation (spec 4.5) and the reminder at the moment of sharing (spec 4.6). */

/** What the server sends beside a name (PersonMark). Absent keys read as "from the organisation". */
export interface PersonMark {
  outside?: boolean;
  outsideDomain?: string | null;
}
export type NamedPerson = { displayName: string } & PersonMark;

/** Visible text: "Jane Tan · External Partner · partnerco.example"; a person from the organisation is the name alone. */
export function personLabel(p: NamedPerson): string {
  if (p.outside !== true) return p.displayName;
  return p.outsideDomain ? `${p.displayName} · External Partner · ${p.outsideDomain}` : `${p.displayName} · External Partner`;
}

/** What a screen reader hears: "Jane Tan, external partner, partnerco.example". */
export function personSpokenName(p: NamedPerson): string {
  if (p.outside !== true) return p.displayName;
  return p.outsideDomain ? `${p.displayName}, external partner, ${p.outsideDomain}` : `${p.displayName}, external partner`;
}

/**
 * The mark alone, for a name the page cannot wrap (a quoted phrase, a stored location): "External Partner · partnerco.example",
 * heard as "external partner, partnerco.example"; null for a person from the organisation.
 */
export function outsideTag(m: PersonMark): { text: string; spoken: string } | null {
  if (m.outside !== true) return null;
  return m.outsideDomain ? { text: `External Partner · ${m.outsideDomain}`, spoken: `external partner, ${m.outsideDomain}` } : { text: 'External Partner', spoken: 'external partner' };
}

/** A name sent as a plain string with sibling `<field>Outside` / `<field>OutsideDomain` keys, read as one person. */
export function markOfField(source: object, field: string): { displayName: string; outside: boolean; outsideDomain: string | null } {
  const row = source as Record<string, unknown>;
  return {
    displayName: String(row[field] ?? ''),
    outside: row[`${field}Outside`] === true,
    outsideDomain: typeof row[`${field}OutsideDomain`] === 'string' ? (row[`${field}OutsideDomain`] as string) : null,
  };
}

export const SHARING_NOTICE = {
  lead: 'This project includes external partners.',
  body: 'People from other organisations will be able to read this. Choose Restricted if they should not.',
} as const;

/** The notice shows only while the project's response says it includes external partners (spec 4.6). */
export const showSharingNotice = (project: { includesOutsideMembers?: boolean } | null | undefined): boolean => project?.includesOutsideMembers === true;

/** The People tab's phone-check line (spec 6.5). "Not reported" means the provider did not say, not that there is no phone check. */
export const secondCheckText = (c: 'confirmed' | 'not_reported'): string =>
  c === 'confirmed' ? 'Phone check: confirmed at last sign-in' : 'Phone check: not reported';

/** What the invite form says before sending, for an address that is not on an approved domain (spec 5.2). */
export const OUTSIDE_INVITE_NOTICE = {
  lead: 'This person is outside your organisation.',
  body: 'They will join as an external partner: they see this project like any Member and nothing else in Kainow.',
} as const;
export const OUTSIDE_NOT_ALLOWED = 'That address is not in an eligible organisation domain. External partners are not allowed in this organisation.';

export interface AddressCheck { outside: boolean; allowed: boolean }

/** Which line an invite form or an "Invite by email" task picker shows for the server's answer about the typed address. */
export const outsideInviteNotice = (check: AddressCheck | null): 'notice' | 'not_allowed' | null =>
  !check?.outside ? null : check.allowed ? 'notice' : 'not_allowed';

/** Only Member is offered for an outside address. */
export const rolesFor = <R extends string>(roles: readonly R[], check: AddressCheck | null): R[] =>
  check?.outside ? roles.filter((r) => r === 'member') : [...roles];

const ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** Whether the typed text is worth asking the server about. */
export const askableAddress = (email: string): boolean => ADDRESS.test(email.trim());

const NAMES = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
/** The order of people in a picker: by display name (locale-aware, case and accents ignored, numbers in number order), then by id. */
export const byDisplayName = (a: { id: string; displayName: string }, b: { id: string; displayName: string }): number =>
  NAMES.compare(a.displayName, b.displayName) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
