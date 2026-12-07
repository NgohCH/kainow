import { useId } from 'react';
import { formatEstimate, readEstimateBox } from '../estimate.ts';

/** The Estimate field (D160): hours or days as text; the problem is written next to it. It says nothing about workload. */
export function EstimateField({ value, onChange, hoursPerDay, hint = 'In hours or days, such as 6 h or 1.5 d' }: { value: string; onChange: (v: string) => void; hoursPerDay: number; hint?: string }) {
  const id = useId();
  const { hours, error } = readEstimateBox(value, hoursPerDay);
  const describedBy = `${id}-hint ${id}-read`;
  return (
    <div className="stack">
      <label htmlFor={id}>Estimate</label>
      <input id={id} value={value} maxLength={30} aria-invalid={error ? true : undefined} aria-describedby={describedBy} onChange={(e) => onChange(e.target.value)} />
      <p id={`${id}-hint`} className="hint">{hint}</p>
      <p id={`${id}-read`} className={error ? 'field-error' : 'meta'} aria-live="polite">
        {error ?? (hours !== null ? `That is ${formatEstimate(hours, hoursPerDay)}.` : '')}
      </p>
    </div>
  );
}
