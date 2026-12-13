import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { nearestIndex, trendGeometry, trendSummary, type TrendPoint } from './trendLine.ts';

const HEIGHT = 150;

/** The plot's width in pixels, followed as its box resizes. */
function useWidth(): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(300);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setWidth(Math.max(120, Math.floor(el.clientWidth)));
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

/**
 * D183: one Analytics trend as a line over the weeks, with a scale, the total and the latest week above it. Pointing at
 * the plot names the week and its figure; the same numbers are in the table view.
 */
export function TrendLine({ points, caption }: { points: TrendPoint[]; caption: string }) {
  const [ref, width] = useWidth();
  const g = useMemo(() => trendGeometry(points, width, HEIGHT), [points, width]);
  const sum = trendSummary(points);
  const [at, setAt] = useState<number | null>(null);
  const hovered = at === null ? null : g.points[at];
  const readout = hovered ? `Week of ${hovered.label}: ${hovered.value ?? 'no figure'}` : null;

  if (points.length === 0) return <p className="trend-empty">No weeks in this period.</p>;
  return (
    <div className="trend-line">
      <p className="trend-summary">
        {readout ? (
          <span className="trend-sub">{readout}</span>
        ) : (
          <>
            <strong className="trend-total">{sum.total}</strong> <span className="trend-sub">{sum.text.replace(/^\d+ /, '')}</span>
          </>
        )}
      </p>
      <div
        ref={ref}
        className="trend-plot"
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          setAt(nearestIndex(g, e.clientX - box.left));
        }}
        onPointerLeave={() => setAt(null)}
      >
        <svg role="img" aria-label={`${caption}. ${sum.text}.`} width={g.width} height={g.height} viewBox={`0 0 ${g.width} ${g.height}`} className="trend-svg">
          {g.ticks.map((t) => (
            <g key={t.text}>
              <line className={t.text === '0' ? 'trend-base' : 'trend-grid-line'} x1={g.left} x2={g.width} y1={t.y} y2={t.y} />
              <text className="trend-tick" x={g.left - 6} y={t.y} textAnchor="end" dominantBaseline="middle">{t.text}</text>
            </g>
          ))}
          {g.area && <path className="trend-area" d={g.area} />}
          {g.line && <path className="trend-path" d={g.line} />}
          {/* A week standing alone between weeks with no figure still shows, as a dot. */}
          {g.points.map((p, i) =>
            p.y !== null && (g.points[i - 1]?.y ?? null) === null && (g.points[i + 1]?.y ?? null) === null ? <circle key={i} className="trend-dot" cx={p.x} cy={p.y} r={4} /> : null,
          )}
          {hovered && (
            <>
              <line className="trend-cross" x1={hovered.x} x2={hovered.x} y1={g.top} y2={g.bottom} />
              {hovered.y !== null && <circle className="trend-dot trend-dot-on" cx={hovered.x} cy={hovered.y} r={5} />}
            </>
          )}
          {g.labels.map((l) => (
            <text key={`${l.anchor}-${l.text}`} className="trend-tick" x={l.x} y={g.height - 4} textAnchor={l.anchor}>{l.text}</text>
          ))}
        </svg>
      </div>
    </div>
  );
}
