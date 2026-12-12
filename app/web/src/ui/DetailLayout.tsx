import type { ReactNode } from 'react';
import { STACKED_MEDIA, useMedia } from './useMedia.ts';

/**
 * A main column and a facts panel (20 rem) on wide screens; below 900 px the panel comes first, full width. It comes first
 * in the page itself, not only on screen, so the keyboard and a screen reader meet it in the order it is drawn (audit M1).
 */
export function DetailLayout({ main, panel, panelLabel }: { main: ReactNode; panel: ReactNode; panelLabel: string }) {
  const stacked = useMedia(STACKED_MEDIA);
  // The same key in both places, so moving it keeps whatever is open in it.
  const aside = <aside key="panel" className="facts-panel" aria-label={panelLabel}>{panel}</aside>;
  return (
    <div className="detail-layout">
      {stacked && aside}
      <div key="main" className="detail-main">{main}</div>
      {!stacked && aside}
    </div>
  );
}
