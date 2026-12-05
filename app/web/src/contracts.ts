/** Contract register (D167-D169): the types the server sends and the words the screens use. */

export type ContractScope = 'category' | 'financial' | 'all';
export type ContractLevel = 'handle' | 'read';

export interface ContractSettings {
  enabled: boolean;
  obligationDays: number[];
  noticeDays: number[];
  expiringDays: number;
  overdueHandlerDays: number;
}
export interface ContractSettingsView {
  settings: ContractSettings;
  defaults: ContractSettings;
  openCounts: { contracts: number; obligations: number };
}
export interface ContractCategory {
  id: string;
  name: string;
  description: string | null;
  financial: boolean;
  status: 'active' | 'retired';
}
export interface ContractRight {
  id: string;
  scope: ContractScope;
  categoryId: string | null;
  level: ContractLevel;
}
export interface ContractMember {
  userId: string;
  name: string;
  email: string;
  accountDisabled: boolean;
}
export interface ContractGroup {
  id: string;
  name: string;
  members: ContractMember[];
  rights: ContractRight[];
}
export interface ContractAdminEvent {
  id: string;
  kind: string;
  at: string;
  reason: string;
  actor: string;
  subjectType: string;
  subjectId: string | null;
  previous: Record<string, unknown> | null;
  next: Record<string, unknown> | null;
}
export interface ContractAdminView {
  categories: ContractCategory[];
  groups: ContractGroup[];
  history: ContractAdminEvent[];
}

/** C-0001: the number padded to 4 digits. */
export const contractNo = (n: number): string => `C-${String(n).padStart(4, '0')}`;

export const DAYS_MESSAGE = 'Reminder days must be 1 to 3 different whole numbers from 1 to 365.';

/** "90, 30, 7" to [90, 30, 7]; the words to show when it is not 1 to 3 different whole numbers from 1 to 365. */
export function parseDaysList(text: string): number[] | string {
  const parts = text.split(/[,\s]+/).filter((p) => p !== '');
  if (parts.length < 1 || parts.length > 3) return DAYS_MESSAGE;
  const out: number[] = [];
  for (const p of parts) {
    if (!/^\d+$/.test(p)) return DAYS_MESSAGE;
    const n = Number(p);
    if (n < 1 || n > 365 || out.includes(n)) return DAYS_MESSAGE;
    out.push(n);
  }
  return out;
}

export const daysText = (days: number[]): string => days.join(', ');

export function scopeLabel(scope: ContractScope, categoryName: string | null): string {
  if (scope === 'all') return 'All categories';
  if (scope === 'financial') return 'All Financial categories';
  return categoryName ?? 'A category';
}

export const levelLabel = (level: ContractLevel): string => (level === 'handle' ? 'Handle' : 'Read');

const noun = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

export function offWarning(counts: { contracts: number; obligations: number }): string {
  return `Turning the register Off stops reminders for ${noun(counts.contracts, 'open contract')} and ${noun(counts.obligations, 'open obligation')}. Nothing is deleted.`;
}

export function reasonProblem(reason: string): string | null {
  const n = Array.from(reason.trim()).length;
  return n >= 1 && n <= 1000 ? null : 'Give a reason (up to 1,000 characters).';
}

/** One line for the history list. */
export function historyLine(e: Pick<ContractAdminEvent, 'kind' | 'previous' | 'next'>, names: { category?: (id: string) => string; group?: (id: string) => string; person?: (id: string) => string } = {}): string {
  const next = e.next ?? {};
  const prev = e.previous ?? {};
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  switch (e.kind) {
    case 'settings_changed':
      return `Settings changed: ${(['enabled', 'obligationDays', 'noticeDays', 'expiringDays', 'overdueHandlerDays'] as const)
        .filter((k) => JSON.stringify(prev[k]) !== JSON.stringify(next[k]))
        .map((k) => ({ enabled: 'Register', obligationDays: 'Obligation reminder days', noticeDays: 'Notice and expiry reminder days', expiringDays: 'Expiring window', overdueHandlerDays: 'Overdue days' })[k])
        .join(', ') || 'none'}`;
    case 'category_created':
      return `Category added: ${str(next.name)}`;
    case 'category_changed':
      return next.status !== prev.status ? `Category ${next.status === 'retired' ? 'retired' : 'restored'}: ${str(next.name)}` : `Category changed: ${str(next.name)}`;
    case 'group_created':
      return `Group added: ${str(next.name)}`;
    case 'group_changed':
      return `Group renamed: ${str(prev.name)} to ${str(next.name)}`;
    case 'member_added':
      return `Member added to ${names.group?.(str(next.groupId)) ?? 'a group'}: ${names.person?.(str(next.userId)) ?? 'a person'}`;
    case 'member_removed':
      return `Member removed from ${names.group?.(str(prev.groupId)) ?? 'a group'}: ${names.person?.(str(prev.userId)) ?? 'a person'}`;
    case 'right_added':
    case 'right_removed': {
      const r = e.kind === 'right_added' ? next : prev;
      const cat = r.categoryId ? names.category?.(str(r.categoryId)) ?? null : null;
      const what = `${levelLabel(r.level as ContractLevel)} on ${scopeLabel(r.scope as ContractScope, cat)}`;
      return `Right ${e.kind === 'right_added' ? 'added' : 'removed'} for ${names.group?.(str(r.groupId)) ?? 'a group'}: ${what}`;
    }
    default:
      return 'Change';
  }
}
