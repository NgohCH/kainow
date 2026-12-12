/** The task kinds of Needs you, most urgent first (the order of URGENCY in personal.service.ts). */
const TASK_RANK: Readonly<Record<string, number>> = { overdue: 0, blocked: 1, due_soon: 2 };

/**
 * Each task once (audit M5): a task both overdue and blocked, or blocked and due soon, is listed and counted only in its
 * most urgent group (Overdue, then Blocked, then Due soon), so "All N items" and the group counts are counts of tasks.
 * A task's items share its link. Other kinds pass through unchanged, in their order.
 */
export function oncePerTask<T extends { kind: string; link: string }>(items: T[]): T[] {
  const best = new Map<string, T>();
  for (const item of items) {
    const rank = TASK_RANK[item.kind];
    if (rank === undefined) continue;
    const seen = best.get(item.link);
    if (!seen || rank < TASK_RANK[seen.kind]) best.set(item.link, item);
  }
  return items.filter((item) => TASK_RANK[item.kind] === undefined || best.get(item.link) === item);
}
