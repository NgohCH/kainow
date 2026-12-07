import type { ReactNode } from 'react';

/** A main column and a facts panel (20 rem) on wide screens; below 900 px the panel comes first, full width. */
export function DetailLayout({ main, panel, panelLabel }: { main: ReactNode; panel: ReactNode; panelLabel: string }) {
  return (
    <div className="detail-layout">
      <div className="detail-main">{main}</div>
      <aside className="facts-panel" aria-label={panelLabel}>{panel}</aside>
    </div>
  );
}
