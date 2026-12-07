/**
 * The project attention statement (D177, option A; role-based experience spec 6.5): one sentence built only from facts
 * Kainow already computes for a project, in a fixed order, so it reads the same way on every project. It adds no rule
 * and no judgement: with nothing to report it says so, never "On track".
 */

/** What is known about one project. A fact left undefined is not known here (a hidden Leadership field, say). */
export interface AttentionFacts {
  overdue?: number;
  blocked?: number;
  missedMilestones?: number;
  significantRisks?: number;
  missingRole?: boolean;
  noIndependentEscalation?: boolean;
  deadlineReview?: boolean;
}

export type AttentionKey = keyof AttentionFacts;

export interface AttentionPart {
  key: AttentionKey;
  words: string;
}

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** The parts that apply, in the fixed order of spec 6.5. */
export function attentionParts(f: AttentionFacts): AttentionPart[] {
  const out: AttentionPart[] = [];
  if ((f.overdue ?? 0) > 0) out.push({ key: 'overdue', words: count(f.overdue!, 'overdue task', 'overdue tasks') });
  if ((f.blocked ?? 0) > 0) out.push({ key: 'blocked', words: count(f.blocked!, 'blocked task', 'blocked tasks') });
  if ((f.missedMilestones ?? 0) > 0) out.push({ key: 'missedMilestones', words: count(f.missedMilestones!, 'missed milestone', 'missed milestones') });
  if ((f.significantRisks ?? 0) > 0) out.push({ key: 'significantRisks', words: count(f.significantRisks!, 'significant risk', 'significant risks') });
  if (f.missingRole) out.push({ key: 'missingRole', words: 'a required role is empty' });
  if (f.noIndependentEscalation) out.push({ key: 'noIndependentEscalation', words: 'no independent escalation route' });
  if (f.deadlineReview) out.push({ key: 'deadlineReview', words: 'deadline review due' });
  return out;
}

const ALL_KEYS: readonly AttentionKey[] = ['overdue', 'blocked', 'missedMilestones', 'significantRisks', 'missingRole', 'noIndependentEscalation', 'deadlineReview'];

/** Every fact is known, so "Nothing needs attention" is the whole truth rather than the truth about what is shown. */
export const allKnown = (f: AttentionFacts): boolean => ALL_KEYS.every((k) => f[k] !== undefined);

/** What is said when no part applies. */
export const nothingLine = (f: AttentionFacts): string => (allKnown(f) ? 'Nothing needs attention.' : 'Nothing needs attention in the figures shown.');

/** The whole sentence as plain text, for a table cell's sort, an export or a screen reader summary. */
export function attentionStatement(f: AttentionFacts): string {
  const parts = attentionParts(f);
  return parts.length === 0 ? nothingLine(f) : `Needs attention: ${parts.map((p) => p.words).join(', ')}.`;
}

/** How much needs attention, for sorting a table by it: the number of parts that apply. */
export const attentionWeight = (f: AttentionFacts): number => attentionParts(f).length;
