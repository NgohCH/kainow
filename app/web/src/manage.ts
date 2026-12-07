/**
 * The Overview's "Manage this project" actions and the History tab's rows (D175, spec 7.2). Which actions to offer mirrors
 * what the Overview offered before; the server still decides every change and explains any refusal.
 */
import type { StagePeriod, Transition } from './api.ts';
import { formatDay, formatWhen } from './format.ts';
import { type HistoryLine, historyLineText } from './history.ts';
import { eventLine } from './imports.ts';
import { markOfField, personLabel } from './person.ts';
import { OUTCOME_LABEL, STATUS_LABEL, type TransitionOption } from './projects.ts';
import { STOPPED_LABEL } from './ui/graphics.ts';

/**
 * One action in "Manage this project". `form` opens its form at the top of the main column; `link` and `danger-link` go to
 * `href` (the Closing page); `action` acts at once (taking back the Project Manager's permission to close).
 */
export type ManageAction = { key: string; label: string; kind: 'form' | 'link' | 'action' | 'danger-link'; href?: string; transition?: TransitionOption };

export interface ManageInput {
  projectId: string;
  /** `transitionsFor(status, roles, isAdmin)`. */
  transitions: TransitionOption[];
  /** The Project Manager of an Active project may change its stage. */
  mayChangeStage: boolean;
  mayPrepare: boolean;
  /** An Owner or Sponsor of a project that can still close may let the Project Manager close it (or take that back). */
  mayDelegate: boolean;
  /** The Project Manager already may close it: the action takes that back. */
  delegated?: boolean;
  mayArchive: boolean;
  archived: boolean;
}

/**
 * The actions in order: the moves that do not close, Change stage, Prepare closure, letting the PM close it, Archive or
 * Unarchive, and last each move that closes, as a danger link to the Closing page. Empty when there is nothing to offer.
 */
export function manageActions(input: ManageInput): ManageAction[] {
  const closing = `#/projects/${input.projectId}/closing`;
  const out: ManageAction[] = input.transitions
    .filter((t) => t.to !== 'closed')
    .map((t) => ({ key: `to-${t.to}`, label: t.label, kind: 'form', transition: t }));
  if (input.mayChangeStage) out.push({ key: 'change-stage', label: 'Change stage', kind: 'form' });
  if (input.mayPrepare) out.push({ key: 'prepare-closure', label: 'Prepare closure', kind: 'link', href: closing });
  if (input.mayDelegate) {
    out.push(
      input.delegated
        ? { key: 'delegate-close', label: "Take back the Project Manager's permission to close", kind: 'action' }
        : { key: 'delegate-close', label: 'Let the PM close this project', kind: 'form' },
    );
  }
  if (input.mayArchive) out.push(input.archived ? { key: 'unarchive', label: 'Unarchive', kind: 'form' } : { key: 'archive', label: 'Archive', kind: 'form' });
  for (const t of input.transitions.filter((x) => x.to === 'closed')) {
    out.push({ key: `to-${t.to}`, label: `${t.label}…`, kind: 'danger-link', href: closing, transition: t });
  }
  return out;
}

/**
 * Whether the Overview shows "X may close this project. Allowed by …": while the Project Manager may close it, to
 * whoever the old "Closing and reviews" box showed to (the delegated PM, who may prepare the closure; anyone with
 * flagged items or tasks needing a new due date; an Owner or Sponsor while the project can still close).
 */
export function showDelegationLine(input: { delegated: boolean; mayPrepare: boolean; markedTasks: number; flags: number; ownerOrSponsor: boolean; closable: boolean }): boolean {
  return input.delegated && (input.mayPrepare || input.markedTasks > 0 || input.flags > 0 || (input.ownerOrSponsor && input.closable));
}

/** One line of the project's import history (`GET /projects/:id/history/events`). */
export interface ProjectEvent { id: string; kind: string; at: string; detail: Record<string, unknown>; reason: string | null; actor: string | null }

export type HistoryKind = 'Status' | 'Stage' | 'Deletion' | 'Import';
export const HISTORY_KINDS: HistoryKind[] = ['Status', 'Stage', 'Deletion', 'Import'];

/** A row of the History tab. `deletion` is the line it came from, for its title link and Restore button. */
export interface HistoryRow { key: string; at: string; kind: HistoryKind; what: string; who: string; details: string; deletion?: HistoryLine }

const stageWhat = (s: StagePeriod): string =>
  `${s.stage}${s.substage ? `: ${s.substage}` : ''} — from ${formatWhen(s.startedAt)}${s.endedAt ? ` to ${formatWhen(s.endedAt)}` : ' (current)'}${s.stopped ? ` (${STOPPED_LABEL[s.stopped].toLowerCase()})` : ''}`;

/** A deletion's sentence without the day in front: the When column carries it. */
const deletionWhat = (l: HistoryLine): string => {
  const text = historyLineText(l);
  const prefix = `${formatDay(l.at)} — `;
  return text.startsWith(prefix) ? text.slice(prefix.length) : text;
};

/**
 * The project's history as one list, newest first: status changes, stages, deletions and restorations, and imports.
 * Rows at the same moment keep that order (status change, then stage, then deletion, then import).
 */
export function historyRows(input: { stages: StagePeriod[]; deletions: HistoryLine[]; statusChanges: Transition[]; events?: ProjectEvent[] }): HistoryRow[] {
  const rows: HistoryRow[] = [
    ...input.statusChanges.map((t, i): HistoryRow => ({
      key: `status-${i}`,
      at: t.at,
      kind: 'Status',
      what: `${STATUS_LABEL[t.from]} → ${STATUS_LABEL[t.to]}${t.fastTrack ? ' (fast track)' : ''}${t.outcome ? `, ${OUTCOME_LABEL[t.outcome]}` : ''}`,
      who: t.actor,
      details: t.reason ?? '',
    })),
    ...input.stages.map((s, i): HistoryRow => ({ key: `stage-${i}`, at: s.startedAt, kind: 'Stage', what: stageWhat(s), who: '', details: s.reason ?? '' })),
    ...input.deletions.map((l, i): HistoryRow => ({
      key: `deletion-${i}`,
      at: l.at,
      kind: 'Deletion',
      what: deletionWhat(l),
      who: l.actor ? personLabel(markOfField(l, 'actor')) : l.kind === 'ai_connection' ? 'Kainow' : '',
      details: '',
      deletion: l,
    })),
    ...(input.events ?? []).map((e): HistoryRow => ({ key: `event-${e.id}`, at: e.at, kind: 'Import', what: eventLine(e), who: e.actor ?? '', details: '' })),
  ];
  // Array.prototype.sort is stable, so rows at the same moment keep the order above.
  return rows.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}
