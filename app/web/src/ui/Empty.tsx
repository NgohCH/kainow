import type { ReactNode } from 'react';

/** The one sentence shown where a list has nothing, with an optional next step. */
export function Empty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <p className="empty-line">
      {children}
      {action ? <> {action}</> : null}
    </p>
  );
}
