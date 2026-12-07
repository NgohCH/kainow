import { cloneElement, useId, type ReactElement, type ReactNode } from 'react';
import { fieldDescribedBy } from './parts.ts';

/** A label, its single control, a hint and an error, tied together with id and aria-describedby. */
export function Field({ label, hint, error, children }: { label: ReactNode; hint?: ReactNode; error?: ReactNode; children: ReactElement<{ id?: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean }> }) {
  const base = useId();
  const id = children.props.id ?? `${base}-control`;
  const hintId = `${base}-hint`;
  const errorId = `${base}-error`;
  const described = fieldDescribedBy(base, { hint: !!hint, error: !!error, existing: children.props['aria-describedby'] });
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {hint ? <p className="field-hint" id={hintId}>{hint}</p> : null}
      {cloneElement(children, { id, 'aria-describedby': described, 'aria-invalid': error ? true : children.props['aria-invalid'] })}
      {error ? <p className="field-error" id={errorId}>{error}</p> : null}
    </div>
  );
}
