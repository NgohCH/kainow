import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { serverNow } from '../api.ts';
import { STAY, WARNING_TEXT, timeLeftText } from '../idle.ts';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { Box } from '../ui/Box.tsx';

/** The warning's own element, so the page can tell input inside it from input elsewhere. */
export const IDLE_WARNING_ID = 'idle-warning';

/**
 * Two minutes before the session ends for being idle (D166 item 1). A modal alert: the focus is on "Stay signed in", Escape
 * does the same, and focus goes back to where it was afterwards. The time left is said in words and updated every 15 seconds.
 *
 * It is its own modal <dialog>, drawn straight into the document body (outside the page, which may be inert) and opened
 * with showModal() when it appears, so it sits in the top layer above a side panel, the Go to box or the phone's person
 * menu that is already open, instead of under their backdrop.
 */
export function IdleWarning({ endsAt, onStay, busy = false, failed = false }: { endsAt: number; onStay: () => void; busy?: boolean; failed?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [now, setNow] = useState(() => serverNow());
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const d = dialog.current;
    if (d && !d.open) {
      try {
        d.showModal();
      } catch {
        d.setAttribute('open', '');
      }
    }
    button.current?.focus();
    return () => {
      if (d?.open) d.close();
      if (before && document.contains(before)) before.focus();
    };
  }, []);
  useEffect(() => {
    const t = setInterval(() => setNow(serverNow()), 15_000);
    return () => clearInterval(t);
  }, []);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      // The same as "Stay signed in"; the browser's own Escape (which would close the dialog) is stopped.
      e.preventDefault();
      e.stopPropagation();
      onStay();
    } else if (e.key === 'Tab') {
      // The only control: focus stays on it while the warning is open.
      e.preventDefault();
      button.current?.focus();
    }
  };
  return createPortal(
    <dialog
      ref={dialog}
      id={IDLE_WARNING_ID}
      className="idle-warning-dialog"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="idle-warning-title"
      aria-describedby="idle-warning-left"
      onKeyDown={onKeyDown}
      onCancel={(e) => {
        e.preventDefault();
        onStay();
      }}
    >
      <Box as="div" className="stack idle-warning">
        <h2 id="idle-warning-title" className="box-title">{WARNING_TEXT}</h2>
        <p id="idle-warning-left" role="timer" aria-live="polite">{timeLeftText(endsAt - now)}</p>
        {failed && <Notice tone="error">Could not reach Kainow. Try again.</Notice>}
        <Button ref={button} type="button" variant="main" disabled={busy} onClick={onStay}>{STAY}</Button>
      </Box>
    </dialog>,
    document.body,
  );
}
