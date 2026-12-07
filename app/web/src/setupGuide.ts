// The Administrator's setup guide (D173): shapes of GET /setup-guide and pure helpers for its page and links.
import { dayText } from './golive.ts';
import { parseRoute } from './route.ts';
import type { Meaning } from './ui/meanings.ts';

export type Stage = 'install' | 'fourteen_days' | 'in_kainow' | 'go_live';
export type LineKind = 'auto' | 'checklist_confirm' | 'guide_confirm' | 'optional';

export interface GuideLine {
  key: string;
  stage: Stage;
  kind: LineKind;
  text: string;
  explanation: string;
  link: string;
  linkText: string;
  done: boolean;
  skipped: boolean;
  confirmedBy?: { id: string; name: string };
  confirmedAt?: string;
  note?: string | null;
  missing?: string[];
  waiting?: string;
}

export interface GuideView {
  closedAt: string | null;
  firstBackup: { phase: 'quiet' | 'reminding' | 'overdue'; dueBy: string | null; daysLeft: number | null } | null;
  done: number;
  total: number;
  lines: GuideLine[];
}

export const GUIDE_HREF = '#/setup-guide';
export const FROM_GUIDE = 'setup-guide';

/** The four stages, in the order of PREFLIGHT.md. */
export const STAGES: readonly { stage: Stage; heading: string; intro: string }[] = [
  { stage: 'install', heading: 'Install day: on the server', intro: 'Ask whoever installed Kainow. Kainow checks these itself where it can.' },
  { stage: 'fourteen_days', heading: 'Within 14 days: backups and updates', intro: 'Also done on the server. Kainow checks each of these itself.' },
  { stage: 'in_kainow', heading: 'In Kainow: you do these', intro: 'Each line opens the page where it is done. Come back here with "Back to the setup guide".' },
  { stage: 'go_live', heading: 'Before go-live', intro: 'The go-live checklist closes by itself once everything it needs is done.' },
];

export function lineState(l: GuideLine): { meaning: Meaning; word: 'Done' | 'Not done' | 'Skipped' | 'Confirmed' | 'You confirm' } {
  if (l.kind === 'guide_confirm') return l.done ? { meaning: 'ok', word: 'Confirmed' } : { meaning: 'attention', word: 'You confirm' };
  if (l.kind === 'optional') {
    if (!l.done) return { meaning: 'off', word: 'Not done' };
    return l.skipped ? { meaning: 'off', word: 'Skipped' } : { meaning: 'ok', word: 'Done' };
  }
  return l.done ? { meaning: 'ok', word: 'Done' } : { meaning: 'attention', word: 'Not done' };
}

export const progressText = (done: number, total: number): string => `${done} of ${total} lines done`;

/** An app link opened from the guide carries ?from=setup-guide, so that page offers the way back. */
export const withFrom = (link: string): string => (link.startsWith('#/') ? `${link}?from=${FROM_GUIDE}` : link);

/** True on a page (not the guide itself) opened from the guide. */
export function showBackLink(hash: string): boolean {
  const { path, query } = parseRoute(hash);
  return path !== GUIDE_HREF && query.get('from') === FROM_GUIDE;
}

export function confirmedText(l: GuideLine): string {
  return l.done && l.confirmedBy && l.confirmedAt ? `Confirmed by ${l.confirmedBy.name} on ${dayText(l.confirmedAt)}` : '';
}
