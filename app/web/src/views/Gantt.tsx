import { Fragment, useMemo, useState, type CSSProperties } from 'react';
import { dayLabel, type ScheduleReply } from '../dashboard.ts';
import { Box } from '../ui/Box.tsx';
import { LINE_REM, ZOOMS, ZOOM_LABELS, ganttLayout, type GanttRow, type Zoom } from '../ui/ganttLayout.ts';
import { meaningVar } from '../ui/StatusLabel.tsx';
import { Button } from '../ui/Button.tsx';
import { Empty } from '../ui/Empty.tsx';

const span = (s: { x: number; width: number }) => ({ '--x': s.x, '--w': s.width }) as CSSProperties;

/** "Forecast finish 14 Mar 2027 (planned end 28 Feb 2027)"; null when there is no forecast finish. */
export function forecastLine(reply: Pick<ScheduleReply, 'forecastFinish' | 'plannedEnd'>): string | null {
  if (!reply.forecastFinish) return null;
  return `Forecast finish ${dayLabel(reply.forecastFinish)}${reply.plannedEnd ? ` (planned end ${dayLabel(reply.plannedEnd)})` : ''}`;
}

function Bars({ row, onOpen }: { row: GanttRow; onOpen: () => void }) {
  const end = Math.max(row.approved.x + row.approved.width + (row.milestone ? 0.5 : 0), row.forecast ? row.forecast.x + row.forecast.width : 0);
  return (
    <div className="gantt-track" aria-hidden="true">
      {row.milestone ? (
        <span
          className={`gantt-diamond m-${meaningVar(row.status.meaning)}${row.critical ? ' critical' : ''}`}
          style={{ '--x': row.approved.x + row.approved.width / 2 } as CSSProperties}
          title={`${row.labelPrefix}: ${row.title}, ${row.status.word}`}
          aria-hidden="true"
          onClick={onOpen}
        />
      ) : (
        <span
          className={`gantt-bar m-${meaningVar(row.status.meaning)}${row.critical ? ' critical' : ''}`}
          style={span(row.approved)}
          title={`${row.title}: ${row.status.word}`}
          onClick={onOpen}
        />
      )}
      {row.forecast && <span className="gantt-forecast-bar" style={span(row.forecast)} title={row.forecastText ?? undefined} onClick={onOpen} />}
      <span className="gantt-notes" style={{ '--x': end } as CSSProperties}>
        {row.status.symbol} {row.status.word}
        {row.labels.map((l) => <Fragment key={l}> · {l}</Fragment>)}
      </span>
    </div>
  );
}

/**
 * The Gantt chart (11a.4, spec §5): one row per task, grouped by stage, with the approved bar, the dotted forecast bar
 * when it differs, arrows to the tasks that start after it, and the Today line. The drawing is hidden from screen readers,
 * which read the summary; each task's name is a button that opens it in the side panel. Below its natural width the chart
 * scrolls sideways inside its own box, never the page. There is no dragging: dates change only through actions.
 */
export function Gantt({ reply, openId, onOpen, hoursPerDay }: { reply: ScheduleReply; openId: string | null; onOpen: (id: string) => void; hoursPerDay?: number }) {
  // The zoom is remembered for this visit only (plan call 7).
  const [zoom, setZoom] = useState<Zoom>('month');
  const layout = useMemo(() => ganttLayout(reply, zoom, hoursPerDay), [reply, zoom, hoursPerDay]);
  const forecast = forecastLine(reply);
  const height = layout.lines * LINE_REM;
  return (
    <Box title="Gantt chart" headingLevel={3}>
      {forecast && <p className="gantt-finish">{forecast}</p>}
      <div className="table-filters">
        <label>
          Zoom
          <select value={zoom} onChange={(e) => setZoom(ZOOMS.find((z) => z === e.target.value) ?? 'month')}>
            {ZOOMS.map((z) => <option key={z} value={z}>{ZOOM_LABELS[z]}</option>)}
          </select>
        </label>
      </div>
      <p className="visually-hidden">{layout.summary}</p>
      {reply.rows.length === 0 ? (
        <Empty>No tasks to show yet.</Empty>
      ) : (
        <div className="gantt-scroll" role="group" tabIndex={0} aria-label="Gantt chart: the drawing is also given as text, and in full in the List view">
          <div className="gantt-plot" style={{ '--plot-w': `${layout.widthRem}rem` } as CSSProperties}>
            <div className="gantt-line gantt-axis" aria-hidden="true">
              <span className="gantt-label" />
              <div className="gantt-track">
                {layout.months.map((m) => <span key={m.x} className="gantt-month" style={{ '--x': m.x } as CSSProperties}>{m.label}</span>)}
                <span className="gantt-today" style={{ '--x': layout.todayX } as CSSProperties}>Today</span>
              </div>
            </div>
            <div className="gantt-body">
              <div className="gantt-overlay" aria-hidden="true">
                {layout.months.map((m) => <span key={m.x} className="gantt-grid" style={{ '--x': m.x } as CSSProperties} />)}
                <span className="gantt-today-line" style={{ '--x': layout.todayX } as CSSProperties} />
                <svg className="gantt-arrows" width={`${layout.widthRem}rem`} height={`${height}rem`} viewBox={`0 0 ${layout.widthRem} ${height}`} focusable="false">
                  <defs>
                    <marker id="gantt-head" className="gantt-head" viewBox="0 0 10 10" refX="10" refY="5" markerUnits="userSpaceOnUse" markerWidth="0.45" markerHeight="0.45" orient="auto">
                      <path d="M0 0 L10 5 L0 10 z" />
                    </marker>
                    <marker id="gantt-head-heavy" className="gantt-head heavy" viewBox="0 0 10 10" refX="10" refY="5" markerUnits="userSpaceOnUse" markerWidth="0.6" markerHeight="0.6" orient="auto">
                      <path d="M0 0 L10 5 L0 10 z" />
                    </marker>
                  </defs>
                  {layout.arrows.map((a) => {
                    const turn = a.x1 + 0.35;
                    return (
                      <path
                        key={`${a.from}-${a.to}`}
                        className={a.heavy ? 'heavy' : undefined}
                        d={`M${a.x1} ${a.y1} H${turn} V${a.y2} H${a.x2}`}
                        markerEnd={`url(#${a.heavy ? 'gantt-head-heavy' : 'gantt-head'})`}
                      />
                    );
                  })}
                </svg>
              </div>
              {layout.groups.map((g) => (
                <Fragment key={g.stage}>
                  <div className="gantt-line gantt-group">
                    <span className="gantt-label gantt-stage">{g.stage}</span>
                    <div className="gantt-track" />
                  </div>
                  {g.rows.map((r) => (
                    <div key={r.id} className="gantt-line">
                      <span className="gantt-label" style={{ '--depth': r.depth } as CSSProperties}>
                        <Button type="button" variant="quiet" size="small" className="gantt-name" data-schedule-task={r.id} aria-expanded={openId === r.id} onClick={() => onOpen(r.id)}>
                          {r.depth > 0 && <span aria-hidden="true">↳ </span>}
                          {r.title}
                        </Button>
                        <span className="gantt-who">{r.assignee ?? 'Not assigned'}</span>
                        <span className="visually-hidden">{[r.status.word, ...r.labels].join('. ')}.</span>
                      </span>
                      <Bars row={r} onOpen={() => onOpen(r.id)} />
                    </div>
                  ))}
                </Fragment>
              ))}
            </div>
          </div>
        </div>
      )}
    </Box>
  );
}
