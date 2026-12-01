import { useEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { TEST_RELEASE_HREF } from '../release-info.ts';
import { ARRANGE_HREF, PROFILE_HREF } from './menu.ts';

export const PERSON_BUTTON_ID = 'person-menu-button';

/**
 * The person menu (spec 6.2): a disclosure button with the person's name, opening My profile, Arrange my Home page,
 * Sign out and Sign out everywhere. Escape closes it and returns focus to the button; so does a click outside it, without
 * moving focus. It closes when the page changes. Below 900 px the open menu is a sheet over the page: a tap outside it
 * only closes it, so a control half under the panel (Home's "Arrange my page") is never tapped by mistake (WCAG 2.5.8);
 * the shell then makes the page behind it inert (ruling R20), told through `onOpenChange`.
 */
export function PersonMenu({
  name,
  hash,
  onSignOut,
  onSignOutEverywhere,
  extra,
  onOpenChange,
}: {
  name: string;
  hash: string;
  onSignOut: () => void;
  onSignOutEverywhere: () => void;
  /** Shown first in the menu (the AI spend meter on narrow screens, where the top bar has no room for it). */
  extra?: ReactNode;
  /** Told each time the menu opens or closes, in the same render (the shell makes the page behind it inert, R20). */
  onOpenChange?: (open: boolean) => void;
}) {
  const [open, setOpenState] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const setOpen = (next: boolean) => {
    setOpenState(next);
    onOpenChange?.(next);
  };

  useEffect(() => setOpen(false), [hash]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      document.getElementById(PERSON_BUTTON_ID)?.focus();
    };
    const onDown = (e: MouseEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, [open]);

  const initial = name.trim().charAt(0).toUpperCase() || '?';
  return (
    <div className="person-menu" ref={wrap}>
      <button type="button" id={PERSON_BUTTON_ID} className="person-button" aria-expanded={open} aria-controls="person-menu-panel" onClick={() => setOpen(!open)}>
        <span className="person-initial" aria-hidden="true">{initial}</span>
        <span className="person-name">{name}</span>
      </button>
      {/* Drawn below 900 px only (styles.css); inside the menu, so the document's outside-click check leaves it to close.
          It closes on click, not mousedown, so a whole tap lands on the scrim and the click does not reach what lay under it. */}
      {open && <div className="person-scrim" aria-hidden="true" onClick={() => setOpen(false)} />}
      {open && (
        <div id="person-menu-panel" className="person-panel">
          {extra}
          <ul>
            <li>
              {/* The link goes away with the menu, so focus moves to the page it opens. */}
              <a
                className="person-action"
                href={PROFILE_HREF}
                aria-current={hash === PROFILE_HREF ? 'page' : undefined}
                onClick={() => {
                  flushSync(() => setOpen(false));
                  document.getElementById('main')?.focus();
                }}
              >
                My profile
              </a>
            </li>
            <li>
              {/* Opens Home in arranging mode (11a.5 ruling R13); Home then puts its address back to #/. */}
              <a
                className="person-action"
                href={ARRANGE_HREF}
                onClick={() => {
                  flushSync(() => setOpen(false));
                  document.getElementById('main')?.focus();
                }}
              >
                Arrange my Home page
              </a>
            </li>
            <li>
              <a
                className="person-action"
                href={TEST_RELEASE_HREF}
                aria-current={hash === TEST_RELEASE_HREF ? 'page' : undefined}
                onClick={() => {
                  flushSync(() => setOpen(false));
                  document.getElementById('main')?.focus();
                }}
              >
                About this test release
              </a>
            </li>
            <li className="person-signout">
              <button type="button" className="person-action" onClick={onSignOut}>Sign out</button>
              <button type="button" className="person-action" onClick={onSignOutEverywhere}>Sign out everywhere</button>
            </li>
          </ul>
        </div>
      )}
    </div>
  );
}
