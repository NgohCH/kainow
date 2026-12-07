import { meaningVar } from './StatusLabel.tsx';
import type { Meaning } from './meanings.ts';
import { countWords } from './parts.ts';

/**
 * A small round number. The number is shown; the words (with the meaning) are for screen readers. Nothing at 0.
 * `max` caps the number shown ("99+"); the words keep the full count. `word` replaces the meaning's word for screen readers
 * where a place already has its own (the menu's Reviews count says "waiting").
 */
export function CountBadge({ count, meaning, max, word }: { count: number; meaning?: Meaning; max?: number; word?: string }) {
  if (count <= 0) return null;
  return (
    <span className={`count-badge${meaning ? ` m-${meaningVar(meaning)}` : ''}`}>
      <span aria-hidden="true">{max !== undefined && count > max ? `${max}+` : count}</span>
      <span className="visually-hidden">{countWords(count, meaning, word)}</span>
    </span>
  );
}
