import { useEffect, useRef, useState } from 'react';
import { type FocusBack, type RowForm, type RowFormKind, closeRowForm, openRowForm } from './rowForm.ts';

/**
 * The one form open below a table: `open` opens (and closes any other), `close` closes it. The form moves focus into
 * itself when it opens; when it closes, focus goes back to the row's button (cancel) or the row (done).
 */
export function useRowForm() {
  const [form, setForm] = useState<RowForm>(null);
  const back = useRef<FocusBack>(null);
  const open = (kind: RowFormKind, id: string) => setForm((f) => openRowForm(f, kind, id));
  const close = (kind: RowFormKind, id: string, outcome: 'cancel' | 'done') => {
    const closed = closeRowForm(form, { kind, id }, outcome);
    back.current = closed.focus;
    setForm(closed.form);
  };
  useEffect(() => {
    if (form) return;
    const to = back.current;
    if (!to) return;
    back.current = null;
    (document.getElementById(to.elementId) ?? document.getElementById(to.fallbackId))?.focus();
  }, [form]);
  return { form, open, close };
}
