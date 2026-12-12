/** The Reviews page, one box per project (UI/UX review 03 change 2.3, U21). */
import type { NeedsYouItem } from './dashboard.ts';
import type { HeaderCount, ProjectBox } from './ui/byProject.ts';

export interface ReviewBox extends ProjectBox { items: NeedsYouItem[] }

/** How many things one item stands for: an AI run's row counts its proposals. */
const weight = (i: NeedsYouItem): number => (i.count && i.count > 1 ? i.count : 1);

/** One box per project, most waiting first, then by name; items keep their order (oldest first, as the server sends). */
export function reviewBoxes(items: NeedsYouItem[]): ReviewBox[] {
  const by = new Map<string, ReviewBox>();
  for (const i of items) {
    const box = by.get(i.projectId) ?? { projectId: i.projectId, projectName: i.projectName, counts: [], items: [] };
    box.items.push(i);
    by.set(i.projectId, box);
  }
  const boxes = [...by.values()].map((b) => ({ ...b, counts: [{ group: 'review' as const, count: b.items.reduce((n, i) => n + weight(i), 0) }] }));
  return boxes.sort((a, b) => b.counts[0].count - a.counts[0].count || a.projectName.localeCompare(b.projectName));
}

/** The box's header: "◆ 40 waiting". */
export const reviewCounts = (b: ReviewBox): HeaderCount[] => [{ key: 'review', meaning: 'review', word: `${b.counts[0].count} waiting` }];

/**
 * Whether the project has more than one person's action waiting, so the Proposals tab offers Authorise several there
 * (it takes people's actions only: not risks, decisions or questions, nor AI runs or imports).
 */
export const severalProposals = (b: ReviewBox): boolean => b.items.filter((i) => i.kind === 'proposal' && i.proposalKind === 'action').length > 1;
