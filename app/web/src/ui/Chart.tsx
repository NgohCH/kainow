import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { barGeometry, chartTable, chartTableLinks, chartText, isEmpty, legendItems, markName } from './chart.ts';
import type { ChartValue, Tone } from './homeValues.ts';
import { toneMeaning } from './homeValues.ts';
import { MEANINGS } from './meanings.ts';
import { meaningVar } from './StatusLabel.tsx';
import { Button } from './Button.tsx';

/** The colour class of each series: its meaning's colour, or one of two plain fills for series with no tone. */
function fills(series: { tone: Tone }[]): string[] {
  let plain = 0;
  return series.map((s) => {
    const m = toneMeaning(s.tone);
    if (m) return `m-${meaningVar(m)}`;
    plain += 1;
    return plain % 2 === 1 ? 'chart-plain' : 'chart-plain-2';
  });
}

/** The chart's width in pixels, followed as its box resizes, so the text keeps its size at any width. */
function useWidth(): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(320);
  // Measured before the first paint, so the marks are never drawn at a guessed width first.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setWidth(Math.floor(el.clientWidth));
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

function Plot({ value }: { value: ChartValue }) {
  const [ref, width] = useWidth();
  const g = useMemo(() => barGeometry(value, width), [value, width]);
  const cls = fills(value.series);
  return (
    <div ref={ref} className="chart-plot">
      <svg role="img" aria-label={`${value.title}, ${value.period}. ${chartText(value)}`} width={g.width} height={g.height} viewBox={`0 0 ${g.width} ${g.height}`} className="chart-svg">
        {g.baseline !== undefined && <line className="chart-axis" x1={0} x2={g.width} y1={g.baseline} y2={g.baseline} />}
        {g.marks.filter((m) => m.w > 0 && m.h > 0).map((m) => (
          <rect key={`${m.row}-${m.cell}`} className={`chart-mark ${cls[m.cell] ?? 'chart-plain'}`} x={m.x} y={m.y} width={m.w} height={m.h} rx={2} />
        ))}
        {g.texts.map((t, i) => (
          <text key={i} className={`chart-${t.kind}`} x={t.x} y={t.y} textAnchor={t.anchor}>{t.text}</text>
        ))}
      </svg>
      {/* Each mark's link lies over it, outside the picture, so it keeps its own name for screen readers. */}
      {g.marks.map((m) => {
        const link = value.rows[m.row]?.cells[m.cell]?.link;
        if (!link || !m.hit || m.hit.w <= 0 || m.hit.h <= 0) return null;
        return <a key={`${m.row}-${m.cell}`} className="chart-hit" href={link} aria-label={markName(value, m.row, m.cell)} style={{ left: m.hit.x, top: m.hit.y, width: m.hit.w, height: m.hit.h }} />;
      })}
    </div>
  );
}

/**
 * The series' words beside their colours. A single stacked bar gives its counts here, and its links: each word is a
 * link with its own name, a target at least 24 px high. A legend without links only repeats the picture's words, so it
 * is hidden from screen readers.
 */
function Legend({ value }: { value: ChartValue }) {
  if (value.series.length < 2) return null;
  const cls = fills(value.series);
  const items = legendItems(value);
  const linked = items.some((i) => i.link);
  return (
    <ul className={`bar-legend chart-legend${linked ? ' linked' : ''}`} aria-hidden={linked ? undefined : true}>
      {items.map((s, i) => {
        const m = toneMeaning(s.tone);
        const body = (
          <>
            {/* A meaning's coloured symbol, or a plain colour swatch for a series with no tone. */}
            {m ? <span className="legend-symbol" aria-hidden="true">{MEANINGS[m].symbol}</span> : <span className="chart-swatch" aria-hidden="true" />}
            <span>{s.text}</span>
          </>
        );
        return (
          <li key={s.key} className={cls[i]}>
            {s.link ? <a className="chart-legend-link" href={s.link} aria-label={s.name}>{body}</a> : body}
          </li>
        );
      })}
    </ul>
  );
}

function Table({ value }: { value: ChartValue }) {
  const t = chartTable(value);
  const links = chartTableLinks(value);
  return (
    <div className="chart-table-wrap">
      <table className="chart-table">
        <caption className="visually-hidden">{value.title}, {value.period}</caption>
        <thead>
          <tr>{t.head.map((h, i) => <th key={i} scope="col">{h}</th>)}</tr>
        </thead>
        <tbody>
          {t.rows.map((r, ri) => (
            <tr key={ri}>
              <th scope="row">{r[0]}</th>
              {r.slice(1).map((cell, ci) => {
                const link = links[ri]?.[ci];
                return <td key={ci}>{link ? <a href={link}>{cell}</a> : cell}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * One Home chart (11a.5 spec section 4): its title naming the measure and period, the marks with their values written
 * beside them, and a "Show as a table" toggle that swaps the picture for a table of the same numbers.
 */
export function Chart({ value, headingLevel = 3 }: { value: ChartValue; headingLevel?: 3 | 4 }) {
  const [table, setTable] = useState(false);
  const id = useId();
  const H = `h${headingLevel}` as 'h3' | 'h4';
  const empty = isEmpty(value);
  return (
    <figure className="chart" aria-labelledby={`${id}-title`}>
      <figcaption className="chart-head">
        <span className="chart-titles">
          <H id={`${id}-title`} className="chart-title">{value.title}</H>
          <span className="chart-period">{value.period}</span>
        </span>
        {!empty && (
          <Button variant="quiet" className="chart-toggle" aria-pressed={table} onClick={() => setTable((t) => !t)}>
            Show as a table
          </Button>
        )}
      </figcaption>
      {empty ? (
        <p className="chart-empty">{value.empty}</p>
      ) : table ? (
        <Table value={value} />
      ) : (
        <>
          <Plot value={value} />
          <Legend value={value} />
        </>
      )}
      {!empty && value.more > 0 && <p className="chart-more">and {value.more} more</p>}
    </figure>
  );
}
