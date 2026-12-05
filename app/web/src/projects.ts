/**
 * Display helpers for projects. Which lifecycle buttons to offer mirrors the server's transition table
 * (app/src/projects/lifecycle.ts); the server still decides every change and explains any refusal.
 */

import type { Meaning } from './ui/meanings.ts';

export type ProjectRole = 'pm' | 'deputy_pm' | 'owner' | 'sponsor' | 'member';
export type ProjectStatus = 'draft' | 'planned' | 'active' | 'deferred' | 'closed';
export type MembershipState = 'scheduled' | 'active' | 'on_hold' | 'expired' | 'revoked';
export type GrantState = 'requested' | 'declined' | 'scheduled' | 'active' | 'suspended' | 'expired' | 'revoked';
export type GrantKind = 'audit' | 'oversight';
export type ClosureOutcome = 'delivered' | 'partially_delivered' | 'abandoned';

export const ROLES: readonly ProjectRole[] = ['pm', 'deputy_pm', 'owner', 'sponsor', 'member'];

const ROLE_LABEL: Record<ProjectRole, string> = {
  pm: 'Project Manager',
  deputy_pm: 'Deputy Project Manager',
  owner: 'Owner',
  sponsor: 'Sponsor',
  member: 'Member',
};
export const roleLabel = (r: ProjectRole): string => ROLE_LABEL[r];

const STATE_LABEL: Record<MembershipState, string> = { scheduled: 'Starts later', active: 'Active', on_hold: 'On Hold', expired: 'Expired', revoked: 'Revoked' };
export const membershipStateLabel = (s: MembershipState): string => STATE_LABEL[s];
/** How a membership's state looks: On Hold asks for an investigation. */
export const MEMBERSHIP_MEANING: Record<MembershipState, Meaning> = { scheduled: 'planned', active: 'active', on_hold: 'attention', expired: 'off', revoked: 'off' };
/** An invitation's state: an expired one can be sent again, so it asks for attention. */
export const INVITATION_MEANING: Record<'invited' | 'accepted' | 'declined' | 'revoked' | 'expired', Meaning> = {
  invited: 'planned', accepted: 'ok', declined: 'off', revoked: 'off', expired: 'attention',
};

/** Why a Draft's proposals wait; a project just copied is a Draft full of them (D140). */
export const PROPOSALS_START =
  'Nothing can be authorised while the project is a Draft. Start the project to authorise proposals: fill its required roles on the People tab, then move it to Planned or Active on the Overview.';

/** In a state where nobody can authorise proposals, why and what to do; null where the Owner and Sponsors can. */
export function proposalsStopped(status: ProjectStatus): string | null {
  if (status === 'draft') return PROPOSALS_START;
  if (status === 'deferred') return 'Nothing can be authorised while the project is Deferred. Resume the project to authorise proposals.';
  if (status === 'closed') return 'Nothing can be authorised while the project is Closed. Reopen the project to authorise proposals.';
  return null;
}

export const STATUS_LABEL: Record<ProjectStatus, string> = { draft: 'Draft', planned: 'Planned', active: 'Active', deferred: 'Deferred', closed: 'Closed' };
export const OUTCOME_LABEL: Record<ClosureOutcome, string> = { delivered: 'Delivered', partially_delivered: 'Partially Delivered', abandoned: 'Abandoned' };

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 'It expires in 7 days.' (1 gives '1 day'). */
export function expiryText(days: number): string {
  return `It expires in ${days} ${days === 1 ? 'day' : 'days'}.`;
}

/** The handover hint: the emailed link and how long it lasts (when the setting is known), and that the Project Manager stays until it is accepted. */
export function handoverHint(days?: number): string {
  const link = days === undefined ? 'They accept through an emailed link, which says when it expires.' : `They accept through an emailed link that expires in ${days} ${days === 1 ? 'day' : 'days'}.`;
  return `${link} Until then you remain Project Manager.`;
}

/** Whole days between when an invitation was issued and when it expires, from the server's two timestamps. */
export function validDays(issuedAt: string, expiresAt: string): number {
  return Math.max(1, Math.round((new Date(expiresAt).getTime() - new Date(issuedAt).getTime()) / 86_400_000));
}

/** " It expires in 7 days." from a send or resend reply (the invitation's two timestamps), or nothing when the reply has none. */
export function sentExpiry(reply: unknown): string {
  const i = (reply as { invitation?: { issuedAt?: string; expiresAt?: string } } | null)?.invitation;
  return i?.issuedAt && i.expiresAt ? ` ${expiryText(validDays(i.issuedAt, i.expiresAt))}` : '';
}

/** 'Expires 16 Nov 2026, 2:30 pm' in UTC+8. */
export function formatExpiry(iso: string): string {
  const t = new Date(new Date(iso).getTime() + 8 * 3600 * 1000);
  const h = t.getUTCHours();
  const m = String(t.getUTCMinutes()).padStart(2, '0');
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `Expires ${t.getUTCDate()} ${MONTHS[t.getUTCMonth()]} ${t.getUTCFullYear()}, ${hour12}:${m} ${h < 12 ? 'am' : 'pm'}`;
}

export interface TransitionOption {
  to: ProjectStatus;
  label: string;
  fastTrack: boolean;
  needs: { reason: boolean; outcome: boolean; stage: boolean };
  outcomes?: ClosureOutcome[];
}

type Who = ReadonlyArray<ProjectRole | 'administrator'>;
const PM_OS: Who = ['pm', 'owner', 'sponsor'];
const OS: Who = ['owner', 'sponsor'];
const ALL_OUTCOMES: ClosureOutcome[] = ['delivered', 'partially_delivered', 'abandoned'];

const TABLE: Array<{ from: ProjectStatus; who: Who } & TransitionOption> = [
  { from: 'draft', to: 'planned', who: PM_OS, label: 'Move to Planned', fastTrack: false, needs: { reason: false, outcome: false, stage: false } },
  { from: 'draft', to: 'active', who: ['pm'], label: 'Fast-track to Active', fastTrack: true, needs: { reason: true, outcome: false, stage: false } },
  { from: 'planned', to: 'active', who: PM_OS, label: 'Make Active', fastTrack: false, needs: { reason: false, outcome: false, stage: false } },
  { from: 'planned', to: 'closed', who: OS, label: 'Close as Abandoned', fastTrack: false, needs: { reason: true, outcome: true, stage: false }, outcomes: ['abandoned'] },
  { from: 'active', to: 'deferred', who: PM_OS, label: 'Defer', fastTrack: false, needs: { reason: true, outcome: false, stage: false } },
  { from: 'active', to: 'closed', who: OS, label: 'Close', fastTrack: false, needs: { reason: true, outcome: true, stage: false }, outcomes: ALL_OUTCOMES },
  { from: 'deferred', to: 'active', who: ['administrator', ...PM_OS], label: 'Resume', fastTrack: false, needs: { reason: true, outcome: false, stage: true } },
  { from: 'deferred', to: 'closed', who: OS, label: 'Close', fastTrack: false, needs: { reason: true, outcome: true, stage: false }, outcomes: ALL_OUTCOMES },
  { from: 'closed', to: 'active', who: OS, label: 'Reopen', fastTrack: false, needs: { reason: true, outcome: false, stage: true } },
];

/** The lifecycle changes this person may ask for from this status (role gates are checked by the server). */
export function transitionsFor(status: ProjectStatus, roles: ProjectRole[], isAdmin: boolean): TransitionOption[] {
  return TABLE.filter((t) => t.from === status && ((isAdmin && t.who.includes('administrator')) || roles.some((r) => t.who.includes(r)))).map(
    ({ from: _from, who: _who, ...option }) => option,
  );
}

/** Who may manage each role (the role-management matrix), for showing invite and change controls. */
const MANAGERS: Record<ProjectRole, ReadonlyArray<ProjectRole | 'administrator'>> = {
  owner: ['administrator'],
  sponsor: ['administrator', 'owner'],
  pm: ['administrator', 'owner', 'sponsor'],
  deputy_pm: ['pm', 'owner', 'sponsor'],
  member: ['pm', 'owner', 'sponsor'],
};

/** Appointments can be repaired in any status; invitations are locked while Deferred or Closed (as on the server). */
export function canManage(target: ProjectRole, roles: ProjectRole[], isAdmin: boolean, status: ProjectStatus, via: 'appointment' | 'invitation'): boolean {
  if (via === 'invitation' && !['draft', 'planned', 'active'].includes(status)) return false;
  return (isAdmin && MANAGERS[target].includes('administrator')) || roles.some((r) => MANAGERS[target].includes(r));
}

/** Roles this person may invite for. */
export function manageableRoles(roles: ProjectRole[], isAdmin: boolean, status: ProjectStatus): ProjectRole[] {
  return ROLES.filter((r) => canManage(r, roles, isAdmin, status, 'invitation'));
}

/** How long the project has been in its current stage, in whole days (UTC+8 calendar days). */
export function stageDuration(startedAt: string, now: Date = new Date()): string {
  const day = (d: Date) => Math.floor((d.getTime() + 8 * 3600 * 1000) / 86_400_000);
  const days = day(now) - day(new Date(startedAt));
  return days <= 0 ? 'started today' : days === 1 ? '1 day in this stage' : `${days} days in this stage`;
}

const GRANT_STATE_LABEL: Record<GrantState, string> = {
  requested: 'Waiting for approval',
  declined: 'Declined',
  scheduled: 'Starts later',
  active: 'Active',
  suspended: 'Suspended',
  expired: 'Expired',
  revoked: 'Revoked',
};
export const grantStateLabel = (s: GrantState): string => GRANT_STATE_LABEL[s];
export const GRANT_MEANING: Record<GrantState, Meaning> = {
  requested: 'review', declined: 'off', scheduled: 'planned', active: 'active', suspended: 'deferred', expired: 'off', revoked: 'off',
};

export const accessLabel = (a: GrantKind): string => (a === 'audit' ? 'Audit access' : 'Oversight access');

/** The Administrator, the Owner and Sponsors record and manage Audit/Oversight access (as on the server). */
export function canManageGrants(roles: ProjectRole[], isAdmin: boolean): boolean {
  return isAdmin || roles.some((r) => r === 'owner' || r === 'sponsor');
}

/** Archive and unarchive: the Project Manager, Owner or a Sponsor, once the project is Closed. */
export function canArchive(status: ProjectStatus, roles: ProjectRole[]): boolean {
  return status === 'closed' && roles.some((r) => r === 'pm' || r === 'owner' || r === 'sponsor');
}

/** Role keys as the words people see; a key this build does not know stays as it is. */
export const rolesText = (roles: readonly string[]): string => roles.map((r) => ROLE_LABEL[r as ProjectRole] ?? r).join(', ');

/**
 * Whether the Projects page shows "New project" (D166 item 13): only when the server's `/projects` reply says this
 * person may create one now (the first project is the administrator's; later ones need an eligible email domain), and
 * never for an external partner (spec 4.2).
 */
export const showNewProject = (outside: boolean, mayCreateProject: boolean | undefined): boolean => !outside && mayCreateProject === true;
