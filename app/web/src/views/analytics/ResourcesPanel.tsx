import type { ReactNode } from 'react';
import type { ChartMode, FinanceGroup, ResourceLineRow, ResourcesPanel, ResourcesTable } from '../../analytics.ts';
import { NOT_IN_TOTALS, NOT_PROVIDED, NOT_REQUIRED, OVER_BUDGET, money } from '../../finance.ts';
import { dayLabel } from '../../dashboard.ts';
import { plural } from '../../format.ts';
import { AI_SEPARATE_TITLE, sharePercent } from '../../resourceScreens.ts';
import { DataTable, type Column } from '../../ui/DataTable.tsx';
import { Bars } from '../Bars.tsx';
import { Button } from '../../ui/Button.tsx';
import { Empty } from '../../ui/Empty.tsx';

const LINE_COLUMNS: Array<[keyof ResourceLineRow, string]> = [
  ['needed', 'Needed'],
  ['arranged', 'Arranged'],
  ['inUse', 'In use'],
  ['finishedInPeriod', 'Finished in the period'],
  ['neededByPassed', 'Needed-by date passed'],
  ['overlapping', 'Lines with overlaps'],
];

interface LineRow { key: string; head: ReactNode; counts: ResourceLineRow }
const lineColumns: Column<LineRow>[] = [
  { key: 'who', header: 'Organisation, department or project', cell: (r) => r.head },
  ...LINE_COLUMNS.map(([k, label]): Column<LineRow> => ({ key: k, header: label, cell: (r) => r.counts[k] })),
];

function budgetText(budget: string | null, currency: FinanceGroup['currency']): string {
  return budget === null ? NOT_PROVIDED : money(budget, currency);
}

function warningText(level: 0 | 1 | 2, over: boolean): string {
  if (over) return OVER_BUDGET;
  if (level === 2) return 'At or above the second warning';
  if (level === 1) return 'At or above the first warning';
  return 'No warning';
}

/** One currency group: totals, then a chart (CSS bars of spending against the largest figure) or the table with the same rows. */
function usedText(p: FinanceGroup['projects'][number]): string {
  if (p.percentUsed !== null) return `${p.percentUsed}%`;
  return p.budget === null ? NOT_PROVIDED : 'Not applicable';
}

function FinanceGroupView({ g, mode, onMode }: { g: FinanceGroup; mode: ChartMode; onMode: (m: ChartMode) => void }) {
  const max = g.projects.reduce((m, p) => Math.max(m, Number(p.spent), Number(p.budget ?? 0)), 0).toFixed(2);
  const next: ChartMode = mode === 'chart' ? 'table' : 'chart';
  return (
    <section aria-labelledby={`fin-${g.currency}`}>
      <div className="row">
        <h4 id={`fin-${g.currency}`}>{g.currency}</h4>
        <Button type="button" variant="quiet" aria-label={`${next === 'table' ? 'Show as table' : 'Show as chart'}: finance in ${g.currency}`} onClick={() => onMode(next)}>
          {next === 'table' ? 'Show as table' : 'Show as chart'}
        </Button>
      </div>
      <ul className="plain">
        <li>Projects tracking: {g.projectsTracking}</li>
        <li>Budget {NOT_PROVIDED}: {plural(g.budgetNotProvided, 'project')}</li>
        <li>Total approved budget: {money(g.totalBudget, g.currency)}</li>
        <li>Total recorded spending: {money(g.totalSpent, g.currency)}</li>
        <li>At or above the first warning: {g.atFirst}</li>
        <li>At or above the second warning: {g.atSecond}</li>
      </ul>
      {mode === 'chart' ? (
        <Bars
          caption={`Recorded spending by project, ${g.currency}`}
          items={g.projects.map((p) => ({
            label: p.name,
            value: sharePercent(p.spent, max),
            max: 100,
            text: `Spent ${money(p.spent, g.currency)} · budget ${budgetText(p.budget, g.currency)}${p.percentUsed !== null ? ` · ${p.percentUsed}% used` : ''}${p.overBudget ? ` · ${OVER_BUDGET}` : ''}`,
          }))}
        />
      ) : (
        <DataTable
          caption={`Finance by project, ${g.currency}`}
          captionHidden
          columns={[
            { key: 'project', header: 'Project', cell: (p: FinanceGroup['projects'][number]) => p.name },
            { key: 'dept', header: 'Owning department', cell: (p) => p.owningDepartment },
            { key: 'budget', header: 'Budget', cell: (p) => budgetText(p.budget, g.currency) },
            { key: 'spent', header: 'Spent', cell: (p) => money(p.spent, g.currency) },
            { key: 'used', header: 'Used', cell: (p) => usedText(p) },
            { key: 'warning', header: 'Warning', cell: (p) => warningText(p.level, p.overBudget) },
            { key: 'notin', header: NOT_IN_TOTALS, cell: (p) => (p.notInTotals.length === 0 ? 'None' : p.notInTotals.map((n) => money(n.amount, n.currency)).join(', ')) },
          ]}
          rows={g.projects}
          rowKey={(p) => p.id}
          empty="No projects."
        />
      )}
    </section>
  );
}

/** Panel 5: Resources and finance (spec 7). Counts, item references and summary figures only; never entries. */
export function ResourcesView({ data, csv, modes, onMode }: { data: ResourcesPanel; csv: (table: ResourcesTable) => ReactNode; modes: Record<string, ChartMode>; onMode: (key: string, m: ChartMode) => void }) {
  const lineRows: LineRow[] = [
    { key: 'org', head: 'Organisation', counts: data.lines.organisation },
    ...data.lines.departments.map((d): LineRow => ({ key: d.id, head: <>{d.name} <span className="meta">({plural(d.projects, 'project')})</span></>, counts: d })),
    ...data.lines.projects.map((p): LineRow => ({ key: p.id, head: <><a href={`#/projects/${p.id}`}>{p.name}</a> <span className="meta">{p.owningDepartment}</span></>, counts: p })),
  ];
  return (
    <>
      <section aria-labelledby="res-lines">
        <h3 id="res-lines">Resource lines</h3>
        <DataTable caption="Resource lines by status, for the organisation, each department and each project" captionHidden columns={lineColumns} rows={lineRows} rowKey={(r) => r.key} empty="No resource lines." />
        <p className="meta">The period applies to Finished in the period only. Every other count is as it stands now.</p>
        {csv('lines')}
      </section>

      <section aria-labelledby="res-shared">
        <h3 id="res-shared">Shared items in overlap</h3>
        {data.sharedItems.length === 0 ? (
          <Empty>No catalogue item is recorded by more than one project in overlapping periods.</Empty>
        ) : (
          <DataTable
            caption="Catalogue items recorded by more than one project in overlapping periods"
            captionHidden
            columns={[
              { key: 'item', header: 'Item', cell: (i: ResourcesPanel['sharedItems'][number]) => `${i.reference} · ${i.name}` },
              { key: 'projects', header: 'Projects', cell: (i) => i.projects },
              { key: 'earliest', header: 'Earliest overlapping date', cell: (i) => dayLabel(i.earliestOverlap) },
            ]}
            rows={data.sharedItems}
            rowKey={(i) => i.itemId}
            empty="No catalogue item is recorded by more than one project in overlapping periods."
          />
        )}
        <p className="meta">Usage records, not bookings.</p>
        {csv('sharedItems')}
      </section>

      <section aria-labelledby="res-finance">
        <h3 id="res-finance">Finance, by currency</h3>
        {data.finance.length === 0 ? (
          <Empty>No project in scope is tracking finance.</Empty>
        ) : (
          data.finance.map((g) => (
            <FinanceGroupView key={g.currency} g={g} mode={modes[`resources.finance.${g.currency}`] ?? 'chart'} onMode={(m) => onMode(`resources.finance.${g.currency}`, m)} />
          ))
        )}
        <p>{NOT_REQUIRED}: {plural(data.notRequired, 'project')}. These are counted apart and are not zero.</p>
        <p className="meta">Based on recorded entries. Summary figures only; no entries are shown here.</p>
        {csv('finance')}
      </section>

      <p>
        <a href="#/ai/usage">{AI_SEPARATE_TITLE}</a> <span className="meta">Open the organisation AI usage. AI spending is never added to project finance.</span>
      </p>
    </>
  );
}
