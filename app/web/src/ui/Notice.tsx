import type { ReactNode, Ref } from 'react';
import { NOTICE_SYMBOL, noticeRole, type NoticeTone } from './parts.ts';

/**
 * A message in a box with an edge, a symbol and words. Pass `focusRef` to let the caller move focus to it.
 * `live={false}` leaves out the live-region role: for a message that is simply on the page (a past failure, a standing warning),
 * or one that sits inside a StatusRegion that does the announcing. `id` lets a control point at it with aria-describedby.
 * `role` overrides the tone's live role: a warning that must interrupt (a draft that can no longer be read) passes 'alert'.
 */
export function Notice({ tone, children, focusRef, live = true, id, role }: { tone: NoticeTone; children: ReactNode; focusRef?: Ref<HTMLDivElement>; live?: boolean; id?: string; role?: 'alert' | 'status' }) {
  return (
    <div className={`notice notice-${tone}`} id={id} role={live ? role ?? noticeRole(tone) : undefined} tabIndex={focusRef ? -1 : undefined} ref={focusRef}>
      <span aria-hidden="true" className="notice-symbol">{NOTICE_SYMBOL[tone]}</span>
      <div className="notice-text">{children}</div>
    </div>
  );
}
