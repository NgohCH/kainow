import { Fragment, useEffect, useMemo, useState } from 'react';
import { api } from '../api.ts';
import { awaitingLabel, cancelledLabel, completionLabel, dayLabel, onTimeLabel, plannedEndLabel, stageLabel, updatedLabel } from '../dashboard.ts';
import { DEFAULT_STATUSES, LEADERSHIP_FIELDS, type LeadershipCard, type LeadershipSummary, cardFacts, filtersSummary, leadershipQuery, visibleFields } from '../leadership.ts';
import { attentionWeight } from '../attentionStatement.ts';
import { AttentionLine } from '../ui/AttentionLine.tsx';
import { type Column, DataTable } from '../ui/DataTable.tsx';
import { SidePanel } from '../ui/SidePanel.tsx';
import { defaultPrefs, type Prefs } from '../prefs.ts';
import { milestoneDateLine } from '../milestones.ts';
import { STATUS_LABEL } from '../projects.ts';
import { budgetCardLines, resourcesCardText } from '../resourceScreens.ts';
import { Customise } from './Customise.tsx';
import { PageHeader } from '../ui/PageHeader.tsx';
import { StatTile } from '../ui/StatTile.tsx';
import { StatusLabel } from '../ui/StatusLabel.tsx';
import { projectMeaning } from '../ui/meanings.ts';
import { PersonName } from '../ui/PersonName.tsx';
import { markOfField } from '../person.ts';
import type { ProjectStatus } from '../projects.ts';
import { filterChip, leadershipFilter, parseRoute } from '../route.ts';
import { FilterChip } from '../ui/FilterChip.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';

const isProjectStatus = (s: string | undefined): s is ProjectStatus => !!s && s in STATUS_LABEL;

/** A count over the cards, or null when no card carries that field (it is hidden or not granted). */
function total(cards: LeadershipCard[], key: 'overdue' | 'blocked'): number | null {
  const shown = cards.filter((c) => typeof c[key] === 'number');
  return shown.length === 0 ? null : shown.reduce((n, c) => n + (c[key] ?? 0), 0);
}

const ALL_STATUSES = ['draft', 'planned', 'active', 'deferred', 'closed'] as const;

function flagsOf(c: LeadershipCard): string[] {
  const f = c.attentionFlags;
  if (!f) return [];
  return [
    f.missingRole ? 'Missing a required role' : '',
    f.noIndependentEscalation ? 'No independent escalation recipient' : '',
    f.deadlineReview ? 'Deadline review required' : '',
  ].filter(Boolean);
}

/** One catalogue field as a term and its value. Name, attention flags and refresh are drawn in the card header. */
function FieldRow({ k, c }: { k: string; c: LeadershipCard }) {
  switch (k) {
    case 'owningDepartment':
      return c.owningDepartment === undefined ? null : <><dt>Owning department</dt><dd>{c.owningDepartment}</dd></>;
    case 'contributingDepartments':
      return c.contributingDepartments === undefined ? null : (
        <><dt>Contributing departments</dt><dd>{c.contributingDepartments.length > 0 ? c.contributingDepartments.join(', ') : 'None'}</dd></>
      );
    case 'projectManager':
      return c.projectManager === undefined ? null : <><dt>Project Manager</dt><dd>{c.projectManager ? <PersonName person={markOfField(c, 'projectManager')} /> : 'None'}</dd></>;
    case 'status':
      return c.status === undefined ? null : (
        <><dt>Status</dt><dd>{isProjectStatus(c.status) ? <StatusLabel meaning={projectMeaning(c.status)} word={STATUS_LABEL[c.status]} /> : c.status}</dd></>
      );
    case 'stage':
      return c.stage === undefined ? null : (
        <><dt>Stage</dt><dd>{stageLabel(c.stage)}</dd></>
      );
    case 'taskCompletion': {
      if (!c.taskCompletion) return null;
      const cancelled = cancelledLabel(c.taskCompletion);
      return <><dt>Task completion</dt><dd>{completionLabel(c.taskCompletion)}{cancelled && <span className="meta"> · {cancelled}</span>}</dd></>;
    }
    case 'onTime': {
      if (!c.onTime) return null;
      const waiting = awaitingLabel(c.onTime);
      return <><dt>On-time completion</dt><dd>{onTimeLabel(c.onTime)}{waiting && <span className="meta"> · {waiting}</span>}</dd></>;
    }
    case 'plannedEnd':
      return c.plannedEnd === undefined ? null : <><dt>Planned end</dt><dd>{plannedEndLabel(c.plannedEnd)}</dd></>;
    case 'overdue':
      return c.overdue === undefined ? null : <><dt>Overdue tasks</dt><dd>{c.overdue}</dd></>;
    case 'blocked':
      return c.blocked === undefined ? null : <><dt>Blocked tasks</dt><dd>{c.blocked}</dd></>;
    case 'significantRisks':
      if (!c.significantRisks) return null;
      return (
        <>
          <dt>Significant risks</dt>
          <dd>
            {c.significantRisks.count}
            {c.significantRisks.items.length > 0 && (
              <ul className="plain">
                {c.significantRisks.items.map((r, i) => (
                  <li key={i}>
                    {r.description} <span className="meta">· {r.severity === 'critical' ? 'Critical' : 'High'}{r.reviewOn ? ` · review ${dayLabel(r.reviewOn)}` : ''}</span>
                  </li>
                ))}
              </ul>
            )}
          </dd>
        </>
      );
    case 'resources':
      return c.resources === undefined ? null : <><dt>Resources</dt><dd>{resourcesCardText(c.resources)}</dd></>;
    case 'budget':
      if (c.budget === undefined) return null;
      return (
        <>
          <dt>Budget</dt>
          <dd>{budgetCardLines(c.budget).map((t, i) => <span key={i} className={i === 0 ? undefined : 'meta'}>{i > 0 && <br />}{t}</span>)}</dd>
        </>
      );
    case 'nextDates':
      if (!c.nextDates) return null;
      return (
        <>
          <dt>Next dates</dt>
          <dd>
            Next task due: {c.nextDates.nextTaskDue ? dayLabel(c.nextDates.nextTaskDue) : 'None'}
            <br />
            Next risk review: {c.nextDates.nextRiskReview ? dayLabel(c.nextDates.nextRiskReview) : 'None'}
            {(c.nextDates.milestones ?? []).map((m, i) => (
              <Fragment key={i}>
                <br />
                {milestoneDateLine(m)}
              </Fragment>
            ))}
          </dd>
        </>
      );
    default:
      return null;
  }
}

const HEADER_KEYS = ['name', 'attentionFlags', 'refresh'];

/** One project's full card (budget, resources, milestones, risks and the rest), as the side panel shows it. */
function CardDetail({ c, keys }: { c: LeadershipCard; keys: string[] }) {
  const flags = flagsOf(c);
  const body = keys.filter((k) => !HEADER_KEYS.includes(k));
  return (
    <div className="stack">
      {flags.length > 0 && (
        <ul className="flag-row" aria-label="Attention flags">
          {flags.map((f) => <li key={f}><StatusLabel meaning="attention" word={f} /></li>)}
        </ul>
      )}
      <AttentionLine facts={cardFacts(c)} />
      <dl className="facts">{body.map((k) => <FieldRow key={k} k={k} c={c} />)}</dl>
      {c.refresh && <p className="meta">{updatedLabel(c.refresh)}</p>}
      {c.link && <p><a href={`#/projects/${c.id}`}>Open the project</a></p>}
    </div>
  );
}

const pct = (x: { state: string; percent?: number } | undefined): number | null => (x && 'percent' in x && typeof x.percent === 'number' ? x.percent : null);

/**
 * The table's columns (U04): the project, its attention statement, then each summary field the person shows. A
 * hidden field has no column. Status (already chosen in the filters), budget, resources, contributing departments and
 * dates stay in the card.
 */
function columnsFor(keys: string[], open: (c: LeadershipCard) => void): Column<LeadershipCard>[] {
  const has = (k: string) => keys.includes(k);
  const cols: Column<LeadershipCard>[] = [
    {
      key: 'name',
      header: 'Project',
      rowHeader: true,
      sortValue: (c) => (c.name ?? '').toLowerCase(),
      cell: (c) => (
        <Button type="button" variant="quiet" className="table-open" data-opener={`leadership-${c.id}`} onClick={() => open(c)}>
          {c.name ?? 'Project'}
        </Button>
      ),
    },
  ];
  // The attention statement comes straight after the name, so it stays in view when the figures scroll sideways.
  cols.push({ key: 'attention', header: 'Attention', wide: true, sortValue: (c) => attentionWeight(cardFacts(c)), cell: (c) => <AttentionLine as="span" facts={cardFacts(c)} /> });
  if (has('owningDepartment')) cols.push({ key: 'owningDepartment', header: 'Department', sortValue: (c) => c.owningDepartment ?? '', cell: (c) => c.owningDepartment ?? '' });
  if (has('projectManager')) cols.push({ key: 'projectManager', header: 'Project Manager', sortValue: (c) => (c.projectManager ?? '').toLowerCase(), cell: (c) => (c.projectManager ? <PersonName person={markOfField(c, 'projectManager')} /> : 'None') });
  if (has('stage')) cols.push({ key: 'stage', header: 'Stage', sortValue: (c) => (c.stage ? stageLabel(c.stage) : ''), cell: (c) => (c.stage === undefined ? '' : stageLabel(c.stage)) });
  if (has('taskCompletion')) cols.push({ key: 'taskCompletion', header: 'Done', sortValue: (c) => pct(c.taskCompletion), cell: (c) => (c.taskCompletion ? (pct(c.taskCompletion) === null ? 'Not yet measurable' : `${pct(c.taskCompletion)}%`) : '') });
  if (has('onTime')) cols.push({ key: 'onTime', header: 'On time', sortValue: (c) => pct(c.onTime), cell: (c) => (c.onTime ? (pct(c.onTime) === null ? 'Nothing due yet' : `${pct(c.onTime)}%`) : '') });
  if (has('overdue')) cols.push({ key: 'overdue', header: 'Overdue', sortValue: (c) => c.overdue ?? null, cell: (c) => c.overdue ?? '' });
  if (has('blocked')) cols.push({ key: 'blocked', header: 'Blocked', sortValue: (c) => c.blocked ?? null, cell: (c) => c.blocked ?? '' });
  if (has('significantRisks')) cols.push({ key: 'significantRisks', header: 'Significant risks', sortValue: (c) => c.significantRisks?.count ?? null, cell: (c) => c.significantRisks?.count ?? '' });
  return cols;
}

/**
 * The leadership summary (spec section 6.2, U04): one sortable table of the projects in the viewer's grants, most
 * overdue first, with the attention statement on each row (D177). Selecting a project opens its full card in a side
 * panel. The filters fold into one line.
 */
export function Leadership({ hash = '#/leadership', prefs, ready, failed, onChange }: { hash?: string; prefs: Prefs; ready: boolean; failed: boolean; onChange: (next: Prefs) => Promise<void> }) {
  // A Home number opens this page with its filters in the address (`status`, `department`, `sort=overdue`; 11a.5 spec 7).
  const query = parseRoute(hash).query.toString();
  const address = useMemo(() => leadershipFilter(new URLSearchParams(query)), [query]);
  const [statuses, setStatuses] = useState<string[]>(address.statuses ?? [...DEFAULT_STATUSES]);
  const [department, setDepartment] = useState(address.department ?? '');
  useEffect(() => {
    setStatuses(address.statuses ?? [...DEFAULT_STATUSES]);
    setDepartment(address.department ?? '');
  }, [address]);
  const byOverdue = address.sort === 'overdue';
  const [includeArchived, setIncludeArchived] = useState(false);
  const [data, setData] = useState<LeadershipSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldsOpen, setFieldsOpen] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const fieldsKey = JSON.stringify(ready ? prefs.leadership.fields : null);

  useEffect(() => {
    // With preferences that failed to load, the summary still loads (the server falls back to its default fields).
    if (!ready && !failed) return;
    let stale = false;
    setError(null);
    api.get<LeadershipSummary>(`/dashboard/leadership${leadershipQuery({ statuses, department, includeArchived })}`).then(
      (r) => !stale && setData(r),
      (e: Error) => !stale && setError(e.message),
    );
    return () => {
      stale = true;
    };
  }, [ready, failed, statuses.join(','), department, includeArchived, fieldsKey]);

  const keys = visibleFields(ready ? prefs : defaultPrefs(), LEADERSHIP_FIELDS).map((f) => f.key);
  const cards = data?.cards ?? [];
  const columns = useMemo(() => columnsFor(keys, (c) => setOpenId(c.id)), [keys.join(',')]);
  const opened = openId ? cards.find((c) => c.id === openId) : undefined;
  const flagged = cards.filter((c) => flagsOf(c).length > 0).length;
  const overdueTotal = keys.includes('overdue') ? total(cards, 'overdue') : null;
  const blockedTotal = keys.includes('blocked') ? total(cards, 'blocked') : null;
  // Most overdue first (spec 6.3), or by name when the Overdue column is hidden. Every column sorts.
  const initialSort = keys.includes('overdue') ? { key: 'overdue', dir: 'desc' as const } : { key: 'name', dir: 'asc' as const };

  return (
    <main className="page home leadership-page">
      <PageHeader
        title="Leadership"
        intro="A leadership grant shows these summary fields only. It does not give access to a project's content."
        action={data ? <span className="meta">{updatedLabel(data.computedAt)}</span> : undefined}
      />
      {error && <Notice tone="error">{error}</Notice>}
      {failed && !ready && <Notice tone="error">Your saved display choices could not be loaded, so the default fields are shown and they cannot be changed until they load.</Notice>}

      {data && (
        <div className="stat-grid">
          <StatTile label="Projects shown" value={String(cards.length)} />
          <StatTile label="Missing roles, escalations or deadline reviews" value={String(flagged)} meaning={flagged > 0 ? 'attention' : undefined} word={flagged > 0 ? 'Needs attention' : undefined} />
          {overdueTotal !== null && <StatTile label="Overdue tasks" value={String(overdueTotal)} meaning={overdueTotal > 0 ? 'overdue' : undefined} />}
          {blockedTotal !== null && <StatTile label="Blocked tasks" value={String(blockedTotal)} meaning={blockedTotal > 0 ? 'blocked' : undefined} />}
        </div>
      )}

      <FilterChip chip={byOverdue ? filterChip('projects with the most overdue tasks first', '#/leadership') : null} />
      <details className="filters-fold">
        <summary>Filters: {filtersSummary({ statuses, department, includeArchived }, data?.departments ?? [])}</summary>
        <form className="stack" aria-label="Filters" onSubmit={(e) => e.preventDefault()}>
          <fieldset>
            <legend>Status</legend>
            {ALL_STATUSES.map((s) => (
              <label key={s} className="choice">
                <input type="checkbox" checked={statuses.includes(s)} onChange={(e) => setStatuses((cur) => (e.target.checked ? [...cur, s] : cur.filter((x) => x !== s)))} />
                {STATUS_LABEL[s]}
              </label>
            ))}
          </fieldset>
          <label>
            Department
            <select value={department} onChange={(e) => setDepartment(e.target.value)}>
              <option value="">All departments in scope</option>
              {department && data && !data.departments.some((d) => d.id === department) && <option value={department}>A department not in your scope</option>}
              {data?.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </label>
          <label className="check">
            <input type="checkbox" checked={includeArchived} onChange={(e) => setIncludeArchived(e.target.checked)} />
            Include archived
          </label>
        </form>
      </details>

      <div className="inline-form">
        <Button type="button" variant="quiet" aria-expanded={fieldsOpen} onClick={() => setFieldsOpen((o) => !o)}>Choose fields</Button>
      </div>
      {fieldsOpen && <Customise prefs={prefs} ready={ready} failed={failed} onChange={onChange} onClose={() => setFieldsOpen(false)} show={['leadership']} hasGrant />}

      {!data && !error && <p className="loading">Loading</p>}
      {data && (
        <DataTable
          key={initialSort.key}
          caption="Projects in your leadership scope"
          captionHidden
          columns={columns}
          rows={cards}
          rowKey={(c) => c.id}
          empty="No projects in your leadership scope match these filters."
          initialSort={initialSort}
        />
      )}
      {opened && (
        <SidePanel title={opened.name ?? 'Project'} onClose={() => setOpenId(null)}>
          <CardDetail c={opened} keys={keys.filter((k) => k in opened)} />
        </SidePanel>
      )}
    </main>
  );
}
