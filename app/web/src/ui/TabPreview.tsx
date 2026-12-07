import type { TabStyle } from '../prefs.ts';
import { CountBadge } from './CountBadge.tsx';

/** A small drawing of a tab style: three tabs, the middle one open with a count. For the eye only; its choice is named beside it. */
export function TabPreview({ style }: { style: TabStyle }) {
  return (
    <span className={`tab-preview tabs-${style}`} aria-hidden="true">
      <span className="tab-row">
        <span className="tab-slot"><span className="tab">One</span></span>
        <span className="tab-slot"><span className="tab open">Two <CountBadge count={2} meaning="review" /></span></span>
        <span className="tab-slot"><span className="tab">Three</span></span>
      </span>
    </span>
  );
}
