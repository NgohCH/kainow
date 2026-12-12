/**
 * "Propose a task" (UI/UX review 03 change 2.1, U05): the few fields first, the rest under "More details", and an unsent
 * form kept as a draft on this device. The proposal is the same `POST /projects/:id/proposals` with kind `action` that
 * the Proposals tab sends: nothing becomes a task until the Owner or a Sponsor authorises it.
 */

export interface ProposeTaskForm {
  text: string;
  /** The chosen person's user id, or '' for "Not decided yet". */
  who: string;
  /** yyyy-mm-dd, or ''. */
  due: string;
  description: string;
  milestone: boolean;
  plannedStart: string;
  startsAfter: string[];
  estimate: string;
}

export const emptyProposeTask = (): ProposeTaskForm => ({ text: '', who: '', due: '', description: '', milestone: false, plannedStart: '', startsAfter: [], estimate: '' });

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/**
 * A date as "18 December 2026": the words the server reads as an exact due date (extraction/due.ts), so Authorise
 * starts with that date filled in, and the words people read in the proposals list.
 */
export function dueWords(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : '';
}

/**
 * The proposal's body. "Who" carries the person's exact name, which Authorise matches to that person; an estimate the
 * caller has already read as hours (or null).
 */
export function proposeTaskBody(form: ProposeTaskForm, people: Array<{ userId: string; displayName: string }>, effortHours: number | null): Record<string, unknown> {
  const owner = people.find((p) => p.userId === form.who)?.displayName ?? '';
  return {
    kind: 'action',
    text: form.text.trim(),
    owner,
    due: dueWords(form.due),
    description: form.description,
    ...(form.milestone ? { isMilestone: true } : form.plannedStart ? { plannedStart: form.plannedStart } : {}),
    ...(form.startsAfter.length > 0 ? { startsAfter: form.startsAfter } : {}),
    ...(effortHours !== null ? { effortHours } : {}),
  };
}

/** Where the panel starts: empty, or for a follow-up with "Follow-up to “A”." already written. */
export const startProposeTask = (followUpOf?: string): ProposeTaskForm =>
  followUpOf ? { ...emptyProposeTask(), description: `Follow-up to “${followUpOf}”.` } : emptyProposeTask();

/**
 * Whether anything has been typed or chosen, so there is a draft worth keeping: compared with the form the panel started
 * with, so opening "Propose a follow-up task" and closing it keeps nothing (audit M4).
 */
export const hasDraft = (form: ProposeTaskForm, start: ProposeTaskForm = emptyProposeTask()): boolean => JSON.stringify(form) !== JSON.stringify(start);

/**
 * Where a draft is kept on this device (never sent anywhere): one per project for "Propose a task", and one per task for
 * "Propose a follow-up task", so a follow-up to one task never opens in another task's panel or in "Propose a task".
 */
export const draftKey = (projectId: string, followUpTo?: string): string =>
  followUpTo ? `kainow.proposeTask.${projectId}.followUp.${followUpTo}` : `kainow.proposeTask.${projectId}`;

/** Which draft: a project's own, or a follow-up's (`followUpTo`, the task's id), and the form its panel starts with. */
export interface DraftPlace { followUpTo?: string; start?: ProposeTaskForm }

export function readDraft(store: Pick<Storage, 'getItem'>, projectId: string, followUpTo?: string): ProposeTaskForm | null {
  try {
    const raw = store.getItem(draftKey(projectId, followUpTo));
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<ProposeTaskForm>;
    return { ...emptyProposeTask(), ...v, startsAfter: Array.isArray(v.startsAfter) ? v.startsAfter.filter((s) => typeof s === 'string') : [] };
  } catch {
    return null;
  }
}

export function keepDraft(store: Pick<Storage, 'setItem' | 'removeItem'>, projectId: string, form: ProposeTaskForm, place: DraftPlace = {}): void {
  const key = draftKey(projectId, place.followUpTo);
  try {
    if (hasDraft(form, place.start)) store.setItem(key, JSON.stringify(form));
    else store.removeItem(key);
  } catch {
    // Storage may be full or turned off: the form still works, only the draft is not kept.
  }
}

/** A project's current people (active or starting soon), once each: the same list the project's pages choose from. */
export function currentPeople<M extends { userId: string; displayName: string; email: string; state: string; outside?: boolean; outsideDomain?: string | null }>(memberships: M[]) {
  return [
    ...new Map(
      memberships
        .filter((m) => m.state === 'active' || m.state === 'scheduled')
        .map((m) => [m.userId, { userId: m.userId, displayName: m.displayName, email: m.email, outside: m.outside, outsideDomain: m.outsideDomain }]),
    ).values(),
  ].sort((a, b) => a.displayName.localeCompare(b.displayName));
}

/** Who sees "Propose a task": anyone with a role in a project that is Draft, Planned or Active, as on the Proposals tab. */
export const mayProposeTask = (roles: readonly string[], status: string): boolean => roles.length > 0 && ['draft', 'planned', 'active'].includes(status);

/**
 * The project "Propose a task" opens in, outside a project (My tasks): the one picked, while it is still in the list,
 * otherwise the first. The list usually arrives after the button first renders, so an empty pick must not stick.
 */
export function chosenProject(projects: ReadonlyArray<{ id: string }>, picked: string): string {
  return projects.some((p) => p.id === picked) ? picked : (projects[0]?.id ?? '');
}
