// The idle timeout in the browser (D166 item 1): the pure parts. The server decides when a session ends; the page only
// warns two minutes before and tells the person when it did.

/** The warning shows this long before the session ends for being idle. */
export const IDLE_WARNING_MS = 120_000;
/** The page tells the server about the person's own input at most this often. */
export const ACTIVITY_THROTTLE_MS = 60_000;
export const SESSION_ENDED = 'Your session ended. Sign in again to carry on.';
export const WARNING_TEXT = "You'll be signed out in 2 minutes.";
export const STAY = 'Stay signed in';

export type IdleStep = { kind: 'wait'; at: number } | { kind: 'warn'; endsAt: number } | { kind: 'ended' };

/** What to do now: wait until the warning is due, warn, or the session has ended. Times are milliseconds since 1970. */
export function nextIdleStep(now: number, idleEndsAt: number): IdleStep {
  if (now >= idleEndsAt) return { kind: 'ended' };
  const warnAt = idleEndsAt - IDLE_WARNING_MS;
  return now >= warnAt ? { kind: 'warn', endsAt: idleEndsAt } : { kind: 'wait', at: warnAt };
}

/** Sends at most one activity message per throttle, however much input there is. A failed send is forgotten: the next input tries again after the throttle. */
export function createActivitySender(send: () => Promise<void>, now: () => number): { input(): void } {
  let last: number | null = null;
  return {
    input() {
      const t = now();
      if (last !== null && t - last < ACTIVITY_THROTTLE_MS) return;
      last = t;
      send().catch(() => undefined);
    },
  };
}

/** The time left in words, rounded up to the next 15 seconds ("1 minute left", "45 seconds left"). */
export function timeLeftText(msLeft: number): string {
  const seconds = Math.max(15, Math.ceil(Math.max(0, msLeft) / 15_000) * 15);
  if (seconds >= 120) return `${Math.floor(seconds / 60)} minutes left`;
  if (seconds >= 60) return seconds === 60 ? '1 minute left' : `1 minute ${seconds - 60} seconds left`;
  return `${seconds} seconds left`;
}
