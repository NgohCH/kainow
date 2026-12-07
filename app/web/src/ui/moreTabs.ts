/**
 * The project tabs' main row and the More list (spec 7.1). Kept apart from projectTabs.ts (which reads the roles and
 * rules) so the BinderTabs part and its render test can use it; projectTabs.ts re-exports all of it.
 */
import type { Meaning } from './meanings.ts';

interface TabLike { key: string; text: string; badge?: { count: number; meaning: Meaning } }

/** The tabs of the main row on an ordinary project; every other tab sits under More. */
export const MAIN_TAB_KEYS: readonly string[] = ['overview', 'discussion', 'notes', 'proposals', 'work', 'timeline', 'people', 'settings'];
/** The main row on a parent of sub-projects. */
export const PARENT_MAIN_TAB_KEYS: readonly string[] = ['overview', 'grid', 'sub-projects', 'shared-items', 'announcements', 'timeline', 'people', 'settings'];

/**
 * The main row and the More list, each in the order of `tabs`. Someone who reaches a parent only through a sub-project
 * has just Announcements and Shared items, both in the parent's main row: nothing goes under More.
 */
export function splitTabs<T extends TabLike>(tabs: T[], isParent: boolean): { main: T[]; more: T[] } {
  const keys = isParent ? PARENT_MAIN_TAB_KEYS : MAIN_TAB_KEYS;
  return { main: tabs.filter((t) => keys.includes(t.key)), more: tabs.filter((t) => !keys.includes(t.key)) };
}

/** One badge for the More button: the sum of the hidden tabs' counts, in the meaning of the first tab that has one. */
export function moreBadge(more: TabLike[]): { count: number; meaning: Meaning } | undefined {
  const badged = more.filter((t) => t.badge && t.badge.count > 0);
  if (badged.length === 0) return undefined;
  return { count: badged.reduce((n, t) => n + (t.badge?.count ?? 0), 0), meaning: badged[0].badge!.meaning };
}

/** "More", or "More: Outputs" while the open tab is one of those under it. */
export function moreLabel(more: TabLike[], current: string): string {
  const open = more.find((t) => t.key === current);
  return open ? `More: ${open.text}` : 'More';
}
