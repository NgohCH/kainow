import { meaningVar } from './StatusLabel.tsx';
import type { Meaning } from './meanings.ts';
import { countWords } from './parts.ts';

/** A small round number. The number is shown; the words (with the meaning) are for screen readers. Nothing at 0. */
export function CountBadge({ count, meaning }: { count: number; meaning?: Meaning }) {
  if (count <= 0) return null;
  return (
    <span className={`count-badge${meaning ? ` m-${meaningVar(meaning)}` : ''}`}>
      <span aria-hidden="true">{count}</span>
      <span className="visually-hidden">{countWords(count, meaning)}</span>
    </span>
  );
}
