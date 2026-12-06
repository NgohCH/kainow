/** Helpers for the project setup guide (D172). Pure: no fetching, no React. */
import { canManage, type ProjectRole, type ProjectStatus } from './projects.ts';

export type SetupStep = 1 | 2 | 3 | 4;

const SETUP_RE = /^#\/projects\/(new|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/setup(?:\?(.*))?$/i;

/** `#/projects/new/setup` is step 1; an id starts at step 2 and `?step=3|4` is honoured. Anything else is null. */
export function parseSetupHash(hash: string): { projectId: string | null; step: SetupStep } | null {
  const m = SETUP_RE.exec(hash);
  if (!m) return null;
  if (m[1].toLowerCase() === 'new') return { projectId: null, step: 1 };
  const s = new URLSearchParams(m[2] ?? '').get('step');
  return { projectId: m[1], step: s === '3' ? 3 : s === '4' ? 4 : 2 };
}

/** Where to pick the guide up again: 2 with no invitation and no request, else 3 with no proposal, else 4. */
export function resumeStep(p: { invitations: number; roleRequests: number; proposals: number }): SetupStep {
  if (p.invitations === 0 && p.roleRequests === 0) return 2;
  return p.proposals === 0 ? 3 : 4;
}

const HELD = ['active', 'scheduled'];

export function beforePlanned(
  memberships: { role: ProjectRole; state: string }[],
  invitations: { role: ProjectRole; status: string }[],
): { label: string; done: boolean; note?: string }[] {
  const line = (label: string, roles: ProjectRole[]) => {
    if (memberships.some((m) => roles.includes(m.role) && HELD.includes(m.state))) return { label, done: true };
    if (invitations.some((i) => roles.includes(i.role) && i.status === 'invited')) return { label, done: false, note: 'Invited, not yet accepted' };
    return { label, done: false };
  };
  return [line('An Owner or Sponsor holds a role', ['owner', 'sponsor']), line('A Member holds a role', ['member'])];
}

/** The guide opens by itself only for someone who is neither an Administrator nor has ever been a Project Manager. */
export const opensGuide = (o: { isAdmin: boolean; hasBeenProjectManager: boolean }): boolean => !o.isAdmin && !o.hasBeenProjectManager;

/** `word` is shown in bold by the page, followed by `text`. */
export const ROLE_EXPLAINED: readonly { role: 'owner' | 'sponsor'; word: string; text: string }[] = [
  { role: 'owner', word: 'Owner', text: 'accountable for the project; there is one at a time. Appointed by an Enterprise Administrator.' },
  { role: 'sponsor', word: 'Sponsor', text: 'backs the project; there may be several. Appointed by an Enterprise Administrator or the Owner.' },
];

export const ROLE_BOTH = 'Both review and authorise proposals and changes. The project needs at least one of them before it can be Planned.';

export function requestStateText(role: 'owner' | 'sponsor', state: 'waiting' | 'invited'): string {
  if (state === 'invited') return 'Invitation sent, waiting for them to accept';
  return role === 'owner'
    ? 'Waiting for an Enterprise Administrator to invite someone'
    : 'Waiting for an Enterprise Administrator or the Owner to invite someone';
}

/**
 * The roles the "Ask for an Owner or Sponsor" form offers: those the person cannot invite for themselves. Only a Project
 * Manager or Deputy asks, only on a project that has an Owner and Sponsor of its own (not a sub-project), and only while
 * invitations are open. An Administrator invites instead of asking.
 */
export function askableRoles(o: { roles: ProjectRole[]; isAdmin: boolean; status: ProjectStatus; isSubProject: boolean }): ('owner' | 'sponsor')[] {
  if (o.isSubProject || o.isAdmin || !o.roles.some((r) => r === 'pm' || r === 'deputy_pm')) return [];
  const ask: ('owner' | 'sponsor')[] = [];
  for (const r of ['owner', 'sponsor'] as const) {
    if (['draft', 'planned', 'active'].includes(o.status) && !canManage(r, o.roles, o.isAdmin, o.status, 'invitation')) ask.push(r);
  }
  return ask;
}
