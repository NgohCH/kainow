import { useId, type InputHTMLAttributes, type ReactNode, type Ref } from 'react';
import { dateInWords } from '../format.ts';
import { fieldDescribedBy } from './parts.ts';

export type DateFieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'value'> & {
  /** The label's words, before the box. */
  label: ReactNode;
  /** The day as YYYY-MM-DD, or '' when empty. */
  value: string;
  /** Anything the label already held after the box (an existing hint), kept inside the label as before. */
  hint?: ReactNode;
  /** A class for the wrapper, beside date-field. */
  className?: string;
  ref?: Ref<HTMLInputElement>;
};

/**
 * The one native date box: a label holding its words and the box, then the date in words ("Wednesday 9 Dec 2026") under it once a
 * day is set. The box is described by the words while they show, then by any ids it was given. Every other prop goes on the input.
 */
export function DateField({ label, value, hint, className, ref, 'aria-describedby': existing, ...input }: DateFieldProps) {
  const base = useId();
  const words = dateInWords(value);
  return (
    <div className={['date-field', className].filter(Boolean).join(' ')}>
      <label>
        {label}
        <input ref={ref} {...input} type="date" value={value} aria-describedby={fieldDescribedBy(base, { hint: !!words, existing })} />
        {hint}
      </label>
      {words ? <span className="hint" id={`${base}-hint`}>{words}</span> : null}
    </div>
  );
}
