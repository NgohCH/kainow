import type { ReactNode, Ref } from 'react';
import { NOTICE_SYMBOL, noticeRole, type NoticeTone } from './parts.ts';

/** A message in a box with an edge, a symbol and words. Pass `focusRef` to let the caller move focus to it. */
export function Notice({ tone, children, focusRef }: { tone: NoticeTone; children: ReactNode; focusRef?: Ref<HTMLDivElement> }) {
  return (
    <div className={`notice notice-${tone}`} role={noticeRole(tone)} tabIndex={focusRef ? -1 : undefined} ref={focusRef}>
      <span aria-hidden="true" className="notice-symbol">{NOTICE_SYMBOL[tone]}</span>
      <div className="notice-text">{children}</div>
    </div>
  );
}
