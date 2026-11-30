/**
 * Arranging Home by keyboard and pointer (11a.5 spec section 8). Pure: the keys of a pick-up, the slot a pointer is over,
 * and the words the live region says. The page (Arrange.tsx) only draws them.
 */

import type { HomeItemKey } from '../homeItems.ts';

export type KeyAction = { action: 'pick' | 'move' | 'drop' | 'cancel' | 'none'; to?: number };

/**
 * What a key does on an item's handle. Space or Enter picks the item up and drops it again; while it is picked up the
 * arrow keys move it one place (left and up earlier, right and down later, clamped at the ends), Home and End move it to
 * the first or last place, and Escape puts it back where it was.
 */
export function keyStep(state: { picked: HomeItemKey | null; index: number; length: number }, key: string): KeyAction {
  const select = key === ' ' || key === 'Spacebar' || key === 'Enter';
  if (!state.picked) return select ? { action: 'pick' } : { action: 'none' };
  if (select) return { action: 'drop' };
  if (key === 'Escape' || key === 'Esc') return { action: 'cancel' };
  const last = Math.max(0, state.length - 1);
  const to = (n: number) => ({ action: 'move' as const, to: Math.max(0, Math.min(last, n)) });
  if (key === 'ArrowLeft' || key === 'ArrowUp') return to(state.index - 1);
  if (key === 'ArrowRight' || key === 'ArrowDown') return to(state.index + 1);
  if (key === 'Home') return to(0);
  if (key === 'End') return to(last);
  return { action: 'none' };
}

/** The slot whose centre is nearest the pointer; 0 when there are no slots. */
export function dropIndex(pointerX: number, pointerY: number, rects: readonly DOMRect[]): number {
  let best = 0;
  let bestDistance = Infinity;
  rects.forEach((r, i) => {
    const dx = pointerX - (r.left + r.width / 2);
    const dy = pointerY - (r.top + r.height / 2);
    const d = dx * dx + dy * dy;
    if (d < bestDistance) {
      bestDistance = d;
      best = i;
    }
  });
  return best;
}

/** "My overdue tasks moved to position 3 of 8": `to` counts from 0, the words from 1. */
export function announce(label: string, to: number, length: number): string {
  return `${label} moved to position ${to + 1} of ${length}`;
}

/** What the live region says when an item is picked up, dropped or put back. */
export const pickedUp = (label: string, at: number, length: number) =>
  `${label} picked up, position ${at + 1} of ${length}. Use the arrow keys to move it, Space or Enter to drop it, or Escape to put it back.`;
export const dropped = (label: string, at: number, length: number) => `${label} dropped at position ${at + 1} of ${length}`;
export const putBack = (label: string, at: number, length: number) => `${label} put back at position ${at + 1} of ${length}`;

/**
 * Turns "put `key` at place `to` among the items drawn" into a place among the band's shown keys, which can include an
 * available key the page could not draw (no value in the reply). The key goes just before the drawn item that will
 * follow it, or just after the last drawn item when it goes last.
 */
export function shownIndexFor(drawn: readonly HomeItemKey[], shown: readonly HomeItemKey[], key: HomeItemKey, to: number): number {
  const drawnRest = drawn.filter((k) => k !== key);
  const shownRest = shown.filter((k) => k !== key);
  if (drawnRest.length === 0) return shownRest.length;
  if (to < drawnRest.length) {
    const at = shownRest.indexOf(drawnRest[Math.max(0, to)]);
    return at < 0 ? shownRest.length : at;
  }
  const after = shownRest.indexOf(drawnRest[drawnRest.length - 1]);
  return after < 0 ? shownRest.length : after + 1;
}

/** Arranging needs the saved preferences: it is off while they load and when they could not be loaded. */
export function canArrange(ready: boolean, failed: boolean): boolean {
  return ready && !failed;
}
