import type { FilterChipModel } from '../route.ts';

/** An active address filter as a removable chip ("Showing: overdue ✕"); the ✕ opens the page with no filter. */
export function FilterChip({ chip }: { chip: FilterChipModel | null }) {
  if (!chip) return null;
  return (
    <p className="chips">
      <span className="chip">
        {chip.text}
        <a href={chip.clearHref} className="chip-clear" aria-label={chip.clearLabel}>
          <span aria-hidden="true">✕</span>
        </a>
      </span>
    </p>
  );
}
