/** How a project names a person who is outside the organisation (spec 4.5) and the reminder at the moment of sharing (spec 4.6). */

/** What the server sends beside a name (PersonMark). Absent keys read as "from the organisation". */
export interface PersonMark {
  outside?: boolean;
  outsideDomain?: string | null;
}
export type NamedPerson = { displayName: string } & PersonMark;

/** Visible text: "Jane Tan · Outside · partnerco.example"; a person from the organisation is the name alone. */
export function personLabel(p: NamedPerson): string {
  if (p.outside !== true) return p.displayName;
  return p.outsideDomain ? `${p.displayName} · Outside · ${p.outsideDomain}` : `${p.displayName} · Outside`;
}

/** What a screen reader hears: "Jane Tan, outside member, partnerco.example". */
export function personSpokenName(p: NamedPerson): string {
  if (p.outside !== true) return p.displayName;
  return p.outsideDomain ? `${p.displayName}, outside member, ${p.outsideDomain}` : `${p.displayName}, outside member`;
}

/** A name sent as a plain string with sibling `<field>Outside` / `<field>OutsideDomain` keys, read as one person. */
export function markOfField(row: Record<string, unknown>, field: string): { displayName: string; outside: boolean; outsideDomain: string | null } {
  return {
    displayName: String(row[field] ?? ''),
    outside: row[`${field}Outside`] === true,
    outsideDomain: typeof row[`${field}OutsideDomain`] === 'string' ? (row[`${field}OutsideDomain`] as string) : null,
  };
}

export const SHARING_NOTICE = {
  lead: 'This project includes outside members.',
  body: 'People from other organisations will be able to read this. Choose Restricted if they should not.',
} as const;

/** The notice shows only while the project's response says it includes outside members (spec 4.6). */
export const showSharingNotice = (project: { includesOutsideMembers?: boolean } | null | undefined): boolean => project?.includesOutsideMembers === true;
