import { useEffect, useId, useRef, useState, type FocusEvent, type KeyboardEvent } from 'react';
import { CountBadge } from './CountBadge.tsx';
import type { Meaning } from './meanings.ts';
import { moreBadge, moreLabel } from './moreTabs.ts';

export interface BinderTab { key: string; href: string; text: string; badge?: { count: number; meaning: Meaning } }

/**
 * Project section navigation: links (they change the address), the open one marked in the person's tab style (styles.css).
 * `more` holds the tabs that do not fit the main row: a disclosure button (not a menu) opens their list. Enter or Space
 * opens it and moves focus to the first link; Escape, or focus moving out, closes it, and Escape returns to the button.
 */
export function BinderTabs({ label, tabs, more = [], current }: { label: string; tabs: BinderTab[]; more?: BinderTab[]; current: string }) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (open) list.current?.querySelector('a')?.focus();
  }, [open]);

  const inMore = more.some((t) => t.key === current);
  const badge = moreBadge(more);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && open) {
      e.preventDefault();
      setOpen(false);
      button.current?.focus();
    }
  };
  // Focus moving to somewhere outside the button and the list closes the list.
  const onBlur = (e: FocusEvent) => {
    const to = e.relatedTarget as Node | null;
    if (open && !(to && (button.current?.contains(to) || list.current?.contains(to)))) setOpen(false);
  };

  return (
    <nav className="binder-tabs" aria-label={label} onKeyDown={onKeyDown} onBlur={onBlur}>
      <ul className="tab-row">
        {tabs.map((t) => (
          <li key={t.key} className="tab-slot">
            <a href={t.href} className={t.key === current ? 'tab open' : 'tab'} aria-current={t.key === current ? 'page' : undefined}>
              {t.text}
              {t.badge && t.badge.count > 0 && <>{' '}<CountBadge count={t.badge.count} meaning={t.badge.meaning} /></>}
            </a>
          </li>
        ))}
        {more.length > 0 && (
          <li className="tab-slot tab-more">
            <button
              ref={button}
              type="button"
              className={inMore ? 'tab tab-more-button open' : 'tab tab-more-button'}
              aria-expanded={open}
              aria-controls={listId}
              aria-current={inMore ? 'page' : undefined}
              // Keeps focus where it is, so pressing More while a link has focus does not blur (and close) the list just before the click toggles it.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setOpen((v) => !v)}
            >
              {moreLabel(more, current)}
              {badge && <>{' '}<CountBadge count={badge.count} meaning={badge.meaning} /></>}
              <span className="tab-more-mark" aria-hidden="true">{open ? '▴' : '▾'}</span>
            </button>
          </li>
        )}
      </ul>
      {more.length > 0 && (
        <ul id={listId} ref={list} className="tab-more-list" hidden={!open}>
          {more.map((t) => (
            <li key={t.key}>
              <a
                href={t.href}
                aria-current={t.key === current ? 'page' : undefined}
                // Closing the list hides this link while it has focus; focus goes to More rather than dropping to the page body.
                onClick={() => {
                  setOpen(false);
                  button.current?.focus();
                }}
              >
                {t.text}
                {t.badge && t.badge.count > 0 && <>{' '}<CountBadge count={t.badge.count} meaning={t.badge.meaning} /></>}
              </a>
            </li>
          ))}
        </ul>
      )}
    </nav>
  );
}
