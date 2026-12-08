/**
 * People and access (D180): the one place an Enterprise Administrator sees everyone who can use Kainow, from the
 * organisation and outside it. These are the page's filters and counts, kept apart from the screen so they are tested.
 */

export interface AccessPerson {
  email: string;
  displayName: string;
  role: 'enterprise_administrator' | 'member';
  status: 'invited' | 'active' | 'disabled';
  outside?: boolean;
  department?: { name: string } | null;
}

export type AccessFrom = 'all' | 'organisation' | 'outside';
export type AccessAccount = 'all' | 'active' | 'invited' | 'disabled';
export interface AccessFilter { from: AccessFrom; account: AccessAccount; text: string }
export const NO_ACCESS_FILTER: AccessFilter = { from: 'all', account: 'all', text: '' };

/** The people the filters keep: by where they are from, by account state, and by words in the name, email or department. */
export function filterPeople<P extends AccessPerson>(people: readonly P[], f: AccessFilter): P[] {
  const words = f.text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return people.filter((p) => {
    if (f.from === 'organisation' && p.outside) return false;
    if (f.from === 'outside' && !p.outside) return false;
    if (f.account !== 'all' && p.status !== f.account) return false;
    const hay = `${p.displayName} ${p.email} ${p.department?.name ?? ''}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** The counts on the page's tiles. */
export function accessCounts(people: readonly AccessPerson[]): { organisation: number; outside: number; active: number; invited: number; disabled: number } {
  return {
    organisation: people.filter((p) => !p.outside).length,
    outside: people.filter((p) => p.outside).length,
    active: people.filter((p) => p.status === 'active').length,
    invited: people.filter((p) => p.status === 'invited').length,
    disabled: people.filter((p) => p.status === 'disabled').length,
  };
}

/** "Showing 3 of 12 people", or "12 people" when nothing is filtered out. */
export function shownText(shown: number, total: number): string {
  const noun = (n: number) => (n === 1 ? 'person' : 'people');
  return shown === total ? `${total} ${noun(total)}` : `Showing ${shown} of ${total} ${noun(total)}`;
}

/** The Projects column: how many projects the person works in today. */
export function projectsText(n: number | undefined): string {
  if (n === undefined) return 'Not known';
  return n === 0 ? 'None' : String(n);
}
