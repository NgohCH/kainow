import { useCallback, useEffect, useId, useState } from 'react';
import { ApiError, api } from '../api.ts';
import { dayLabel } from '../dashboard.ts';
import { STATUS_LABEL, type ProjectStatus } from '../projects.ts';
import { TASK_STATUS_LABEL, type TaskStatus } from '../records.ts';
import { taskHref } from '../taskPage.ts';
import { StatusLabel } from '../ui/StatusLabel.tsx';
import { type GridCell, type GridView, type SubProjectFigures, cellLabelList, pickerChoices, viewQuery } from '../ui/parentGrid.ts';
import { ExportControls } from './ProjectOutputs.tsx';
import { useOutputPolicy } from './ProjectOutputSettings.tsx';
import { Pager, Progress, SortControls, useViewState } from './SubProjects.tsx';
import { Empty } from '../ui/Empty.tsx';
import { Notice } from '../ui/Notice.tsx';
import { StatusRegion } from '../ui/StatusRegion.tsx';

const STATES: ProjectStatus[] = ['draft', 'planned', 'active', 'deferred', 'closed'];
const DEFAULT_STATES: ProjectStatus[] = ['draft', 'planned', 'active'];
const STATUSES: TaskStatus[] = ['not_started', 'in_progress', 'blocked', 'completed', 'cancelled'];
/** Below this width the grid shows one sub-project at a time, chosen from a list (no sideways page scroll). */
const NARROW = '(max-width: 699px)';

function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => window.matchMedia?.(NARROW).matches ?? false);
  useEffect(() => {
    const q = window.matchMedia?.(NARROW);
    if (!q) return;
    const on = () => setNarrow(q.matches);
    q.addEventListener('change', on);
    return () => q.removeEventListener('change', on);
  }, []);
  return narrow;
}

const toggle = <T,>(list: T[], v: T, on: boolean): T[] => (on ? [...list, v] : list.filter((x) => x !== v));

/** One cell: the copy's status and labels, each a symbol and a word, opening the copy's task page under its own access. */
function Cell({ cell, sub, title }: { cell: GridCell; sub: SubProjectFigures; title: string }) {
  const labels = cellLabelList(cell);
  const body = (
    <span className="label-stack">
      {labels.map((l) => <StatusLabel key={l.word} meaning={l.meaning} word={l.word} />)}
    </span>
  );
  if (!cell.taskId) return body;
  return (
    <a href={taskHref(sub.id, cell.taskId)} aria-label={`${title} in ${sub.name}: ${labels.map((l) => l.word).join(', ')}`}>
      {body}
    </a>
  );
}

/** A sub-project's own items, as counts by status only (never their titles), linked to its Work tab. */
function LocalCounts({ counts, sub }: { counts: Record<TaskStatus, number> | undefined; sub: SubProjectFigures }) {
  const parts = STATUSES.filter((s) => (counts?.[s] ?? 0) > 0).map((s) => `${counts![s]} ${TASK_STATUS_LABEL[s].toLowerCase()}`);
  return <a href={`#/projects/${sub.id}/work`} aria-label={`Own items of ${sub.name}: ${parts.join(', ') || 'none'}`}>{parts.join(', ') || 'None'}</a>;
}

/**
 * The parent's Grid tab (spec §8): one row per shared item (by stage, then due date), one column per sub-project, ten to a
 * page with page buttons, sorted and filtered; below the shared rows, each sub-project's own items as counts. A real table
 * with row and column headers. On a narrow screen one sub-project at a time, picked from a list.
 */
export function ParentGrid({ projectId }: { projectId: string }) {
  const state = useViewState();
  const narrow = useNarrow();
  const uid = useId();
  const [states, setStates] = useState<ProjectStatus[]>(DEFAULT_STATES);
  const [statuses, setStatuses] = useState<TaskStatus[]>([]);
  const [view, setView] = useState<GridView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const { policy } = useOutputPolicy(projectId);
  const filters = { states: STATES.filter((s) => states.includes(s)).join(','), statuses: STATUSES.filter((s) => statuses.includes(s)).join(',') };
  const query = `${viewQuery(state)}&states=${filters.states}${filters.statuses ? `&statuses=${filters.statuses}` : ''}`;

  const load = useCallback(() => {
    api.get<GridView>(`/projects/${projectId}/grid?${query}`).then(
      (v) => {
        setView(v);
        setError(null);
      },
      (e) => setError(e instanceof ApiError ? e.message : 'The grid could not be read. Try again.'),
    );
  }, [projectId, query]);
  useEffect(load, [load]);

  const subs = view?.subProjects ?? [];
  const chosen = subs.find((s) => s.id === picked) ?? subs[0];
  const shown = narrow && chosen ? [chosen] : subs;
  const local = new Map((view?.local ?? []).map((l) => [l.subProjectId, l.counts]));

  return (
    <section aria-labelledby="grid-heading">
      <h2 id="grid-heading">Grid</h2>
      <p className="meta">
        Each cell is one sub-project&apos;s copy of a shared item. Progress counts the shared items only; overdue counts every item of the sub-project, shared and its own.
      </p>
      <div className="table-filters">
        <fieldset>
          <legend>Sub-projects in these states</legend>
          {STATES.map((s) => (
            <label key={s} className="check">
              <input type="checkbox" checked={states.includes(s)} onChange={(e) => setStates((cur) => toggle(cur, s, e.target.checked))} /> {STATUS_LABEL[s]}
            </label>
          ))}
        </fieldset>
        <fieldset>
          <legend>Shared items with a copy that is</legend>
          {STATUSES.map((s) => (
            <label key={s} className="check">
              <input type="checkbox" checked={statuses.includes(s)} onChange={(e) => setStatuses((cur) => toggle(cur, s, e.target.checked))} /> {TASK_STATUS_LABEL[s]}
            </label>
          ))}
          <span className="hint">None ticked: every shared item.</span>
        </fieldset>
      </div>
      <SortControls projectId={projectId} tab="grid" state={state} />
      <StatusRegion>{notice && <Notice tone="success" live={false}>{notice}</Notice>}</StatusRegion>
      {error && <Notice tone="error">{error}</Notice>}
      {!view && !error && <p className="loading">Loading</p>}
      {view && subs.length === 0 && <Empty>No sub-project is in the states chosen.</Empty>}
      {view && subs.length > 0 && narrow && (
        <label className="board-picker grid-picker">
          <span>Sub-project</span>
          <select value={chosen?.id ?? ''} onChange={(e) => setPicked(e.target.value)}>
            {pickerChoices(subs).map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
        </label>
      )}
      {view && subs.length > 0 && (
        <div className="data-table-scroll" role="region" tabIndex={0} aria-labelledby={`${uid}-caption`}>
          <table className="parent-grid">
            <caption id={`${uid}-caption`}>
              Shared items by sub-project, page {view.page} of {view.pages}
            </caption>
            <thead>
              <tr>
                <th scope="col">Shared item</th>
                {shown.map((s) => (
                  <th key={s.id} scope="col">
                    <a href={`#/projects/${s.id}`}>{s.name}</a>
                    <span className="meta grid-sub-facts">
                      <Progress value={s.progress} /> · {s.overdue} overdue
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {view.rows.length === 0 && (
                <tr className="table-note"><td colSpan={shown.length + 1}>{statuses.length > 0 ? 'No shared item has a copy in the statuses chosen.' : 'No shared items yet. Add them on the Shared items tab.'}</td></tr>
              )}
              {view.rows.map((r) => (
                <tr key={r.sharedItemId}>
                  <th scope="row">
                    {r.title}
                    <span className="meta grid-sub-facts">{r.stage ? `${r.stage.name} · ` : ''}Due {dayLabel(r.due)}</span>
                  </th>
                  {shown.map((s) => {
                    const c = r.cells.find((x) => x.subProjectId === s.id) ?? { subProjectId: s.id, taskId: null, status: null, labels: [], evidenceCount: 0 };
                    return <td key={s.id}><Cell cell={c} sub={s} title={r.title} /></td>;
                  })}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">Its own items</th>
                {shown.map((s) => <td key={s.id}><LocalCounts counts={local.get(s.id)} sub={s} /></td>)}
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      {view && <Pager projectId={projectId} tab="grid" state={state} page={view.page} pages={view.pages} label="Pages of sub-projects" />}
      <section aria-labelledby="grid-export-heading">
        <h3 id="grid-export-heading">Export</h3>
        <p className="meta">The export has one line per shared item and sub-project, with the states and statuses chosen above. It never includes evidence content, notes or a sub-project&apos;s own items.</p>
        <ExportControls projectId={projectId} kind="grid" filters={{ states: filters.states, status: filters.statuses || undefined }} policy={policy} onSaved={setNotice} />
      </section>
    </section>
  );
}
