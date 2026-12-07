import type { ReactNode } from 'react';

/** A row of stat tiles of equal height: 2 to 5 across, 2 per row on a phone. */
export function TileRow({ children }: { children: ReactNode }) {
  return <div className="tile-row">{children}</div>;
}
