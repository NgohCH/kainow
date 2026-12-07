import { STATUS_LABEL, type ProjectStatus } from '../projects.ts';

/** The state tiles of the project list: each says its state as its label ("Active"), with its count. */
export function stateTiles(states: readonly ProjectStatus[], count: (s: ProjectStatus) => number): { state: ProjectStatus; label: string; value: string }[] {
  return states.map((state) => ({ state, label: STATUS_LABEL[state], value: String(count(state)) }));
}

/** A project card's one attention line ("1 overdue · Missing a required role"); null when nothing needs attention. */
export function attentionLine(flags: readonly string[]): string | null {
  return flags.length === 0 ? null : flags.join(' · ');
}
