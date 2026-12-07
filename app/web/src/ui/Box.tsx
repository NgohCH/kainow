import type { ReactNode } from 'react';
import { meaningVar } from './StatusLabel.tsx';
import type { Meaning } from './meanings.ts';

/**
 * A titled box. The state shows in its left or top edge; the state word belongs in a StatusLabel inside it.
 * `action` (a link or button) sits at the right of the title, in a .box-head row.
 */
export function Box({ title, headingLevel = 2, meaning, edge = 'left', action, id, labelledBy, children }: {
  title?: string; headingLevel?: 2 | 3 | 4; meaning?: Meaning; edge?: 'left' | 'top'; action?: ReactNode;
  id?: string; labelledBy?: string; children?: ReactNode;
}) {
  const H = `h${headingLevel}` as 'h2' | 'h3' | 'h4';
  const cls = `box${meaning ? ` edge-${edge} m-${meaningVar(meaning)}` : ''}`;
  const heading = title && <H className="box-title">{title}</H>;
  return (
    <section className={cls} id={id} aria-labelledby={labelledBy}>
      {action ? <div className="box-head">{heading}{action}</div> : heading}
      {children}
    </section>
  );
}
