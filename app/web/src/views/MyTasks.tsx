import { useEffect, useMemo, useState } from 'react';
import { api } from '../api.ts';
import { type PersonalDashboard, dayLabel, overdueDaysLabel } from '../dashboard.ts';
import { todayUtc8 } from '../changes.ts';
import { type Prefs, type Views, shownViews } from '../prefs.ts';
import { taskHref } from '../taskPage.ts';
import { TaskBoxView } from '../ui/BoardBoxes.tsx';
import { DataTable, type Column } from '../ui/DataTable.tsx';
import { PageHeader } from '../ui/PageHeader.tsx';
import { StatusLabel } from '../ui/StatusLabel.tsx';
import { TaskGroups } from '../ui/TaskGroups.tsx';
import { TaskBoard } from '../ui/TaskBoard.tsx';
import { type TaskRow, statusWord, taskRows } from '../ui/home.ts';
import { FilterChip } from '../ui/FilterChip.tsx';
import { filterTasks, myBoardColumns, myTasksQuery } from '../ui/myBoard.ts';
import { myTasksChip, myTasksFilter, parseRoute } from '../route.ts';
import { Notice } from '../ui/Notice.tsx';
import { StatusRegion } from '../ui/StatusRegion.tsx';
import { ProposeTaskAnywhere } from './ProposeTask.tsx';

const columns: Column<TaskRow>[] = [
  { key: 'task', header: 'Task', sortValue: (t) => t.title.toLowerCase(), cell: (t) => <a href={taskHref(t.projectId, t.id)}>{t.title}</a> },
  { key: 'project', header: 'Project', sortValue: (t) => t.projectName.toLowerCase(), cell: (t) => t.projectName },
  {
    key: 'due', header: 'Due (UTC+8)', sortValue: (t) => t.dueOn,
    cell: (t) => (
      <>
        {dayLabel(t.dueOn)}
        {t.overdueDays !== undefined && <> <StatusLabel meaning="overdue" word={overdueDaysLabel(t.overdueDays)} /></>}
      </>
    ),
  },
  { key: 'status', header: 'Status', sortValue: (t) => t.status, cell: (t) => statusWord(t.status) },
];

/**
 * The person's tasks as a board (11a.2 spec 5), by project (11a.1 spec 15) or, by due date, in one table; the status and
 * project filters apply to all. The address can carry `show`, `status`, `due` and `project` (11a.5 spec 7): a Home number
 * opens the tasks behind it, with a chip that removes the filter.
 */
export function MyTasks({ hash = '#/my-tasks', meId, meName, prefs, ready, failed, onPrefs }: { hash?: string; meId: string; meName: string; prefs: Prefs; ready: boolean; failed: boolean; onPrefs: (next: Prefs) => Promise<void> }) {
  const query = parseRoute(hash).query.toString();
  const address = useMemo(() => myTasksFilter(new URLSearchParams(query)), [query]);
  const [d, setD] = useState<PersonalDashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState(address.status ?? '');
  const [project, setProject] = useState(address.project ?? '');
  // A new address (a chip removed, another Home number opened) sets the filters again.
  useEffect(() => {
    setStatus(address.status ?? '');
    setProject(address.project ?? '');
  }, [address]);
  const extra = useMemo(() => ({ show: address.show, due: address.due }), [address]);
  const [saveError, setSaveError] = useState<string | null>(null);
  // Saved per person; when preferences failed to load, chosen for this visit only.
  const [localViews, setLocalViews] = useState<Partial<Views>>({});
  const views = shownViews(prefs, ready, localViews);
  const view = views.myTasks;
  const choose = (myTasks: Views['myTasks']) => {
    setSaveError(null);
    if (!ready) return setLocalViews((v) => ({ ...v, myTasks }));
    void onPrefs({ ...prefs, views: { ...views, myTasks } }).catch(() => setSaveError('Your choice of view could not be saved. Try again.'));
  };

  useEffect(() => {
    let stale = false;
    api.get<PersonalDashboard>(`/dashboard/me?${myTasksQuery(address)}`).then(
      (r) => !stale && setD(r),
      (e: Error) => !stale && setError(e.message),
    );
    return () => {
      stale = true;
    };
  }, []);

  const all = useMemo(() => (d ? taskRows(d.myTasks) : []), [d]);
  // A status or project from the address stays choosable even when none of the tasks has it.
  const statuses = useMemo(() => [...new Set([...all.map((t) => t.status), ...(status ? [status] : [])])].sort(), [all, status]);
  const projects = useMemo(() => [...new Map(all.map((t) => [t.projectId, t.projectName] as const)).entries()].sort((a, b) => a[1].localeCompare(b[1])), [all]);
  const rows = useMemo(() => filterTasks(all, status, project, extra), [all, status, project, extra]);
  // Projects a task can be proposed in from here: open ones the person is not on hold in.
  const proposable = useMemo(() => (d?.projects ?? []).filter((p) => !p.onHold && !p.archived && ['draft', 'planned', 'active'].includes(p.header?.status ?? '')).map((p) => ({ id: p.id, name: p.name })).sort((a, b) => a.name.localeCompare(b.name)), [d]);
  const [proposed, setProposed] = useState<string | null>(null);
  const board = useMemo(() => myBoardColumns(rows, { id: meId, name: meName }, todayUtc8()).columns, [rows, meId, meName]);

  return (
    <main className="page">
      <PageHeader title="My tasks" intro="Your tasks in every project, overdue first." action={<ProposeTaskAnywhere projects={proposable} onSent={setProposed} />} />
      {error && <Notice tone="error">{error}</Notice>}
      <StatusRegion>{proposed && <Notice tone="success" live={false}>{proposed}</Notice>}</StatusRegion>
      {saveError && <Notice tone="error">{saveError}</Notice>}
      <FilterChip chip={myTasksChip({ ...extra, ...(status === address.status ? { status: address.status } : {}) })} />
      <div className="table-filters">
        <label>
          View
          <select value={view} disabled={!ready && !failed} onChange={(e) => choose(e.target.value === 'due' ? 'due' : e.target.value === 'project' ? 'project' : 'board')}>
            <option value="board">Board</option>
            <option value="project">By project</option>
            <option value="due">Table, by due date</option>
          </select>
        </label>
        <label>
          Status
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            {statuses.map((s) => <option key={s} value={s}>{statusWord(s)}</option>)}
          </select>
        </label>
        <label>
          Project
          <select value={project} onChange={(e) => setProject(e.target.value)}>
            <option value="">All projects</option>
            {project && !projects.some(([id]) => id === project) && <option value={project}>A project with none of your tasks</option>}
            {projects.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
      </div>
      {!ready && !failed ? (
        <p className="loading">Loading</p>
      ) : view === 'board' && rows.length > 0 ? (
        <TaskBoard
          label="Your tasks by status"
          columns={board}
          groupByProject
          headingLevel={2}
          renderBox={(box, level) => <TaskBoxView box={box} level={level} action={{ href: taskHref(box.task.projectId, box.task.id) }} />}
        />
      ) : view === 'project' && rows.length > 0 ? (
        <TaskGroups rows={rows} headingLevel={2} />
      ) : (
        <DataTable
          caption="Your tasks"
          columns={columns}
          rows={rows}
          rowKey={(t) => t.id}
          loading={!d && !error}
          empty={all.length === 0 ? 'No tasks are assigned to you.' : 'No tasks match these filters.'}
        />
      )}
    </main>
  );
}
