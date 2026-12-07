import { Fragment, useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { ApiError, api } from '../api.ts';
import { dayLabel, type ParentScheduleReply, type ParentScheduleRow, type SubProjectScheduleReply } from '../dashboard.ts';
import { STATUS_LABEL } from '../projects.ts';
import { Box } from '../ui/Box.tsx';
import { DataTable, type Column } from '../ui/DataTable.tsx';
import { localText, parentGanttLayout, sharedItemText } from '../ui/parentGantt.ts';
import { DEFAULT_VIEW, SORT_FIELDS, SORT_LABEL, type SortDir, type SortField, type ViewState, parseGridQuery, viewQuery } from '../ui/parentGrid.ts';
import { StatusLabel, meaningVar } from '../ui/StatusLabel.tsx';
import { forecastLine } from './Gantt.tsx';
import { Reschedule } from './Reschedule.tsx';
import { Button } from '../ui/Button.tsx';
import { Empty } from '../ui/Empty.tsx';
import { Notice } from '../ui/Notice.tsx';

const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'The schedule could not be read. Try again.');
const at = (s: { x: number; width: number }) => ({ '--x': s.x, '--w': s.width }) as CSSProperties;
/** The direction a field reads in when none is chosen, as the grid's. */
const defaultDir = (sort: SortField): SortDir => parseGridQuery(`?sort=${sort}`).dir;

type Expanded = Record<string, SubProjectScheduleReply | 'loading' | { error: string }>;

/**
 * A parent's Gantt and List views (11a.4, spec §9): one summary row per sub-project, ten to a page with the grid's sort
 * choices. Each row has a bar from its earliest planned start to its latest due date, % done, its forecast finish and
 * "◆ Finishes last". Expanding a row shows the sub-project's shared items with their forecasts; its own items are counted.
 * The drawing is hidden from screen readers, which read the summary; the List view is the full equivalent.
 */
export function ParentGantt({ projectId, view, mayReschedule }: { projectId: string; view: 'gantt' | 'list'; mayReschedule: boolean }) {
  const [state, setState] = useState<ViewState>(DEFAULT_VIEW);
  const [reply, setReply] = useState<ParentScheduleReply | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Expanded>({});
  const [rescheduleCount, setRescheduleCount] = useState(0);
  const [titles, setTitles] = useState<Map<string, string>>(new Map());
  const read = useRef(0);

  const load = useCallback(() => {
    const mine = ++read.current;
    api.get<ParentScheduleReply>(`/projects/${projectId}/schedule?${viewQuery(state)}`).then(
      (r) => {
        if (mine !== read.current) return;
        setReply(r);
        setError(null);
      },
      (e) => mine === read.current && setError(errText(e)),
    );
    // What Reschedule would offer, and the shared items' titles to name its waiting lines.
    if (mayReschedule) {
      api.get<{ lines: unknown[] }>(`/projects/${projectId}/reschedule`).then((r) => mine === read.current && setRescheduleCount(r.lines.length), () => setRescheduleCount(0));
    }
    api.get<{ sharedItems: { id: string; title: string }[] }>(`/projects/${projectId}/shared-items`).then(
      (r) => mine === read.current && setTitles(new Map(r.sharedItems.map((i) => [i.id, i.title]))),
      () => undefined,
    );
  }, [projectId, state, mayReschedule]);
  useEffect(() => {
    load();
    return () => {
      read.current += 1;
    };
  }, [load]);

  const toggle = (id: string) => {
    if (expanded[id]) {
      setExpanded(({ [id]: _, ...rest }) => rest);
      return;
    }
    setExpanded((x) => ({ ...x, [id]: 'loading' }));
    api.get<SubProjectScheduleReply>(`/projects/${projectId}/schedule/sub-projects/${id}`).then(
      (r) => setExpanded((x) => (x[id] ? { ...x, [id]: r } : x)),
      (e) => setExpanded((x) => (x[id] ? { ...x, [id]: { error: errText(e) } } : x)),
    );
  };

  const changed = () => {
    setExpanded({});
    load();
  };

  return (
    <>
      <Reschedule projectId={projectId} parent mayReschedule={mayReschedule} count={rescheduleCount} titles={titles} onChanged={changed} />
      <div className="table-filters">
        <label>
          Sort sub-projects by
          <select value={state.sort} onChange={(e) => { const sort = e.target.value as SortField; setState({ page: 1, sort, dir: defaultDir(sort) }); }}>
            {SORT_FIELDS.map((f) => <option key={f} value={f}>{SORT_LABEL[f]}</option>)}
          </select>
        </label>
        <label>
          Direction
          <select value={state.dir} onChange={(e) => setState({ ...state, page: 1, dir: e.target.value as SortDir })}>
            <option value="desc">{state.sort === 'name' ? 'Z to A' : 'Highest or latest first'}</option>
            <option value="asc">{state.sort === 'name' ? 'A to Z' : 'Lowest or earliest first'}</option>
          </select>
        </label>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      {!reply && !error && <p className="loading">Loading the schedule</p>}
      {reply && (view === 'gantt' ? <Drawing reply={reply} expanded={expanded} onToggle={toggle} /> : <SummaryList reply={reply} expanded={expanded} onToggle={toggle} projectId={projectId} />)}
      {reply && reply.pages > 1 && (
        <nav className="actions" aria-label="Pages of sub-projects">
          {reply.page > 1 ? <Button type="button" onClick={() => setState({ ...state, page: reply.page - 1 })}>Previous page</Button> : <span className="meta">First page</span>}
          <span aria-current="page">Page {reply.page} of {reply.pages}</span>
          {reply.page < reply.pages ? <Button type="button" onClick={() => setState({ ...state, page: reply.page + 1 })}>Next page</Button> : <span className="meta">Last page</span>}
        </nav>
      )}
    </>
  );
}

function ExpandButton({ row, open, onToggle, compact = false }: { row: ParentScheduleRow; open: boolean; onToggle: (id: string) => void; compact?: boolean }) {
  // In the chart's narrow name column: a disclosure triangle on the name's line, so each is a 24 px target (WCAG 2.2),
  // with its words for screen readers and as a tooltip. In the List view: the words.
  if (compact) {
    return (
      <Button type="button" variant="quiet" size="small" className="gantt-expand" aria-expanded={open} title={`${open ? 'Hide' : 'Show'} shared items of ${row.name}`} onClick={() => onToggle(row.id)}>
        <span aria-hidden="true">{open ? '▾' : '▸'}</span>
        <span className="visually-hidden">{open ? 'Hide shared items' : 'Show shared items'} of {row.name}</span>
      </Button>
    );
  }
  return (
    <Button type="button" variant="quiet" size="small" aria-expanded={open} onClick={() => onToggle(row.id)}>
      {open ? 'Hide shared items' : 'Show shared items'}<span className="visually-hidden"> of {row.name}</span>
    </Button>
  );
}

/** The chart: a line per sub-project, and under an expanded one a line per shared item and its local items counted. */
function Drawing({ reply, expanded, onToggle }: { reply: ParentScheduleReply; expanded: Expanded; onToggle: (id: string) => void }) {
  const layout = parentGanttLayout(reply);
  const forecast = forecastLine(reply);
  const byId = new Map(reply.rows.map((r) => [r.id, r]));
  return (
    <Box title="Gantt chart" headingLevel={3}>
      {forecast && <p className="gantt-finish">{forecast}</p>}
      <p className="visually-hidden">{layout.summary}</p>
      {reply.rows.length === 0 ? (
        <Empty>No sub-projects to show.</Empty>
      ) : (
        <div className="gantt-scroll" role="group" tabIndex={0} aria-label="Gantt chart of the sub-projects: the drawing is also given as text, and in full in the List view">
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
                {layout.plannedEndX !== null && <span className="gantt-end-line" style={{ '--x': layout.plannedEndX } as CSSProperties} />}
              </div>
              {layout.rows.map((r) => {
                const row = byId.get(r.id) as ParentScheduleRow;
                const more = expanded[r.id];
                const end = Math.max(r.bar ? r.bar.x + r.bar.width : 0, r.forecast ? r.forecast.x + r.forecast.width : 0);
                return (
                  <Fragment key={r.id}>
                    <div className="gantt-line">
                      <span className="gantt-label gantt-label-row">
                        <ExpandButton row={row} open={!!more} onToggle={onToggle} compact />
                        <a className="gantt-name" href={`#/projects/${r.id}/timeline`}>{r.name}</a>
                        <span className="visually-hidden">{[STATUS_LABEL[r.status], ...r.labels].join('. ')}.</span>
                      </span>
                      <div className="gantt-track" aria-hidden="true">
                        {r.bar && <span className={`gantt-bar m-${meaningVar(r.status)}${r.finishesLast ? ' critical' : ''}`} style={at(r.bar)} />}
                        {r.forecast && <span className="gantt-forecast-bar" style={at(r.forecast)} />}
                        <span className="gantt-notes" style={{ '--x': r.bar ? end : layout.todayX } as CSSProperties}>{r.labels.join(' · ')}</span>
                      </div>
                    </div>
                    {more === 'loading' && <div className="gantt-line"><span className="gantt-label meta">Loading</span><div className="gantt-track" /></div>}
                    {more && typeof more === 'object' && 'error' in more && <div className="gantt-line"><span className="gantt-label field-error">{more.error}</span><div className="gantt-track" /></div>}
                    {more && typeof more === 'object' && 'sharedItems' in more && (
                      <>
                        {more.sharedItems.map((i) => {
                          const bar = layout.span(i.plannedStart ?? i.dueOn, i.dueOn);
                          const late = i.forecastFinish && i.forecastFinish > i.dueOn ? layout.span(i.plannedStart ?? i.dueOn, i.forecastFinish) : null;
                          return (
                            <div key={i.sharedItemId} className="gantt-line">
                              <span className="gantt-label" style={{ '--depth': 1 } as CSSProperties}>
                                <span className="gantt-name"><span aria-hidden="true">↳ </span>{i.title}</span>
                                <span className="visually-hidden">{sharedItemText(i)}.</span>
                              </span>
                              <div className="gantt-track" aria-hidden="true">
                                <span className="gantt-bar m-planned" style={at(bar)} />
                                {late && <span className="gantt-forecast-bar" style={at(late)} />}
                                <span className="gantt-notes" style={{ '--x': (late ?? bar).x + (late ?? bar).width } as CSSProperties}>
                                  {i.forecastFinish ? `Forecast ${dayLabel(i.forecastFinish)}${i.lateDays > 0 ? `: ${i.lateDays} working ${i.lateDays === 1 ? 'day' : 'days'} late` : ''}` : 'No forecast'}
                                  {i.ownDates ? ' · Own dates' : ''}
                                </span>
                              </div>
                            </div>
                          );
                        })}
                        <div className="gantt-line">
                          <span className="gantt-label meta" style={{ '--depth': 1 } as CSSProperties}>{more.sharedItems.length === 0 ? 'No shared items here. ' : ''}{localText(more.localCount, more.localLate)}</span>
                          <div className="gantt-track" />
                        </div>
                      </>
                    )}
                  </Fragment>
                );
              })}
            </div>
          </div>
        </div>
      )}
      <p className="meta">Bars run from each sub-project&apos;s earliest planned start to its latest due date; the dotted bar is the forecast, when it finishes later. The thick bar finishes last.</p>
    </Box>
  );
}

/** The List view on a parent: the same rows as a table, each one expandable. */
function SummaryList({ reply, expanded, onToggle, projectId }: { reply: ParentScheduleReply; expanded: Expanded; onToggle: (id: string) => void; projectId: string }) {
  const forecast = forecastLine(reply);
  const layout = parentGanttLayout(reply);
  const labels = new Map(layout.rows.map((r) => [r.id, r.labels]));
  const columns: Column<ParentScheduleRow>[] = [
    { key: 'name', header: 'Sub-project', cell: (r) => <a href={`#/projects/${r.id}/timeline`}>{r.name}</a> },
    { key: 'state', header: 'State', cell: (r) => <StatusLabel meaning={r.status} word={STATUS_LABEL[r.status]} /> },
    { key: 'start', header: 'Earliest start', cell: (r) => (r.earliestStart ? dayLabel(r.earliestStart) : <span className="meta">None</span>) },
    { key: 'due', header: 'Latest due', cell: (r) => (r.latestDue ? dayLabel(r.latestDue) : <span className="meta">None</span>) },
    { key: 'done', header: 'Done', cell: (r) => `${r.percentDone}%` },
    { key: 'forecast', header: 'Forecast', wide: true, cell: (r) => (labels.get(r.id) ?? []).slice(1).join('. ') },
    {
      key: 'items',
      header: 'Shared items',
      wide: true,
      cell: (r) => {
        const more = expanded[r.id];
        return (
          <>
            <ExpandButton row={r} open={!!more} onToggle={onToggle} />
            {more === 'loading' && <p className="loading">Loading</p>}
            {more && typeof more === 'object' && 'error' in more && <Notice tone="error">{more.error}</Notice>}
            {more && typeof more === 'object' && 'sharedItems' in more && (
              <>
                <ul className="plain">{more.sharedItems.map((i) => <li key={i.sharedItemId}>{sharedItemText(i)}</li>)}</ul>
                <p className="meta">{localText(more.localCount, more.localLate)}</p>
              </>
            )}
          </>
        );
      },
    },
  ];
  return (
    <Box title="Schedule" headingLevel={3}>
      {forecast && <p className="gantt-finish">{forecast}</p>}
      <DataTable caption={`Sub-projects with their forecasts, page ${reply.page} of ${reply.pages}`} columns={columns} rows={reply.rows} rowKey={(r) => r.id} empty="No sub-projects to show." />
      <p className="meta"><a href={`#/projects/${projectId}/grid`}>Open the grid</a> for every shared item&apos;s copy in each sub-project.</p>
    </Box>
  );
}
