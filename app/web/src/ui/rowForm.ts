/** The one form open below a table of rows (Authorise, Reject or Report a suspected secret), and where focus goes. */
export type RowFormKind = 'authorise' | 'reject' | 'report';
export type RowForm = { kind: RowFormKind; id: string } | null;
/** Where focus goes: the element, or its row when that element is gone. */
export type FocusBack = { to: 'opener' | 'row'; elementId: string; fallbackId: string } | null;

/** The id of the button that opens a form: the row's Authorise or Reject button, or its More button for the report. */
export const openerId = (kind: RowFormKind, id: string): string => (kind === 'report' ? `more-${id}` : `${kind}-${id}`);

/** Opening a form closes any other: one at a time, and focus follows the one just opened. */
export function openRowForm(_current: RowForm, kind: RowFormKind, id: string): RowForm {
  return { kind, id };
}

/**
 * Closing `closing` (the form that asks to close). A form that is no longer the open one changes nothing. After "cancel"
 * focus returns to the button that opened it; after "done" the button is gone, so it goes to the row.
 */
export function closeRowForm(current: RowForm, closing: { kind: RowFormKind; id: string }, outcome: 'cancel' | 'done'): { form: RowForm; focus: FocusBack } {
  if (!current || current.kind !== closing.kind || current.id !== closing.id) return { form: current, focus: null };
  return {
    form: null,
    focus: outcome === 'done' ? { to: 'row', elementId: `item-${closing.id}`, fallbackId: `item-${closing.id}` } : { to: 'opener', elementId: openerId(closing.kind, closing.id), fallbackId: `item-${closing.id}` },
  };
}
