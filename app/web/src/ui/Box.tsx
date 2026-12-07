import type { HTMLAttributes, ReactNode, Ref } from 'react';
import { meaningVar } from './StatusLabel.tsx';
import type { Meaning } from './meanings.ts';

/** The elements a box may be: a section by default; an article, list item, dialog div and the like where the page needs one. */
export type BoxElement = 'section' | 'article' | 'aside' | 'div' | 'li';

/**
 * A titled box. The state shows in its left or top edge; the state word belongs in a StatusLabel inside it.
 * `action` (a link or button) sits at the right of the title, in a .box-head row.
 * `label` names an untitled box; `className` adds classes. `bare` drops the frame where the box sits inside another box.
 * `as` picks another element; other attributes (role, tabIndex, onKeyDown, aria-*) and `ref` pass through to it.
 */
export function Box({ title, headingLevel = 2, meaning, edge = 'left', action, id, labelledBy, label, className, bare, as = 'section', ref, children, ...rest }: {
  title?: string; headingLevel?: 2 | 3 | 4; meaning?: Meaning; edge?: 'left' | 'top'; action?: ReactNode;
  id?: string; labelledBy?: string; label?: string; className?: string; bare?: boolean; as?: BoxElement; ref?: Ref<HTMLElement>; children?: ReactNode;
} & Omit<HTMLAttributes<HTMLElement>, 'title' | 'className' | 'id' | 'children'>) {
  const H = `h${headingLevel}` as 'h2' | 'h3' | 'h4';
  const El = as as 'section';
  const cls = bare ? className : `box${meaning ? ` edge-${edge} m-${meaningVar(meaning)}` : ''}${className ? ` ${className}` : ''}`;
  const heading = title && <H className="box-title">{title}</H>;
  return (
    <El className={cls} id={id} aria-labelledby={labelledBy} aria-label={label} ref={ref} {...rest}>
      {action ? <div className="box-head">{heading}{action}</div> : heading}
      {children}
    </El>
  );
}
