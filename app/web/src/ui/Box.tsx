import type { ReactNode } from 'react';
import { meaningVar } from './StatusLabel.tsx';
import type { Meaning } from './meanings.ts';

/**
 * A titled box. The state shows in its left or top edge; the state word belongs in a StatusLabel inside it.
 * `action` (a link or button) sits at the right of the title, in a .box-head row.
 * `label` names an untitled box; `className` adds classes. `bare` drops the frame where the box sits inside another box.
 */
export function Box({ title, headingLevel = 2, meaning, edge = 'left', action, id, labelledBy, label, className, bare, children }: {
  title?: string; headingLevel?: 2 | 3 | 4; meaning?: Meaning; edge?: 'left' | 'top'; action?: ReactNode;
  id?: string; labelledBy?: string; label?: string; className?: string; bare?: boolean; children?: ReactNode;
}) {
  const H = `h${headingLevel}` as 'h2' | 'h3' | 'h4';
  const cls = bare ? className : `box${meaning ? ` edge-${edge} m-${meaningVar(meaning)}` : ''}${className ? ` ${className}` : ''}`;
  const heading = title && <H className="box-title">{title}</H>;
  return (
    <section className={cls} id={id} aria-labelledby={labelledBy} aria-label={label}>
      {action ? <div className="box-head">{heading}{action}</div> : heading}
      {children}
    </section>
  );
}
