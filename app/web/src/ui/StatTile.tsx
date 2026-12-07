import type { ReactNode } from 'react';
import { meaningVar, StatusLabel } from './StatusLabel.tsx';
import { MEANINGS, type Meaning } from './meanings.ts';

/** A figure with its label, and an optional note or meter. The meter always states its value in text. */
export function StatTile({ label, value, note, meter, meaning, word, href, cue, pressed, onPress, children }: {
  label: string; value: string; note?: string; meter?: { value: number; max: number; text: string }; meaning?: Meaning;
  /** The status mark's word. An empty word, when the label already says the state, puts only the symbol beside the label. */
  word?: string; href?: string;
  /** A linked tile's "Open ›": last, at the bottom right, in the flow after the note, inside the tile's one link. */
  cue?: string;
  /** With onPress the tile is a toggle button (a filter); `pressed` says whether it is on. */
  pressed?: boolean; onPress?: () => void;
  /** A small picture under the figure (the Overview's stacked bar); nothing interactive, as the tile may be a link. */
  children?: ReactNode;
}) {
  const pct = meter && meter.max > 0 ? Math.max(0, Math.min(100, (meter.value / meter.max) * 100)) : 0;
  const symbolOnly = meaning !== undefined && word === '';
  const body = (
    <>
      <span className="stat-label">
        {symbolOnly && <span aria-hidden="true" className="status-symbol">{MEANINGS[meaning].symbol} </span>}
        {label}
      </span>
      <span className="stat-value">{value}</span>
      {meaning && !symbolOnly && <StatusLabel meaning={meaning} word={word} />}
      {note && <span className="stat-note">{note}</span>}
      {children}
      {meter && (
        <>
          <span className="meter" aria-hidden="true"><span style={{ width: `${pct}%` }} /></span>
          <span className="stat-note">{meter.text}</span>
        </>
      )}
      {cue && href && <span className="stat-open" aria-hidden="true">{cue}</span>}
    </>
  );
  const cls = `stat-tile${meaning ? ` edge-top m-${meaningVar(meaning)}` : ''}`;
  if (onPress) return <button type="button" className={`${cls} linked`} aria-pressed={pressed ?? false} onClick={onPress}>{body}</button>;
  return href ? <a className={`${cls} linked`} href={href}>{body}</a> : <div className={cls}>{body}</div>;
}
