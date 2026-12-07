import type { ReactNode } from 'react';

/** Boxes in a grid whose rows stretch to equal height. */
export function BoxGrid({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={className ? `box-grid ${className}` : 'box-grid'}>{children}</div>;
}
