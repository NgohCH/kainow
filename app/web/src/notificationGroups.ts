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
  /** How many of this kind there are: the loaded ones, or all of them once the server has counted (withCounts). */
  total: number;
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
      k = { kind: n.kind, label: kindWords(n.kind), items: [], unread: 0, total: 0 };
      g.kinds.push(k);
    }
    k.items.push(n);
    k.total += 1;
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

/** `GET /notifications/counts`: every notice of each group and kind, not only those loaded (audit M11). */
export interface GroupCounts {
  key: string;
  kinds: Array<{ kind: string; total: number; unread: number }>;
}

/**
 * The groups with the server's counts in place of the loaded ones, so "33 notices, 33 unread" is said although only 30
 * are loaded. Loaded notices count as the page holds them (one just marked read is read); a kind the server did not count
 * keeps its loaded figures.
 */
export function withCounts(groups: ProjectGroup[], counts: readonly GroupCounts[] | null): ProjectGroup[] {
  if (!counts) return groups;
  const byKey = new Map(counts.map((c) => [c.key, new Map(c.kinds.map((k) => [k.kind, k]))]));
  return groups.map((g) => {
    const server = byKey.get(g.key);
    if (!server) return g;
    const kinds = g.kinds.map((k) => {
      const s = server.get(k.kind);
      if (!s) return k;
      // The loaded ones as the page holds them, plus the server's unread among those not loaded (at most how many those are).
      const notLoaded = Math.max(0, s.total - k.items.length);
      return { ...k, total: k.items.length + notLoaded, unread: k.unread + Math.max(0, Math.min(s.unread - k.unread, notLoaded)) };
    });
    return { ...g, kinds, total: kinds.reduce((n, k) => n + k.total, 0), unread: kinds.reduce((n, k) => n + k.unread, 0) };
  });
}

/** The counts once a whole group has been marked read on the server. */
export const countsAfterGroupRead = (counts: readonly GroupCounts[] | null, key: string): GroupCounts[] | null =>
  counts && counts.map((c) => (c.key === key ? { ...c, kinds: c.kinds.map((k) => ({ ...k, unread: 0 })) } : c));
