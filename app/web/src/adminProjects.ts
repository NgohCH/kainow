/**
 * The Administrator's All projects table (U17): role holders as a short count instead of every name in a paragraph, and
 * a search over the name and department. The full list of names is still one step away, in the row.
 */
import type { ProjectRole } from './projects.ts';

const SHORT: Record<Exclude<ProjectRole, 'member'>, [string, string]> = {
  pm: ['PM', 'PMs'],
  deputy_pm: ['Deputy PM', 'Deputy PMs'],
  owner: ['Owner', 'Owners'],
  sponsor: ['Sponsor', 'Sponsors'],
};
const ORDER: readonly Exclude<ProjectRole, 'member'>[] = ['pm', 'deputy_pm', 'owner', 'sponsor'];

/** "PM, Owner, Sponsor, 6 members"; "2 Sponsors" when a role is held twice; "None yet" with nobody. */
export function roleSummary(holders: ReadonlyArray<{ role: ProjectRole }>): string {
  if (holders.length === 0) return 'None yet';
  const parts: string[] = [];
  for (const r of ORDER) {
    const n = holders.filter((h) => h.role === r).length;
    if (n === 1) parts.push(SHORT[r][0]);
    else if (n > 1) parts.push(`${n} ${SHORT[r][1]}`);
  }
  const members = holders.filter((h) => h.role === 'member').length;
  if (members > 0) parts.push(`${members} ${members === 1 ? 'member' : 'members'}`);
  return parts.join(', ');
}

/** Whether a project matches the search: every word found in its name or owning department, ignoring case. */
export function matchesSearch(p: { name: string; owningDepartment: string }, search: string): boolean {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const text = `${p.name} ${p.owningDepartment}`.toLowerCase();
  return words.every((w) => text.includes(w));
}
