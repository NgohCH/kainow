import { useEffect, useState } from 'react';
import { ApiError, api } from '../api.ts';
import { money } from '../finance.ts';
import { plural } from '../format.ts';
import { TASK_STATUS_LABEL, TASK_STATUS_MEANING, type TaskStatus } from '../records.ts';
import { LINE_STATUSES, LINE_STATUS_MEANING, type LineStatus } from '../resources.ts';
import { DataTable, type Column } from '../ui/DataTable.tsx';
import { StatTile } from '../ui/StatTile.tsx';
import { TileRow } from '../ui/TileRow.tsx';
import type { SubProjectFigures } from '../ui/parentGrid.ts';
import { Progress } from './SubProjects.tsx';
import { Box } from '../ui/Box.tsx';
import { Notice } from '../ui/Notice.tsx';
import { Empty } from '../ui/Empty.tsx';
import { waitingCount } from '../ui/overviewCounts.ts';

const STATUSES: TaskStatus[] = ['not_started', 'in_progress', 'blocked', 'completed', 'cancelled'];

/** `GET /projects/:id/overview`: totals across the open sub-projects; budget and resources for the leadership only. */
interface ParentOverviewView {
  items: Record<TaskStatus, number>;
  overdue: number;
  blocked: number;
  mostBehind: SubProjectFigures[];
  apart: { deferred: number; closed: number };
  budget?: Array<{ currency: string; budget: string; spent: string; subProjects: number }>;
  resources?: Record<LineStatus, number>;
}

const behindColumns: Column<SubProjectFigures>[] = [
  { key: 'name', header: 'Sub-project', cell: (s) => <a href={`#/projects/${s.id}`}>{s.name}</a> },
  { key: 'overdue', header: 'Overdue (all items)', cell: (s) => String(s.overdue) },
  { key: 'blocked', header: 'Blocked (all items)', cell: (s) => String(s.blocked) },
  { key: 'progress', header: 'Progress (shared items)', cell: (s) => <Progress value={s.progress} /> },
];

/**
 * The top of a parent's Overview main column (spec §8, 7.2): a tile row of its sub-projects (Deferred and Closed ones
 * counted apart, never as late), overdue and blocked counts and what waits for review; then items by status across the
 * open sub-projects, the five most behind and, only when the server gives them (the shared leadership), budget and
 * resource totals. `waiting` is left out (no tile) when the project's figures cannot be read.
 */
export function ParentOverview({ projectId, subProjects, waiting, canAuthorise }: { projectId: string; subProjects: number; waiting: number | null; canAuthorise: boolean }) {
  const [view, setView] = useState<ParentOverviewView | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let stale = false;
    api.get<ParentOverviewView>(`/projects/${projectId}/overview`).then(
      (v) => !stale && setView(v),
      (e) => !stale && setError(e instanceof ApiError ? e.message : 'The totals could not be read. Try again.'),
    );
    return () => {
      stale = true;
    };
  }, [projectId]);

  if (error) return <Notice tone="error">{error}</Notice>;
  if (!view) return <p className="loading">Loading</p>;
  const apart = view.apart.deferred + view.apart.closed;
  const base = `#/projects/${projectId}`;
  return (
    <>
    <TileRow>
      <StatTile
        label="Sub-projects"
        value={String(subProjects)}
        note={apart > 0 ? `${plural(view.apart.deferred, 'deferred sub-project')}, ${plural(view.apart.closed, 'closed sub-project')}` : undefined}
        href={`${base}/sub-projects`}
      />
      <StatTile label="Overdue (all items)" value={String(view.overdue)} meaning={view.overdue > 0 ? 'overdue' : undefined} word={view.overdue > 0 ? 'Overdue' : undefined} href={`${base}/grid`} />
      <StatTile label="Blocked (all items)" value={String(view.blocked)} meaning={view.blocked > 0 ? 'blocked' : undefined} word={view.blocked > 0 ? 'Blocked' : undefined} href={`${base}/grid`} />
      {waiting !== null && (
        <StatTile {...waitingCount(waiting, canAuthorise)} value={String(waiting)} href={`${base}/shared-items`} />
      )}
    </TileRow>
    <Box labelledBy="parent-totals-heading">
      <h2 id="parent-totals-heading" className="box-title">Across the open sub-projects</h2>
      <p className="meta">Every item counts here, shared and each sub-project&apos;s own. Progress counts the shared items only.</p>
      <TileRow>
        {STATUSES.map((s) => (
          <StatTile key={s} label="Items" value={String(view.items[s] ?? 0)} meaning={TASK_STATUS_MEANING[s]} word={TASK_STATUS_LABEL[s]} />
        ))}
      </TileRow>
      {apart > 0 && (
        <p className="meta">
          Shown apart and not counted as late: {plural(view.apart.deferred, 'deferred sub-project')}, {plural(view.apart.closed, 'closed sub-project')}.
        </p>
      )}
      <h3>The five most behind</h3>
      <DataTable caption="Open sub-projects most behind: most overdue first, then least progress" columns={behindColumns} rows={view.mostBehind} rowKey={(s) => s.id} empty="No open sub-projects yet." />
      {view.budget && (
        <>
          <h3>Budget</h3>
          <p className="meta">Totals of the open sub-projects that track spending. This is a view across them, not spending authority.</p>
          {view.budget.length === 0 ? (
            <Empty>No open sub-project tracks spending yet.</Empty>
          ) : (
            <DataTable
              caption="Budget and spending by currency"
              columns={[
                { key: 'currency', header: 'Currency', cell: (b) => b.currency },
                { key: 'budget', header: 'Budget', cell: (b) => money(b.budget, b.currency) },
                { key: 'spent', header: 'Spent', cell: (b) => money(b.spent, b.currency) },
                { key: 'subs', header: 'Sub-projects', cell: (b) => String(b.subProjects) },
              ]}
              rows={view.budget}
              rowKey={(b) => b.currency}
              empty="None."
            />
          )}
        </>
      )}
      {view.resources && (
        <>
          <h3>Resources</h3>
          <div className="stat-grid">
            {(Object.keys(LINE_STATUSES) as LineStatus[]).map((s) => (
              <StatTile key={s} label={`Resource lines: ${LINE_STATUSES[s].toLowerCase()}`} value={String(view.resources?.[s] ?? 0)} meaning={LINE_STATUS_MEANING[s]} word={LINE_STATUSES[s]} />
            ))}
          </div>
        </>
      )}
    </Box>
    </>
  );
}
