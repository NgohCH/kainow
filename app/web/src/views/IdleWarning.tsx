import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { serverNow } from '../api.ts';
import { STAY, WARNING_TEXT, timeLeftText } from '../idle.ts';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { Box } from '../ui/Box.tsx';

/**
 * Two minutes before the session ends for being idle (D166 item 1). A modal alert: the focus is on "Stay signed in", Escape
 * does the same, and focus goes back to where it was afterwards. The time left is said in words and updated every 15 seconds.
 */
export function IdleWarning({ endsAt, onStay, busy = false, failed = false }: { endsAt: number; onStay: () => void; busy?: boolean; failed?: boolean }) {
  const button = useRef<HTMLButtonElement>(null);
  const [now, setNow] = useState(() => serverNow());
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    button.current?.focus();
    return () => {
      if (before && document.contains(before)) before.focus();
    };
  }, []);
  useEffect(() => {
    const t = setInterval(() => setNow(serverNow()), 15_000);
    return () => clearInterval(t);
  }, []);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      onStay();
    } else if (e.key === 'Tab') {
      // The only control: focus stays on it while the warning is open.
      e.preventDefault();
      button.current?.focus();
    }
  };
  return (
    <div className="idle-warning-backdrop">
      <Box as="div" className="stack idle-warning" role="alertdialog" aria-modal="true" labelledBy="idle-warning-title" aria-describedby="idle-warning-left" onKeyDown={onKeyDown}>
        <h2 id="idle-warning-title" className="box-title">{WARNING_TEXT}</h2>
        <p id="idle-warning-left" role="timer" aria-live="polite">{timeLeftText(endsAt - now)}</p>
        {failed && <Notice tone="warning">Could not reach Kainow. Try again.</Notice>}
        <Button ref={button} type="button" variant="main" disabled={busy} onClick={onStay}>{STAY}</Button>
      </Box>
    </div>
  );
}
