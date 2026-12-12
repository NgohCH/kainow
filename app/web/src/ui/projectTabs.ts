/**
 * The project's binder tabs (11a spec 6.3): their order, who sees each (today's rules, unchanged), and the count badges.
 * The tab's key is also its address: `#/projects/<id>/<key>`, the Overview at `#/projects/<id>`.
 */
import { mayReviewAnswers, mayReviewSummaries } from '../assist.ts';
import type { ProjectStatus } from '../projects.ts';
import type { Meaning } from './meanings.ts';

export interface ProjectTabsContext {
  roles: string[];
  isAdmin: boolean;
  /** Members read the content; so does an Audit or Oversight grant holder. Others see the summary tabs only. */
  contentAllowed: boolean;
  inspectDeleted: boolean;
  status: ProjectStatus;
  /** The project may be prepared for closure by this person (the closure view's mayPrepare). */
  closingNeeded: boolean;
  /** Tasks wait for a new authorised due date and this person handles them. */
  deadlineReview: boolean;
  /** How many tasks wait for that new date (the Deadline review badge). */
  deadlineTasks?: number;
  mayViewAi: boolean;
  /** Proposals waiting for review that this person may read. */
  waiting: number;
  /** Overdue tasks. */
  overdue: number;
  /** A parent of sub-projects (D144): its own set of tabs. */
  isParent?: boolean;
  /** Reaches the parent only through one of its sub-projects: Announcements and the shared items, nothing else. */
  childMember?: boolean;
}

export interface ProjectTab { key: string; text: string; badge?: { count: number; meaning: Meaning } }

const badge = (count: number, meaning: Meaning) => (count > 0 ? { badge: { count, meaning } } : {});

/** Who reviews proposals (`proposal.review`): the Owner and Sponsors. The server decides; this only places the badge. */
export const mayReviewProposals = (roles: readonly string[]): boolean => roles.includes('owner') || roles.includes('sponsor');

/**
 * A parent's tabs (spec §8): Overview, Grid, Sub-projects, Shared items, Announcements, Timeline, Settings, then People
 * (its leadership is appointed there) and Outputs (its saved exports and status reports), then the lifecycle tabs as for
 * any project. A parent has no tasks, proposals or notes of its own. Someone who reaches it only through a sub-project
 * gets the announcements and the shared items' common part, the only parts the server lets them read.
 */
function parentTabs(ctx: ProjectTabsContext): ProjectTab[] {
  if (ctx.childMember) return [{ key: 'announcements', text: 'Announcements' }, { key: 'shared-items', text: 'Shared items' }];
  const c = ctx.contentAllowed;
  const tabs: Array<ProjectTab | false> = [
    { key: 'overview', text: 'Overview' },
    c && { key: 'grid', text: 'Grid' },
    c && { key: 'sub-projects', text: 'Sub-projects' },
    c && { key: 'shared-items', text: 'Shared items', ...badge(ctx.waiting, 'review') },
    c && { key: 'announcements', text: 'Announcements' },
    c && { key: 'timeline', text: 'Timeline' },
    { key: 'people', text: 'People' },
    { key: 'settings', text: 'Settings' },
    c && { key: 'outputs', text: 'Outputs' },
    ctx.mayViewAi && { key: 'ai', text: 'AI' },
    { key: 'history', text: 'History' },
    ctx.inspectDeleted && { key: 'deleted', text: 'Deleted items' },
    ctx.closingNeeded && { key: 'closing', text: 'Closing' },
  ];
  return tabs.filter((t): t is ProjectTab => t !== false);
}

export function projectTabs(ctx: ProjectTabsContext): ProjectTab[] {
  if (ctx.isParent) return parentTabs(ctx);
  const c = ctx.contentAllowed;
  const tabs: Array<ProjectTab | false> = [
    { key: 'overview', text: 'Overview' },
    c && { key: 'discussion', text: 'Discussion' },
    c && { key: 'notes', text: 'Notes' },
    // The "needs review" count is for those who review proposals (the Owner and Sponsors), not for everyone who reads them.
    c && { key: 'proposals', text: 'Proposals', ...(mayReviewProposals(ctx.roles) ? badge(ctx.waiting, 'review') : {}) },
    c && { key: 'work', text: 'Work', ...badge(ctx.overdue, 'overdue') },
    c && { key: 'timeline', text: 'Timeline' },
    { key: 'resources', text: 'Resources' },
    c && { key: 'outputs', text: 'Outputs' },
    { key: 'people', text: 'People' },
    { key: 'settings', text: 'Settings' },
    ctx.mayViewAi && { key: 'ai', text: 'AI' },
    c && { key: 'drafts', text: 'Drafts' },
    c && (mayReviewAnswers(ctx.roles) || mayReviewSummaries(ctx.roles)) && { key: 'review', text: 'Assist review' },
    c && { key: 'feedback', text: 'Feedback' },
    { key: 'history', text: 'History' },
    ctx.inspectDeleted && { key: 'deleted', text: 'Deleted items' },
    ctx.closingNeeded && { key: 'closing', text: 'Closing' },
    ctx.deadlineReview && { key: 'deadline-review', text: 'Deadline review', ...badge(ctx.deadlineTasks ?? 0, 'review') },
  ];
  return tabs.filter((t): t is ProjectTab => t !== false);
}

export { MAIN_TAB_KEYS, PARENT_MAIN_TAB_KEYS, moreBadge, moreLabel, splitTabs } from './moreTabs.ts';

/**
 * The tab marked current for an address segment: none is the Overview, the resources report belongs to Resources,
 * the old `notes` address is the Notes tab, and a run's review page (`run`, from `#/runs/<id>`) sits under Proposals.
 * `notes/<id>` named a person's proposal while notes and proposals shared one tab (search results and Needs you still
 * link there): with an item it is the Proposals tab.
 */
export function tabForHash(tab: string | undefined, itemId?: string, isParent = false): string {
  if (!tab) return 'overview';
  // A parent's discussion space is its announcements space; its proposals are shared items to authorise.
  if (isParent && tab === 'discussion') return 'announcements';
  if (isParent && (tab === 'proposals' || tab === 'run')) return 'shared-items';
  if (tab === 'notes' && itemId) return 'proposals';
  if (tab === 'resources/report') return 'resources';
  if (tab === 'run') return 'proposals';
  if (tab === 'task') return 'work';
  return tab;
}

/**
 * What a project address shows. A person's proposal used to be linked as notes/<id>; it now sits on the Proposals tab.
 * On a parent (D144) the Discussion is its announcements space and its proposals and notes are shared items; a run's
 * review (`run`, from `#/runs/<id>`) is still shown, under the Shared items tab: its AI proposals become shared items.
 */
export function projectViewFor(tab: string, itemId: string | undefined, isParent: boolean): string {
  if (isParent && tab === 'discussion') return 'announcements';
  if (isParent && (tab === 'proposals' || tab === 'notes')) return 'shared-items';
  return tab === 'notes' && itemId ? 'proposals' : tab;
}

const PROJECT_ADDRESS = /^#\/projects\/([0-9a-f-]{36})(?:\/(grid|sub-projects|shared-items|announcements|people|discussion|notes|proposals|work|drafts|review|settings|ai|feedback|closing|deadline-review|deleted|history|timeline|outputs|resources\/report|resources)(?:\/([0-9a-f-]{36}))?)?(?:\?[^#]*)?$/i;
const TASK_ADDRESS = /^#\/projects\/([0-9a-f-]{36})\/tasks\/([0-9a-f-]{36})$/i;

/** What a project address shows: `tasks/<id>` is one task's page (`task`), `work/<id>` still the Work tab at that row. Null for any other address. */
export function parseProjectHash(hash: string): { projectId: string; tab: string; itemId: string | undefined } | null {
  const task = TASK_ADDRESS.exec(hash);
  if (task) return { projectId: task[1], tab: 'task', itemId: task[2] };
  const m = PROJECT_ADDRESS.exec(hash);
  return m ? { projectId: m[1], tab: m[2] ?? 'overview', itemId: m[3] } : null;
}
