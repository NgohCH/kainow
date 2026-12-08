/**
 * Notifications grouped by project, then by kind (U12): the page listed 133 notices one under another, each with its own
 * Mark read. Nothing about which notices are sent, or what "Urgent" means, changes here: only how they are shown.
 */
import type { NotificationItem } from './notifications.ts';

/** How many notices of one kind a project shows before "Show all". */
export const GROUP_SHOWN = 5;

/** Words for the kinds most often sent; any other kind is its code in words ("risk_review_due" → "Risk review due"). */
const KIND_WORDS: Record<string, string> = {
  overdue: 'Overdue tasks',
  past_due_set: 'Due dates set in the past',
  reminder: 'Reminders',
  due_soon: 'Due soon',
  task_due: 'Tasks due',
  risk_review_due: 'Risk reviews due',
  risk_review_missed: 'Risk reviews missed',
  assignee_unavailable: 'Assignees away',
  message: 'Messages',
  notice: 'Announcements',
  mention: 'Mentions',
};

export function kindWords(kind: string): string {
  if (KIND_WORDS[kind]) return KIND_WORDS[kind];
  const words = kind.replace(/_/g, ' ').trim();
  return words ? words[0].toUpperCase() + words.slice(1) : 'Other notices';
}

export interface KindGroup {
  kind: string;
  label: string;
  items: NotificationItem[];
  unread: number;
}

export interface ProjectGroup {
  /** The project's id, or "none" for notices about no project (and those the person can no longer open). */
  key: string;
  name: string;
  kinds: KindGroup[];
  unread: number;
  total: number;
}

/**
 * The notices in groups: projects in the order of their newest notice (the list comes newest first), kinds within a
 * project likewise, notices newest first. A notice about a project the person can no longer open goes under "Other
 * notices", since its project name is not shown.
 */
export function groupNotifications(items: readonly NotificationItem[]): ProjectGroup[] {
  const projects = new Map<string, ProjectGroup>();
  for (const n of items) {
    const key = !n.noAccess && n.projectId ? n.projectId : 'none';
    let g = projects.get(key);
    if (!g) {
      g = { key, name: key === 'none' ? 'Other notices' : (n.projectName ?? 'A project'), kinds: [], unread: 0, total: 0 };
      projects.set(key, g);
    }
    let k = g.kinds.find((x) => x.kind === n.kind);
    if (!k) {
      k = { kind: n.kind, label: kindWords(n.kind), items: [], unread: 0 };
      g.kinds.push(k);
    }
    k.items.push(n);
    g.total += 1;
    if (n.readAt === null) {
      k.unread += 1;
      g.unread += 1;
    }
  }
  return [...projects.values()];
}

/** The unread notices of a project group, for "Mark this group read". */
export const unreadIds = (g: ProjectGroup): string[] => g.kinds.flatMap((k) => k.items.filter((n) => n.readAt === null).map((n) => n.id));
