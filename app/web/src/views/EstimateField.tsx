import { useId } from 'react';
import { formatEstimate, parseEstimate } from '../estimate.ts';

/** What an Estimate box holds, as terms to send: `hours` is null for a blank box (no estimate), `error` for text that is not one. */
export function readEstimateBox(text: string, hoursPerDay: number): { hours: number | null; error: string | null } {
  if (text.trim() === '') return { hours: null, error: null };
  const r = parseEstimate(text, hoursPerDay);
  return 'error' in r ? { hours: null, error: r.error } : { hours: r.hours, error: null };
}

/** The text a stored estimate is first shown as in an Estimate box. */
export const estimateText = (hours: number | null | undefined, hoursPerDay: number): string => (hours === null || hours === undefined ? '' : formatEstimate(hours, hoursPerDay));

/** The Estimate field (D160): hours or days as text; the problem is written next to it. Never a capacity figure. */
export function EstimateField({ value, onChange, hoursPerDay, hint = 'In hours or days, such as 6 h or 1.5 d' }: { value: string; onChange: (v: string) => void; hoursPerDay: number; hint?: string }) {
  const id = useId();
  const { error } = readEstimateBox(value, hoursPerDay);
  const describedBy = `${id}-hint${error ? ` ${id}-error` : ''}`;
  return (
    <div className="stack">
      <label htmlFor={id}>Estimate</label>
      <input id={id} value={value} maxLength={30} aria-invalid={error ? true : undefined} aria-describedby={describedBy} onChange={(e) => onChange(e.target.value)} />
      <p id={`${id}-hint`} className="hint">{hint}</p>
      {error && <p id={`${id}-error`} className="error" role="alert">{error}</p>}
    </div>
  );
}
