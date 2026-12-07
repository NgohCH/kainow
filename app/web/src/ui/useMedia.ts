import { useEffect, useState } from 'react';

/** Below 768 px a task page puts the task first (5.1, U09): one-line project header, actions straight after the title. */
export const PHONE_MEDIA = '(max-width: 767px)';

/** Whether a media query matches, kept in step as the window is resized. False where there is no matchMedia. */
export function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia?.(query).matches ?? false);
  useEffect(() => {
    const media = window.matchMedia?.(query);
    if (!media) return;
    const sync = () => setMatches(media.matches);
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, [query]);
  return matches;
}
