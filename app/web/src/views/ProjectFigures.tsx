import { useEffect, useState } from 'react';
import { ApiError, api } from '../api.ts';
import {
  type ProjectDashboard,
  awaitingLabel,
  cancelledLabel,
  completionLabel,
  dayLabel,
  lateLabel,
  onTimeLabel,
  plannedEndLabel,
  stageLabel,
  updatedLabel,
} from '../dashboard.ts';
import { formatWhen, plural } from '../format.ts';
import { dashboardFinanceLines, resourceCountsLine } from '../resourceScreens.ts';
import { Box } from '../ui/Box.tsx';
import { BoxGrid } from '../ui/BoxGrid.tsx';
import { Chart } from '../ui/Chart.tsx';
import type { ChartValue } from '../ui/homeValues.ts';
import { OVERVIEW_LABELS } from '../ui/overviewCounts.ts';
import { Bars } from './Bars.tsx';
import { PersonList } from '../ui/PersonName.tsx';
import { Notice } from '../ui/Notice.tsx';
import { StatusLabel } from '../ui/StatusLabel.tsx';

const SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;
const SEVERITY_LABEL: Record<string, string> = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low' };

export type DashboardState = { d: ProjectDashboard | null; error: string | null; hidden: boolean };

/**
 * `GET /projects/:id/dashboard` for the Overview, read once and shared by its parts. A 404 means the figures are not
 * for this viewer: `hidden`, so nothing shows rather than a false "not found". Not read at all when `enabled` is false.
 */
export function useProjectDashboard(projectId: string, enabled: boolean): DashboardState {
  const [state, setState] = useState<DashboardState>({ d: null, error: null, hidden: !enabled });
  useEffect(() => {
    if (!enabled) return setState({ d: null, error: null, hidden: true });
    let stale = false;
    setState({ d: null, error: null, hidden: false });
    api.get<ProjectDashboard>(`/projects/${projectId}/dashboard`).then(
      (r) => !stale && setState({ d: r, error: null, hidden: false }),
      (e: Error) => {
        if (stale) return;
        if (e instanceof ApiError && e.status === 404) setState({ d: null, error: null, hidden: true });
        else setState({ d: null, error: e.message, hidden: false });
      },
    );
    return () => {
      stale = true;
    };
  }, [projectId, enabled]);
  return state;
}

/** Risks by severity as a chart (open and mitigating ones), with no risk at all as its empty line. */
export function riskChart(bySeverity: Record<(typeof SEVERITIES)[number], number>): ChartValue {
  const total = SEVERITIES.reduce((n, s) => n + bySeverity[s], 0);
  return {
    kind: 'chart',
    shape: 'bars',
    title: 'Open and mitigating risks by severity',
    period: '',
    series: [{ key: 'open', label: 'Open or mitigating', tone: 'none' }],
    rows: SEVERITIES.map((s) => ({ label: SEVERITY_LABEL[s], cells: [{ value: bySeverity[s], link: null }] })),
    more: 0,
    unit: 'count',
    empty: total === 0 ? 'No risks.' : undefined,
  };
}

/**
 * "Risks and decisions" on the Overview (spec 7.2): risks by severity as a small bar chart, then decisions in force and
 * open questions in one line, overdue risk reviews and the significant risks. Nothing until the figures are read.
 */
export function RisksAndDecisions({ state }: { state: DashboardState }) {
  const d = state.d;
  if (!d) return null;
  const m = d.measures;
  return (
    <Box title="Risks and decisions">
      <Chart value={riskChart(m.risks.bySeverity)} />
      <p>{plural(d.decisions.active, 'decision')} in force · {plural(m.questions.open, 'question')} open</p>
      <p className="meta">{plural(m.risks.overdueReviews, 'review')} overdue</p>
      {d.risks.significant.length > 0 && (
        <ul className="plain">
          {d.risks.significant.map((r) => (
            <li key={r.id}>
              <strong>{SEVERITY_LABEL[r.severity] ?? r.severity}</strong> {r.description}
              {r.reviewOn && <span className="meta"> (review {dayLabel(r.reviewOn)})</span>}
            </li>
          ))}
        </ul>
      )}
    </Box>
  );
}

/** The other figures on the Overview tab (spec 5.1, 7.2), in a grid of boxes: only what `GET /projects/:id/dashboard` sends. */
export function ProjectFigures({ projectId, canReadWork, state }: { projectId: string; canReadWork: boolean; state: DashboardState }) {
  const { d, error, hidden } = state;
  if (hidden) return null;
  if (error) return <Notice tone="error">{error}</Notice>;
  if (!d) return <p className="loading">Loading figures</p>;
  const m = d.measures;
  const c = m.completion;
  const o = m.onTime;
  const cancelled = cancelledLabel(c);
  const awaiting = awaitingLabel(o);
  const late = lateLabel(o);
  // The Work tab does not filter yet, so these link to the tab itself.
  const count = (n: number, label: string) =>
    canReadWork && n > 0 ? <a href={`#/projects/${projectId}/work`}>{plural(n, label)}</a> : <>{plural(n, label)}</>;

  return (
    <section aria-labelledby="figures-heading" className="overview-figures">
      <h2 id="figures-heading">Figures</h2>
      <BoxGrid>
        <Box title="Task progress" headingLevel={3}>
          <Bars
            caption="Task progress"
            items={[
              { label: 'Task completion', value: c.state === 'measurable' ? c.percent : null, max: 100, text: completionLabel(c) },
              { label: 'On-time completion', value: o.state === 'measured' ? o.percent : null, max: 100, text: onTimeLabel(o) },
            ]}
          />
          {cancelled && <p className="meta">{cancelled}</p>}
          {late && <p className="meta">{late}</p>}
          {awaiting && <p className="meta">{awaiting}</p>}
        </Box>

        <Box title="At a glance" headingLevel={3}>
          <dl className="facts">
            <dt>Stage</dt>
            <dd>{m.stage ? `${stageLabel(m.stage)}${m.stage.stopped ? '' : ' in stage'}` : 'No stage recorded'}</dd>
            <dt>Planned end</dt>
            <dd>{plannedEndLabel(m.plannedEnd)}</dd>
            <dt>Overdue</dt>
            <dd>{count(m.overdue, 'task')}</dd>
            <dt>Blocked</dt>
            <dd>{count(m.blocked, 'task')}</dd>
            <dt>{OVERVIEW_LABELS.dueSoon}</dt>
            <dd>{count(m.dueSoon, 'task')}</dd>
            <dt>Pending invitations</dt>
            <dd>
              {d.invitations.count}
              {(d.invitations.people ?? []).length > 0
                ? <span className="meta"> (<PersonList people={d.invitations.people!.map((p) => ({ displayName: p.name, outside: p.outside, outsideDomain: p.outsideDomain }))} empty="" />)</span>
                : d.invitations.names && d.invitations.names.length > 0 && <span className="meta"> ({d.invitations.names.join(', ')})</span>}
            </dd>
          </dl>
          {(m.flags.missingRole || m.flags.noIndependentEscalation || m.flags.deadlineReview) && (
            <ul className="plain">
              {m.flags.missingRole && <li><StatusLabel meaning="attention" word="A required role is vacant" /></li>}
              {m.flags.noIndependentEscalation && <li><StatusLabel meaning="attention" word="No independent escalation recipient" /></li>}
              {m.flags.deadlineReview && <li><StatusLabel meaning="attention" word="Deadline review required" /></li>}
            </ul>
          )}
        </Box>

        <Box title="Decisions" headingLevel={3}>
          <p>{d.decisions.active} active</p>
          {d.decisions.recent.length > 0 && (
            <ul className="plain">
              {d.decisions.recent.map((x) => (
                <li key={x.id}>{x.title} <span className="meta">{formatWhen(x.at)}</span></li>
              ))}
            </ul>
          )}
        </Box>

        <Box title="Questions" headingLevel={3}>
          <p>{m.questions.open} open, {m.questions.answered} answered</p>
          {d.questions.oldestOpen.length > 0 && (
            <ul className="plain">
              {d.questions.oldestOpen.map((x) => (
                <li key={x.id}>{x.text} <span className="meta">{formatWhen(x.at)}</span></li>
              ))}
            </ul>
          )}
        </Box>

        <Box title="Resources" headingLevel={3}>
          <p>
            <a href={`#/projects/${projectId}/resources`}>{resourceCountsLine(d.resources.byStatus)}</a>
          </p>
          {d.resources.neededByPassed > 0 && <Notice tone="warning" live={false}>Resources past needed-by date: {d.resources.neededByPassed}</Notice>}
          {d.resources.overlapping > 0 && <p className="meta">{plural(d.resources.overlapping, 'line')} also recorded by other projects in the same period. Usage records, not bookings.</p>}
        </Box>

        <Box title="Finance" headingLevel={3}>
          {dashboardFinanceLines(d.finance).map((t, i) => (
            <p key={i} className={i === 0 || t.startsWith('Financial tracking') ? undefined : 'meta'}>{t}</p>
          ))}
          {'figures' in d.finance && <p className="meta"><a href={`#/projects/${projectId}/resources`}>Open Finance on the Resources tab</a></p>}
        </Box>
      </BoxGrid>

      <details className="about-figures">
        <summary>About these figures</summary>
        <p>{d.coverage}</p>
      </details>
      <p className="meta">{updatedLabel(d.computedAt)}</p>
    </section>
  );
}
