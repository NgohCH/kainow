/**
 * The Home page catalogue on the web (11a.5 spec sections 5 and 6). It mirrors app/src/dashboards/home-items.ts: the web
 * cannot import server code, so the keys, kinds and rules are copied here and a test (homeItems.test.ts) checks the two
 * key lists match. Each item also carries the words the "Add to your page" tray shows.
 */

export type HomeItemKind = 'tile' | 'chart' | 'list';
export type HomeGroup = 'my' | 'projects' | 'org';

type Def = { key: string; kind: HomeItemKind; group: HomeGroup; management?: true; adminOnly?: true; label: string; description: string };

const items = [
  { key: 'my.overdue', kind: 'tile', group: 'my', label: 'My overdue tasks', description: 'Tasks assigned to you that are past their due date.' },
  { key: 'my.dueSoon', kind: 'tile', group: 'my', label: 'Due soon', description: 'Your tasks due in the next 7 working days.' },
  { key: 'my.reviews', kind: 'tile', group: 'my', label: 'Waiting for my review or decision', description: 'Proposals, approvals, minutes, questions and deadline reviews waiting for you.' },
  { key: 'my.questions', kind: 'tile', group: 'my', label: 'Questions for me', description: 'Questions you asked that now have an answer for you to confirm.' },
  { key: 'my.riskReviews', kind: 'tile', group: 'my', label: 'Risk reviews due', description: 'Risk reviews that are due from you.' },
  { key: 'my.blocked', kind: 'tile', group: 'my', label: 'My blocked tasks', description: 'Tasks assigned to you that are blocked.' },
  { key: 'my.done30', kind: 'tile', group: 'my', label: 'Finished in 30 days', description: 'Tasks you finished in the last 30 days.' },
  { key: 'my.byState', kind: 'chart', group: 'my', label: 'My tasks by state', description: 'Your open tasks: not started, in progress and blocked.' },
  { key: 'my.dueWeeks', kind: 'chart', group: 'my', label: 'My tasks due, week by week', description: 'Your tasks due in each of the next 6 weeks, with overdue first.' },
  { key: 'list.needsYou', kind: 'list', group: 'my', label: 'Needs you', description: 'What is waiting for you. Always shown.' },
  { key: 'list.myTasks', kind: 'list', group: 'my', label: 'My tasks', description: 'Your tasks, overdue first, then due soon, then later.' },
  { key: 'list.myProjects', kind: 'list', group: 'my', label: 'My projects', description: 'Your current projects.' },
  { key: 'proj.count', kind: 'tile', group: 'projects', label: 'My current projects', description: 'How many current projects you are in, by status.' },
  { key: 'proj.overdue', kind: 'tile', group: 'projects', label: 'Overdue in my projects', description: 'Overdue tasks across your projects.' },
  { key: 'proj.blocked', kind: 'tile', group: 'projects', label: 'Blocked in my projects', description: 'Blocked tasks across your projects.' },
  { key: 'proj.onTime', kind: 'tile', group: 'projects', label: 'On time in my projects', description: 'How many tasks due so far are done, across your projects.' },
  { key: 'proj.risks', kind: 'tile', group: 'projects', management: true, label: 'Significant risks', description: 'High or Critical risks that are not resolved, in projects you manage, own or sponsor.' },
  { key: 'proj.questions', kind: 'tile', group: 'projects', management: true, label: 'Open questions', description: 'Open questions in projects you manage, own or sponsor.' },
  { key: 'proj.progress', kind: 'chart', group: 'projects', label: 'Progress of my projects', description: 'Task completion for each of your projects.' },
  { key: 'proj.onTimeChart', kind: 'chart', group: 'projects', management: true, label: 'On time by project', description: 'On-time completion for each project you manage, own or sponsor.' },
  { key: 'proj.dueWeeks', kind: 'chart', group: 'projects', label: 'Tasks due in my projects', description: 'Tasks due in each of the next 6 weeks, with overdue first.' },
  { key: 'proj.byState', kind: 'chart', group: 'projects', label: 'Tasks by state in my projects', description: 'Tasks across your projects: not started, in progress, blocked and done.' },
  { key: 'org.active', kind: 'tile', group: 'org', label: 'Active projects', description: 'Projects that are Active, with Planned and Deferred alongside.' },
  { key: 'org.overdue', kind: 'tile', group: 'org', label: 'Overdue across the organisation', description: 'Overdue tasks in every project you can see here.' },
  { key: 'org.blocked', kind: 'tile', group: 'org', label: 'Blocked across the organisation', description: 'Blocked tasks in every project you can see here.' },
  { key: 'org.risks', kind: 'tile', group: 'org', label: 'Significant risks across the organisation', description: 'High or Critical risks that are not resolved.' },
  { key: 'org.byState', kind: 'chart', group: 'org', label: 'Projects by state', description: 'How many projects are Draft, Planned, Active, Deferred or Closed.' },
  { key: 'org.byDept', kind: 'chart', group: 'org', label: 'Overdue and blocked by department', description: 'Overdue and blocked tasks for each owning department.' },
  { key: 'org.onTimeByDept', kind: 'chart', group: 'org', label: 'On time by department', description: 'On-time completion for each owning department.' },
  { key: 'org.trend', kind: 'chart', group: 'org', adminOnly: true, label: 'Tasks that became overdue', description: 'Tasks that became overdue each week, over the last 12 weeks.' },
] as const satisfies readonly Def[];

export type HomeItemKey = (typeof items)[number]['key'];

export type HomeItem = { key: HomeItemKey; kind: HomeItemKind; group: HomeGroup; management?: true; adminOnly?: true; label: string; description: string };

export const HOME_ITEMS: readonly HomeItem[] = items;

export const HOME_LIMITS = { tiles: 12, charts: 6, lists: 3 } as const;

export const GROUP_LABELS: Record<HomeGroup, string> = { my: 'My work', projects: 'My projects', org: 'Organisation' };

/**
 * What a person qualifies for: projects (any current project), lead (PM, Deputy, Owner or Sponsor), decides (Owner or
 * Sponsor), audits (reads a project through an Audit or Oversight grant alone), and the organisation source. `decides`
 * and `audits` only choose the starting page (D178); they never widen what a person may have.
 * A server older than D178 does not send them, which reads as false.
 */
export type HomeGroups = { my: true; projects: boolean; lead: boolean; decides?: boolean; audits?: boolean; org: 'leadership' | 'admin' | null };

export type HomeLayout = { tiles: HomeItemKey[]; charts: HomeItemKey[]; lists: HomeItemKey[] };

export const itemOf = (key: HomeItemKey): HomeItem => HOME_ITEMS.find((i) => i.key === key)!;

/** The items this person may have, in catalogue order. */
export function available(groups: HomeGroups): HomeItemKey[] {
  return HOME_ITEMS.filter((i) => {
    if (i.group === 'my') return true;
    if (i.group === 'projects') return groups.projects && (!i.management || groups.lead);
    return groups.org !== null && (!i.adminOnly || groups.org === 'admin');
  }).map((i) => i.key);
}

/**
 * The starting page for a person's roles (spec section 6, D178), with the lists they had hidden left out. The person's
 * highest-responsibility role decides which: organisation, then Owner or Sponsor, then Project Manager (any lead role),
 * then Audit or Oversight, then Member. Only the starting page changes: a saved layout is never replaced by it.
 */
export function defaultLayout(groups: HomeGroups, hiddenLists: readonly HomeItemKey[] = []): HomeLayout {
  let tiles: HomeItemKey[];
  let charts: HomeItemKey[];
  let lists: HomeItemKey[] = ['list.needsYou', 'list.myTasks', 'list.myProjects'];
  if (groups.org) {
    tiles = ['org.active', 'org.overdue', 'org.blocked', 'org.risks', 'my.overdue', 'my.dueSoon', 'my.reviews'];
    charts = ['org.byState', 'org.byDept', groups.org === 'admin' ? 'org.trend' : 'org.onTimeByDept'];
    if (groups.projects) {
      tiles.push('proj.count');
      charts.push('proj.progress');
    }
  } else if (groups.decides && groups.projects) {
    // Owners and Sponsors decide: what waits for them first, then the state of their projects.
    tiles = ['my.reviews', 'my.questions', 'proj.risks', 'proj.overdue', 'proj.blocked', 'proj.onTime', 'proj.count'];
    charts = ['proj.onTimeChart', 'proj.progress'];
    lists = ['list.needsYou', 'list.myProjects'];
  } else if (groups.lead && groups.projects) {
    // Overdue in my projects first among the project figures (journey 10); at most 8 tiles to start (D146).
    tiles = ['my.overdue', 'my.dueSoon', 'my.reviews', 'proj.overdue', 'proj.blocked', 'proj.onTime', 'proj.risks', 'proj.questions'];
    charts = ['proj.progress', 'proj.dueWeeks', 'proj.byState'];
  } else if (groups.audits && groups.projects) {
    // Audit and Oversight examine and do not act: the projects they may examine, nothing about tasks of their own.
    tiles = ['proj.count', 'proj.overdue', 'proj.blocked', 'proj.onTime'];
    charts = ['proj.progress', 'proj.byState'];
    lists = ['list.needsYou', 'list.myProjects'];
  } else {
    tiles = ['my.overdue', 'my.dueSoon', 'my.blocked', 'my.done30', 'my.reviews'];
    charts = ['my.byState', 'my.dueWeeks'];
  }
  lists = lists.filter((k) => k === 'list.needsYou' || !hiddenLists.includes(k));
  return { tiles, charts, lists };
}
