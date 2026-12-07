import type { ReactNode } from 'react';

/** Boxes in a grid whose rows stretch to equal height. */
export function BoxGrid({ children }: { children: ReactNode }) {
  return <div className="box-grid">{children}</div>;
}
