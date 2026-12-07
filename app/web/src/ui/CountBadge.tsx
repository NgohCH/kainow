import { meaningVar } from './StatusLabel.tsx';
import type { Meaning } from './meanings.ts';
import { countWords } from './parts.ts';

/**
 * A small round number. The number is shown; the words (with the meaning) are for screen readers. Nothing at 0.
 * `max` caps the number shown ("99+"); the words keep the full count.
 */
export function CountBadge({ count, meaning, max }: { count: number; meaning?: Meaning; max?: number }) {
  if (count <= 0) return null;
  return (
    <span className={`count-badge${meaning ? ` m-${meaningVar(meaning)}` : ''}`}>
      <span aria-hidden="true">{max !== undefined && count > max ? `${max}+` : count}</span>
      <span className="visually-hidden">{countWords(count, meaning)}</span>
    </span>
  );
}
