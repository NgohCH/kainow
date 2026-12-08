/** Authorising several people's proposals at once (D140): each needs its own assignee and due date. */
import { waitingLine } from './changes.ts';
import { defaultDueOn, likelyAssignee, splitNames } from './records.ts';

/** The assignee choice that asks for an email address instead (as in the authorise form). */
export const INVITE = '__invite__';
/** The server's limit for one go. */
export const MAX_AT_ONCE = 100;

export interface ProposedSubtask { title: string; description: string | null; due: string | null; effortHours?: number | null }
export interface ManyProposal {
  id: string;
  kind: string;
  text: string;
  owner: string | null;
  due: string | null;
  reviewStatus: string;
  proposedSubtasks?: ProposedSubtask[] | null;
  dueReading: { state: string; earliest: string | null; latest: string | null };
}
interface PersonLike { userId: string; displayName: string; email: string }

export interface SubtaskTerms { on: boolean; title: string; description: string | null; assignee: string; email: string; dueOn: string; effortHours: number | null }
export interface ItemTerms { assignee: string; email: string; dueOn: string; subtasks: SubtaskTerms[] }

/** People's actions still waiting; one already sent for more approvals is finished on its own request. */
export function manyCandidates<T extends ManyProposal>(proposals: readonly T[], requested: ReadonlySet<string>): T[] {
  return proposals.filter((p) => p.kind === 'action' && p.reviewStatus === 'pending' && !requested.has(p.id));
}

export function startSubtask(s: ProposedSubtask): SubtaskTerms {
  return { on: true, title: s.title, description: s.description, assignee: '', email: '', dueOn: s.due ?? '', effortHours: s.effortHours ?? null };
}

export function startItem(p: ManyProposal, people: PersonLike[]): ItemTerms {
  return {
    assignee: likelyAssignee(splitNames(p.owner)[0] ?? null, people) ?? '',
    email: '',
    dueOn: defaultDueOn(p.dueReading) ?? '',
    subtasks: (p.proposedSubtasks ?? []).map(startSubtask),
  };
}

/** Whether an item holds something typed or ticked. */
export const isTyped = (draft: { on: boolean; terms: ItemTerms }, start: ItemTerms): boolean => draft.on || JSON.stringify(draft.terms) !== JSON.stringify(start);

const hasPerson = (t: { assignee: string; email: string }): boolean => (t.assignee === INVITE ? /^[^@\s]+@[^@\s]+$/.test(t.email.trim()) : t.assignee !== '');

/** What one item still needs, or null. */
export function itemProblem(t: ItemTerms): string | null {
  if (!hasPerson(t)) return 'Choose an assignee.';
  if (t.dueOn === '') return 'Give a due date.';
  const sub = t.subtasks.find((s) => s.on && (!hasPerson(s) || s.dueOn === '' || s.title.trim() === ''));
  return sub ? 'Each subtask needs a title, an assignee and a due date; untick a subtask to leave it out.' : null;
}

const person = (t: { assignee: string; email: string }) => (t.assignee === INVITE ? { inviteEmail: t.email.trim() } : { assigneeId: t.assignee });

export const subtaskBody = (s: SubtaskTerms) => ({ title: s.title, description: s.description, ...person(s), dueOn: s.dueOn, ...(s.effortHours === null ? {} : { effortHours: s.effortHours }) });

/** The body's items, each with the terms of a single authorisation. The proposer's description is used as it is. */
export function buildItems(items: Array<[string, ItemTerms]>) {
  return items.map(([proposalId, t]) => ({ proposalId, ...person(t), dueOn: t.dueOn, subtasks: t.subtasks.filter((s) => s.on).map(subtaskBody) }));
}

/** Who had authorised a proposal before this person did (the server's answer to a second authorisation). */
export interface AlreadyAuthorised { by: { id: string; displayName: string }; at: string }

/** What to say when the proposal had already been authorised: by whom, and that these choices were not applied. */
export function alreadyAuthorisedLine(a: AlreadyAuthorised, meId: string): string {
  return a.by.id === meId
    ? 'You had already authorised this; the choices you made just now were not applied.'
    : `Already authorised by ${a.by.displayName}; your choices were not applied.`;
}

export type ManyResult =
  | { proposalId: string; ok: true; record: { kind: string; id: string }; alreadyAuthorised?: AlreadyAuthorised }
  | { proposalId: string; ok: true; waiting: true; request: { requiredApprovals: number; approvals: unknown[] } }
  | { proposalId: string; ok: false; error: string };

/** How one of them ended: its state, and what there is to say about it. */
export function resultLine(r: ManyResult, meId = ''): { word: string; detail: string } {
  if (!r.ok) return { word: 'Not authorised', detail: r.error };
  if ('waiting' in r) return { word: waitingLine(r.request), detail: 'Another Owner or Sponsor can approve it below.' };
  return r.alreadyAuthorised
    ? { word: 'Already authorised', detail: alreadyAuthorisedLine(r.alreadyAuthorised, meId) }
    : { word: 'Authorised', detail: 'It is now on the Work tab.' };
}
