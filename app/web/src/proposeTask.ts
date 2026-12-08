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

/** Whether anything has been typed or chosen, so there is a draft worth keeping. */
export const hasDraft = (form: ProposeTaskForm): boolean => JSON.stringify(form) !== JSON.stringify(emptyProposeTask());

/** Where a project's draft is kept on this device (one per project; never sent anywhere). */
export const draftKey = (projectId: string): string => `kainow.proposeTask.${projectId}`;

export function readDraft(store: Pick<Storage, 'getItem'>, projectId: string): ProposeTaskForm | null {
  try {
    const raw = store.getItem(draftKey(projectId));
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<ProposeTaskForm>;
    return { ...emptyProposeTask(), ...v, startsAfter: Array.isArray(v.startsAfter) ? v.startsAfter.filter((s) => typeof s === 'string') : [] };
  } catch {
    return null;
  }
}

export function keepDraft(store: Pick<Storage, 'setItem' | 'removeItem'>, projectId: string, form: ProposeTaskForm): void {
  try {
    if (hasDraft(form)) store.setItem(draftKey(projectId), JSON.stringify(form));
    else store.removeItem(draftKey(projectId));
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
