import { useCallback, useRef, useState } from 'react';

/**
 * One request at a time: a second click while the first is on its way is ignored, so a form is not sent twice
 * (which would show a 409 after a success). `busy` is for disabling the buttons; the ref closes the gap before
 * the page has redrawn.
 */
export function useOnce(): { busy: boolean; once: (work: () => Promise<void>) => Promise<void> } {
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  const once = useCallback(async (work: () => Promise<void>) => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    try {
      await work();
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }, []);
  return { busy, once };
}
