/** Helpers for the project setup guide (D172). Pure: no fetching, no React. */
import { canManage, manageableRoles, type ProjectRole, type ProjectStatus } from './projects.ts';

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
export function askableRoles(o: {
  roles: ProjectRole[];
  isAdmin: boolean;
  status: ProjectStatus;
  isSubProject: boolean;
  /** The project already has an Owner (active, scheduled or On Hold) or an Owner invitation is waiting: no Owner is asked for. */
  hasOwner?: boolean;
  /** The roles that already have an open request (waiting or invited): not asked for twice. */
  requested?: ('owner' | 'sponsor')[];
}): ('owner' | 'sponsor')[] {
  if (o.isSubProject || o.isAdmin || !o.roles.some((r) => r === 'pm' || r === 'deputy_pm')) return [];
  const ask: ('owner' | 'sponsor')[] = [];
  for (const r of ['owner', 'sponsor'] as const) {
    if (r === 'owner' && o.hasOwner) continue;
    if (o.requested?.includes(r)) continue;
    if (['draft', 'planned', 'active'].includes(o.status) && !canManage(r, o.roles, o.isAdmin, o.status, 'invitation')) ask.push(r);
  }
  return ask;
}

export const SETUP_STEPS: readonly { step: SetupStep; name: string }[] = [
  { step: 1, name: 'Define the project' },
  { step: 2, name: 'Assign responsibility' },
  { step: 3, name: 'First commitments' },
  { step: 4, name: 'Review' },
];

export const setupHref = (projectId: string, step: SetupStep): string => `#/projects/${projectId}/setup?step=${step}`;

const OPEN: readonly ProjectStatus[] = ['draft', 'planned', 'active'];

/** The guide's address works for the project's Project Manager while it is Draft, Planned or Active. */
export const mayUseGuide = (p: { myRoles: ProjectRole[]; status: ProjectStatus }): boolean => p.myRoles.includes('pm') && OPEN.includes(p.status);

/** The Overview's "Set up this project" box: the PM of a Draft created through the guide, its setup neither finished nor hidden. */
export const showsSetupBox = (p: { myRoles: ProjectRole[]; status: ProjectStatus; setup?: { guided: boolean; closed: string | null } }): boolean =>
  p.myRoles.includes('pm') && p.status === 'draft' && p.setup?.guided === true && p.setup.closed === null;

/**
 * The roles the invite form offers (People tab and the guide's step 2): those the person may invite, less Member on a
 * parent (it has none) and, on a sub-project, only Deputy and Member (its leadership comes from the parent, D144).
 */
export function inviteRoles(p: { myRoles: ProjectRole[]; isAdmin: boolean; status: ProjectStatus; isParent?: boolean; parent?: unknown }): ProjectRole[] {
  return manageableRoles(p.myRoles, p.isAdmin, p.status).filter((r) => (p.isParent ? r !== 'member' : p.parent ? r === 'deputy_pm' || r === 'member' : true));
}

/** Proposals still waiting for the Owner or a Sponsor; rows from an imported task list are reviewed with their batch. */
export const pendingProposals = <T extends { reviewStatus: string; importBatchId?: string | null }>(list: T[]): T[] =>
  list.filter((p) => p.reviewStatus === 'pending' && !p.importBatchId);

/** Where "Continue setup" goes: counts any invitation sent (waiting or accepted), any open request and pending proposals. */
export function resumeFrom(p: { invitations: { status: string }[]; roleRequests: unknown[]; proposals: { reviewStatus: string; importBatchId?: string | null }[] }): SetupStep {
  return resumeStep({
    invitations: p.invitations.filter((i) => i.status === 'invited' || i.status === 'accepted').length,
    roleRequests: p.roleRequests.length,
    proposals: pendingProposals(p.proposals).length,
  });
}

const MISSING_WHO: Record<string, string> = { 'An Owner or Sponsor holds a role': 'an Owner or Sponsor', 'A Member holds a role': 'a Member' };

/** The Overview's notice after Finish setup, naming what is still missing before the project can be Planned. */
export function finishedNotice(checklist: { label: string; done: boolean; note?: string }[]): string {
  const missing = checklist.filter((c) => !c.done).map((c) => `${MISSING_WHO[c.label] ?? c.label}${c.note ? ` (${c.note.toLowerCase()})` : ''}`);
  if (missing.length === 0) return 'Setup finished. Nothing is missing before the project can be made Planned.';
  return `Setup finished. Before the project can be made Planned, it still needs ${missing.join(' and ')} to hold a role.`;
}

// Finish setup's notice is shown once by the project page it opens. Kept in memory only: a reload does not show it again.
let handoff: { projectId: string; text: string } | null = null;
export const leaveSetupNotice = (projectId: string, text: string): void => {
  handoff = { projectId, text };
};
/** Does not consume: React may render twice. Call clearSetupNotice once it is shown. */
export const peekSetupNotice = (projectId: string): string | null => (handoff?.projectId === projectId ? handoff.text : null);
export const clearSetupNotice = (): void => {
  handoff = null;
};
