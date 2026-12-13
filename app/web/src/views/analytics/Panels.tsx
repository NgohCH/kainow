import { type ReactNode, useEffect, useState } from 'react';
import { ApiError, api } from '../../api.ts';
import { blockedText } from '../../ai.ts';
import {
  COLUMN_LABELS,
  COVERAGE_NOTE,
  type ChartMode,
  type ChartPoint,
  DRILL_LABELS,
  type DrillLevel,
  type DrillMeasure,
  type DrillResult,
  PROBLEM_KEYS,
  type ProblemCounts,
  type ProblemKey,
  type ProblemsPanel,
  type ProgressPanel,
  type ProgressRow,
  type Roll,
  type SortDir,
  type SystemPanel,
  TREND_KEYS,
  TREND_LABELS,
  type TrendsPanel,
  chartBars,
  chartTableEquivalent,
  drillValueText,
  onTimeSeries,
  byProjectName,
  columnSortValue,
  trendSeries,
} from '../../analytics.ts';
import { awaitingLabel, cancelledLabel, completionLabel, dayLabel, lateLabel, onTimeLabel, plannedEndLabel, stageLabel } from '../../dashboard.ts';
import { plural } from '../../format.ts';
import { STATUS_LABEL } from '../../projects.ts';
import { Bars } from '../Bars.tsx';
import { DataTable, type Column } from '../../ui/DataTable.tsx';
import { StatusLabel } from '../../ui/StatusLabel.tsx';
import { projectMeaning } from '../../ui/meanings.ts';
import { Button } from '../../ui/Button.tsx';
import { Empty } from '../../ui/Empty.tsx';
import { Notice } from '../../ui/Notice.tsx';
import { Box } from '../../ui/Box.tsx';
import { TrendLine } from '../../ui/TrendLine.tsx';

const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'That did not work. Try again.');

/** Where a drill-down starts or goes next: a level, its id and name, and the measure. */
export interface DrillTarget {
  level: DrillLevel;
  id: string | null;
  name: string;
  measure: DrillMeasure;
}

/** A count that opens its drill-down. The accessible name starts with the figure shown. */
export function DrillButton({ text, target, onDrill }: { text: string; target: DrillTarget; onDrill: (t: DrillTarget) => void }) {
  return (
    <Button type="button" variant="quiet" size="small" aria-label={`${text}: ${DRILL_LABELS[target.measure]}, ${target.name}. Show the breakdown`} onClick={() => onDrill(target)}>
      {text}
    </Button>
  );
}

/** "Download CSV" for a panel's table, with the filters in force; absent (with a note) when export is turned off. */
export function CsvLink({ panel, query, allowed }: { panel: string; query: string; allowed: boolean | null }) {
  if (allowed === false) return <p className="meta">Analytics export is turned off.</p>;
  return (
    <p>
      <a href={api.url(`/admin/analytics/export?panel=${panel}&${query}`)}>Download CSV</a>
    </p>
  );
}

function ModeSwitch({ mode, label, onMode }: { mode: ChartMode; label: string; onMode: (m: ChartMode) => void }) {
  const next: ChartMode = mode === 'chart' ? 'table' : 'chart';
  const text = next === 'table' ? 'Show as table' : 'Show as chart';
  return (
    <Button type="button" variant="quiet" aria-label={`${text}: ${label}`} onClick={() => onMode(next)}>
      {text}
    </Button>
  );
}

/** A chart (CSS bars with a hidden table) or its visible table, carrying the same rows. */
function Chart({ series, caption, mode, scale }: { series: ChartPoint[]; caption: string; mode: ChartMode; scale: 'percent' | 'count' }) {
  if (mode === 'chart') return <Bars items={chartBars(series, scale).items} caption={caption} />;
  const rows = chartTableEquivalent(series).map((r, i) => ({ ...r, at: i }));
  const columns: Column<(typeof rows)[number]>[] = [
    { key: 'item', header: 'Item', cell: (r) => r.label },
    { key: 'figure', header: 'Figure', cell: (r) => r.text },
  ];
  return <DataTable caption={caption} captionHidden columns={columns} rows={rows} rowKey={(r) => `${r.at}-${r.label}`} empty="Nothing to show." />;
}

function About({ children }: { children: ReactNode }) {
  return (
    <details className="about-figures">
      <summary>About these figures</summary>
      {children}
      <p>
        <a href="#/admin/analytics/definitions">Definitions of every measure</a>
      </p>
    </details>
  );
}

/** A sortable column for the project tables: the heading is the column's label, the value is the one the figures sort by. */
function sortColumn<T extends { id: string; name: string }>(key: string, cell: (r: T) => ReactNode): Column<T> {
  return { key, header: COLUMN_LABELS[key], sortValue: (r) => columnSortValue(r, key), cell };
}

function rollCompletion(r: Roll): string {
  return r.completionPercent === null
    ? 'Progress not yet measurable'
    : completionLabel({ state: 'measurable', done: r.tasksDone, total: r.tasksTotal, cancelled: 0, percent: r.completionPercent });
}
function rollOnTime(r: Roll): string {
  if (r.onTimePercent === null) return 'Nothing due yet';
  return `${onTimeLabel({ state: 'measured', due: r.onTimeDue, done: r.onTimeDone, late: r.onTimeLate, percent: r.onTimePercent, awaitingReview: 0 })}, ${r.onTimeLate} late`;
}

/** Panel 1: Project progress (spec 7.2 item 1). */
export function ProgressView({
  data, columns, mode, onMode, onDrill, csv,
}: {
  data: ProgressPanel;
  columns: string[];
  mode: ChartMode;
  onMode: (m: ChartMode) => void;
  onDrill: (t: DrillTarget) => void;
  csv: ReactNode;
}) {
  const cell = (r: ProgressRow, c: string) => {
    const target = (measure: DrillMeasure): DrillTarget => ({ level: 'project', id: r.id, name: r.name, measure });
    switch (c) {
      case 'owningDepartment':
        return r.owningDepartment;
      case 'status':
        return r.status in STATUS_LABEL ? <StatusLabel meaning={projectMeaning(r.status)} word={STATUS_LABEL[r.status]} /> : r.status;
      case 'stage':
        return stageLabel(r.stage);
      case 'completion': {
        const cancelled = cancelledLabel(r.completion);
        return <><DrillButton text={completionLabel(r.completion)} target={target('completion')} onDrill={onDrill} />{cancelled && <span className="meta"> · {cancelled}</span>}</>;
      }
      case 'onTime': {
        const extra = [lateLabel(r.onTime), awaitingLabel(r.onTime)].filter(Boolean).join(' · ');
        return <><DrillButton text={onTimeLabel(r.onTime)} target={target('onTime')} onDrill={onDrill} />{extra && <span className="meta"> · {extra}</span>}</>;
      }
      case 'plannedEnd':
        return plannedEndLabel(r.plannedEnd);
      case 'overdue':
        return <DrillButton text={String(r.overdue)} target={target('overdue')} onDrill={onDrill} />;
      case 'blocked':
        return <DrillButton text={String(r.blocked)} target={target('blocked')} onDrill={onDrill} />;
      default:
        return null;
    }
  };
  const shownColumns = columns.filter((c) => c !== 'name');
  const departmentColumns: Column<(typeof data.departments)[number]>[] = [
    { key: 'department', header: 'Department', cell: (d) => d.name },
    { key: 'projects', header: 'Projects', cell: (d) => d.projects },
    { key: 'completion', header: 'Task completion', cell: (d) => <DrillButton text={rollCompletion(d)} target={{ level: 'department', id: d.id, name: d.name, measure: 'completion' }} onDrill={onDrill} /> },
    { key: 'onTime', header: 'On-time completion', cell: (d) => <DrillButton text={rollOnTime(d)} target={{ level: 'department', id: d.id, name: d.name, measure: 'onTime' }} onDrill={onDrill} /> },
    { key: 'overdue', header: 'Overdue', cell: (d) => <DrillButton text={String(d.overdue)} target={{ level: 'department', id: d.id, name: d.name, measure: 'overdue' }} onDrill={onDrill} /> },
    { key: 'blocked', header: 'Blocked', cell: (d) => <DrillButton text={String(d.blocked)} target={{ level: 'department', id: d.id, name: d.name, measure: 'blocked' }} onDrill={onDrill} /> },
    { key: 'also', header: 'Also contributes to', cell: (d) => (d.alsoContributesTo.length === 0 ? 'None' : d.alsoContributesTo.map((p) => `${p.name} (${p.owningDepartment})`).join(', ')) },
  ];
  const projectColumns: Column<ProgressRow>[] = [
    sortColumn('name', (r) => r.name),
    ...shownColumns.map((c) => sortColumn<ProgressRow>(c, (r) => cell(r, c))),
  ];

  return (
    <>
      <h3>Departments</h3>
      {data.departments.length === 0 ? (
        <Empty>No projects match these filters.</Empty>
      ) : (
        <DataTable caption="Project progress by owning department" captionHidden columns={departmentColumns} rows={data.departments} rowKey={(d) => d.id} empty="No projects match these filters." />
      )}

      <div className="row">
        <h3>On-time completion by project</h3>
        <ModeSwitch mode={mode} label="On-time completion by project" onMode={onMode} />
      </div>
      {data.projects.length > 0 && <Chart series={onTimeSeries(data.projects)} caption="On-time completion by project" mode={mode} scale="percent" />}

      <h3>Projects</h3>
      {data.projects.length === 0 ? (
        <Empty>No projects match these filters.</Empty>
      ) : (
        <DataTable caption="Project progress, one row per project" captionHidden columns={projectColumns} rows={byProjectName(data.projects)} rowKey={(r) => r.id} empty="No projects match these filters." initialSort={{ key: 'name', dir: 'asc' }} />
      )}
      {csv}
      <About>
        <p>{COVERAGE_NOTE}</p>
        <p>These figures are as they stand now; the period does not change them. Each project counts once, under its owning department. Projects a department contributes to are listed beside it and not added to its totals.</p>
      </About>
    </>
  );
}

/** Panel 2: Project problems (spec 7.2 item 2). */
export function ProblemsView({ data, columns, onDrill, csv }: { data: ProblemsPanel; columns: string[]; onDrill: (t: DrillTarget) => void; csv: ReactNode }) {
  const keys = columns.filter((c): c is ProblemKey => (PROBLEM_KEYS as readonly string[]).includes(c));
  type Total = { id: string; name: string; projects: number; counts: ProblemCounts; level: DrillLevel; target: string | null };
  const totals: Total[] = [
    { id: 'org', name: 'All projects shown', projects: data.projects.length, counts: data.organisation, level: 'org', target: null },
    ...data.departments.map((d): Total => ({ id: d.id, name: d.name, projects: d.projects, counts: d, level: 'department', target: d.id })),
  ];
  const totalColumns: Column<Total>[] = [
    { key: 'totals', header: 'Totals for', cell: (t) => t.name },
    { key: 'projects', header: 'Projects', cell: (t) => t.projects },
    ...keys.map((k): Column<Total> => ({ key: k, header: COLUMN_LABELS[k], cell: (t) => <DrillButton text={String(t.counts[k])} target={{ level: t.level, id: t.target, name: t.name, measure: k }} onDrill={onDrill} /> })),
  ];
  const projectColumns: Column<(typeof data.projects)[number]>[] = [
    sortColumn('name', (p) => p.name),
    ...columns.filter((c) => c !== 'name').map((c) => sortColumn<(typeof data.projects)[number]>(c, (p) => (
      c === 'owningDepartment' ? p.owningDepartment : <DrillButton text={String(p[c as ProblemKey])} target={{ level: 'project', id: p.id, name: p.name, measure: c as ProblemKey }} onDrill={onDrill} />
    ))),
  ];

  return (
    <>
      <h3>Organisation and departments</h3>
      <DataTable caption="Project problems: organisation totals and each owning department" captionHidden columns={totalColumns} rows={totals} rowKey={(t) => t.id} empty="No projects match these filters." />

      <h3>Projects</h3>
      {data.projects.length === 0 ? (
        <Empty>No projects match these filters.</Empty>
      ) : (
        <DataTable caption="Project problems, one row per project" captionHidden columns={projectColumns} rows={byProjectName(data.projects)} rowKey={(p) => p.id} empty="No projects match these filters." initialSort={{ key: 'name', dir: 'asc' }} />
      )}
      {csv}
      <About>
        <p>{COVERAGE_NOTE}</p>
        <p>Every figure is as it stands now, except invitations expired, which counts invitations that expired unanswered in the period. Vacant required roles and No independent escalation recipient count projects.</p>
      </About>
    </>
  );
}

/** Panel 3: System problems (spec 7.2 item 3). Organisation-wide; only the period applies. */
export function SystemView({ data, csv }: { data: SystemPanel; csv: ReactNode }) {
  const blocked = Object.entries(data.ai.blockedByReason);
  const failed = Object.entries(data.jobs.failedByQueue);
  const act = (href: string | null, text: string) => (href ? <p><a href={href}>{text}</a></p> : null);
  return (
    <>
      <div className="grid-2">
        <section aria-labelledby="sys-emails">
          <h3 id="sys-emails">Emails</h3>
          <ul className="plain">
            <li>Failed in the period: {data.emails.failed}</li>
            <li>Uncertain in the period: {data.emails.uncertain}</li>
            <li>Waiting to retry now: {data.emails.retryWaiting}</li>
          </ul>
          {act(data.links.emails, 'Open email delivery')}
        </section>
        <section aria-labelledby="sys-ai">
          <h3 id="sys-ai">AI</h3>
          <ul className="plain">
            {blocked.length === 0 ? <li>No Active project's analysis would be Blocked now.</li> : blocked.map(([code, n]) => <li key={code}>{blockedText(code)}: {plural(n, 'Active project')}</li>)}
            <li>Connections in Key rejected: {data.ai.keyRejected}</li>
          </ul>
          {act(data.links.ai, 'Open AI settings')}
        </section>
        <section aria-labelledby="sys-jobs">
          <h3 id="sys-jobs">Jobs</h3>
          <ul className="plain">
            {failed.length === 0 ? <li>No jobs failed in the period.</li> : failed.map(([queue, n]) => <li key={queue}>Failed in the period, {queue}: {n}</li>)}
            <li>Waiting longer than 15 minutes: {data.jobs.waitingOver15m}</li>
          </ul>
          {act(data.links.jobs, 'Open jobs')}
        </section>
        <section aria-labelledby="sys-security">
          <h3 id="sys-security">Security</h3>
          <ul className="plain">
            <li>Credential cases awaiting review: {data.security.casesAwaitingReview}</li>
            {!data.security.protectedKeyInstalled && <li>Protected key not installed</li>}
          </ul>
          {act(data.links.security, 'Open security review')}
        </section>
        <section aria-labelledby="sys-storage">
          <h3 id="sys-storage">Storage</h3>
          <ul className="plain">
            <li>Files that failed to store: {data.storageFailures}</li>
            <li>Files waiting to be stored: {data.storageWaiting}</li>
            <li>Held files still in storage after removal failed: {data.withholdFailures}</li>
            <li>Sharing to repair: {data.sharingToRepair}</li>
          </ul>
        </section>
      </div>
      {csv}
      <About>
        <p>Organisation-wide: the department, status, ownership and Include archived filters do not apply. The period applies to failed and uncertain emails and to failed jobs; every other line is as it stands now. Jobs count as waiting when they have waited longer than 15 minutes.</p>
      </About>
    </>
  );
}

/** Panel 4: Trends (spec 7.2 item 4), one chart or table per measure. */
export function TrendsView({ data, modes, onMode, csv }: { data: TrendsPanel; modes: Record<string, ChartMode>; onMode: (key: string, m: ChartMode) => void; csv: ReactNode }) {
  return (
    <>
      <p className="meta">Weeks start Monday 00:00 UTC+8. The status and Include archived filters do not apply to trends.</p>
      {/* D182: the eight trends side by side, three across on a wide screen, two on a tablet, one on a phone. */}
      <div className="trend-grid">
      {TREND_KEYS.map((k) => {
        const key = `trends.${k}`;
        const mode = modes[key] ?? 'chart';
        return (
          <Box key={k} className="trend-box" title={TREND_LABELS[k]} headingLevel={3} action={<ModeSwitch mode={mode} label={TREND_LABELS[k]} onMode={(m) => onMode(key, m)} />}>
            {/* D183: a trend is drawn as a line over the weeks, with its scale and total; the table keeps the same numbers. */}
            {mode === 'chart' ? (
              <TrendLine points={trendSeries(data.weeks, data.series[k])} caption={`${TREND_LABELS[k]}, by week starting Monday`} />
            ) : (
              <Chart series={trendSeries(data.weeks, data.series[k])} caption={`${TREND_LABELS[k]}, by week starting Monday`} mode={mode} scale="count" />
            )}
          </Box>
        );
      })}
      </div>
      {csv}
      <About>
        <p>{data.note}</p>
        <p>{COVERAGE_NOTE}</p>
      </About>
    </>
  );
}

type DrillRecord = NonNullable<DrillResult['records']>[number];

/** The drill-down under a panel: counts by level, and at project level the records for a participant only. */
export function Drill({ stack, query, onDrill, onBack, onClose }: { stack: DrillTarget[]; query: string; onDrill: (t: DrillTarget) => void; onBack: () => void; onClose: () => void }) {
  const t = stack[stack.length - 1];
  const [result, setResult] = useState<DrillResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let stale = false;
    setResult(null);
    setError(null);
    const q = new URLSearchParams({ level: t.level, measure: t.measure });
    if (t.id) q.set('id', t.id);
    api.get<DrillResult>(`/admin/analytics/drill?${q.toString()}&${query}`).then(
      (r) => !stale && setResult(r),
      (e) => !stale && setError(errText(e)),
    );
    return () => {
      stale = true;
    };
  }, [t.level, t.id, t.measure, query]);

  const next: DrillLevel | null = t.level === 'org' ? 'department' : t.level === 'department' ? 'project' : null;
  const label = DRILL_LABELS[t.measure];
  return (
    <Box className="drill" labelledBy="drill-heading" aria-live="polite">
      <div className="row">
        <h3 id="drill-heading">{label}: {t.name}</h3>
        <span className="inline-form">
          {stack.length > 1 && <Button type="button" variant="quiet" onClick={onBack}>Back to {stack[stack.length - 2].name}</Button>}
          <Button type="button" variant="quiet" onClick={onClose}>Close the breakdown</Button>
        </span>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      {!result && !error && <p className="loading">Loading</p>}
      {result && (
        <>
          <p>Total: {drillValueText(result.measure, result.counts.total)}</p>
          {result.counts.breakdown && result.counts.breakdown.length > 0 && (
            <ul className="plain">
              {result.counts.breakdown.map((b) => (
                <li key={b.id}>
                  {b.name}:{' '}
                  {next ? (
                    <DrillButton text={drillValueText(result.measure, b.value)} target={{ level: next, id: b.id, name: b.name, measure: t.measure }} onDrill={onDrill} />
                  ) : (
                    drillValueText(result.measure, b.value)
                  )}
                </li>
              ))}
            </ul>
          )}
          {result.counts.breakdown && result.counts.breakdown.length === 0 && <Empty>Nothing to break down.</Empty>}
          {result.limited && <p className="meta">{result.limited}</p>}
          {result.records && (result.records.length === 0 ? (
            <Empty>No records.</Empty>
          ) : (
            <DataTable
              caption={`${label}: the records in ${t.name}`}
              captionHidden
              columns={[
                { key: 'record', header: 'Record', cell: (r: DrillRecord) => <a href={r.link}>{r.title}</a> },
                { key: 'assignee', header: 'Assignee', cell: (r: DrillRecord) => r.assignee ?? 'None' },
                { key: 'date', header: 'Date', cell: (r: DrillRecord) => (r.dueOn ? dayLabel(r.dueOn) : 'None') },
              ]}
              rows={result.records}
              rowKey={(r) => r.id}
              empty="No records."
            />
          ))}
        </>
      )}
    </Box>
  );
}
