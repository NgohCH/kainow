import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { IMPORT_NOTICE_NEW } from '../imports.ts';
import { ApiError, api, type AdminProjectRow, type Department, type Project, type ProjectSummary } from '../api.ts';
import { go } from '../App.tsx';
import { dayLabel, onTimeLabel, type OnTime, type PersonalDashboard, type PersonalProject, updatedLabel } from '../dashboard.ts';
import { behindCell, behindLine, behindQuery, type ProjectsFilter, parseRoute, projectsChip, projectsFilter } from '../route.ts';
import { FilterChip } from '../ui/FilterChip.tsx';
import { bannerText } from '../golive.ts';
import { useGoLiveSummary } from './goLiveSummary.ts';
import { ContractStep, useContractStep } from './ContractStep.tsx';
import { NewProjectLessons } from './NewProjectLessons.tsx';
import { matchesSearch, roleSummary } from '../adminProjects.ts';
import { PersonName } from '../ui/PersonName.tsx';
import { Empty } from '../ui/Empty.tsx';
import { OUTCOME_LABEL, STATUS_LABEL, type ProjectStatus, accessLabel, roleLabel, showNewProject } from '../projects.ts';
import { Box } from '../ui/Box.tsx';
import { DataTable, type Column } from '../ui/DataTable.tsx';
import { PageHeader } from '../ui/PageHeader.tsx';
import { ProgressBar } from '../ui/ProgressBar.tsx';
import { StatTile } from '../ui/StatTile.tsx';
import { StatusLabel } from '../ui/StatusLabel.tsx';
import { attentionFlags, groupProjects } from '../ui/home.ts';
import { projectMeaning } from '../ui/meanings.ts';
import { attentionLine, stateTiles } from '../ui/projectCards.ts';
import { projectsChanged } from '../ui/menu.ts';
import { foldSubProjects } from '../ui/parentGrid.ts';
import { plural } from '../format.ts';
import type { StageTemplate } from '../ui/stages.ts';
import { StageList } from './StageTemplates.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { DateField } from '../ui/DateField.tsx';

const STATES: ProjectStatus[] = ['draft', 'planned', 'active', 'deferred', 'closed'];

type Row = ProjectSummary & { measures?: PersonalProject['header']; onTime?: OnTime; manager: string | null };

/** On-time completion as a sort value: lowest first; nothing due yet, or not shown, last. */
const onTimeValue = (p: Row) => (p.onTime?.state === 'measured' ? p.onTime.percent : 101);
const ON_TIME_COLUMN: Column<Row> = {
  key: 'onTime', header: 'On time', sortValue: onTimeValue,
  cell: (p) => (p.onTime ? onTimeLabel(p.onTime) : <span className="row-note">Not shown</span>),
};

const stageText = (p: Row) => (p.stage ? `${p.stage.stage}${p.stage.substage ? `, ${p.stage.substage}` : ''}` : 'No stage yet');

/** The state with, in History, the day it was deferred or closed. */
const stateSince = (p: Row) => p.deferred?.on ?? p.closed?.on ?? null;
const stateColumn = (header: string): Column<Row> => ({
  key: 'state', header, sortValue: (p) => stateSince(p) ?? '',
  cell: (p) => {
    const on = stateSince(p);
    return (
      <div>
        <StatusLabel meaning={projectMeaning(p.status)} /> <span className="history-day">{on ? dayLabel(on) : 'Not recorded'}</span>
      </div>
    );
  },
});
const HISTORY_COLUMNS: Record<'deferred' | 'closed', Column<Row>[]> = {
  deferred: [stateColumn('Deferred on'), { key: 'reason', header: 'Reason', wide: true, cell: (p) => <span className="history-reason">{p.deferred?.reason || 'Not recorded'}</span> }],
  closed: [
    stateColumn('Closed on'),
    { key: 'outcome', header: 'Outcome', sortValue: (p) => (p.closed?.outcome ? OUTCOME_LABEL[p.closed.outcome] : ''), cell: (p) => (p.closed?.outcome ? OUTCOME_LABEL[p.closed.outcome] : 'Not recorded') },
  ],
};

/** A parent's sub-projects, folded under it until opened (D144, spec §12): each linked, with its state. */
function SubProjectFold({ parent, subs }: { parent: Row; subs: Row[] }) {
  const [open, setOpen] = useState(false);
  if (subs.length === 0) return null;
  return (
    <div className="sub-project-fold">
      <Button variant="quiet" size="small" type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {open ? 'Hide' : 'Show'} its sub-projects<span className="visually-hidden"> of {parent.name}</span>
      </Button>
      {open && (
        <ul className="plain">
          {subs.map((c) => (
            <li key={c.id}>
              <a href={`#/projects/${c.id}`}>{c.name}</a> <StatusLabel meaning={projectMeaning(c.status)} />
              {c.archived && <span className="meta"> (archived)</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The columns of the current projects, or of one History table: there the state's own columns take the State column's place. */
function rowColumns(showManager: boolean, history?: 'deferred' | 'closed', children: ReadonlyMap<string, Row[]> = new Map()): Column<Row>[] {
  const cols: Column<Row>[] = [
    {
      key: 'project', header: 'Project', sortValue: (p) => p.name.toLowerCase(),
      cell: (p) => (
        <>
          <a href={`#/projects/${p.id}`}>{p.name}</a>
          {p.archived && <span className="meta"> (archived)</span>}
          {p.isParent && <span className="row-note"> Parent of {plural(p.subProjectCount ?? 0, 'sub-project')}</span>}
          {p.parent && <span className="row-note"> Sub-project of {p.parent.name}</span>}
          <span className="row-note"> {p.access ? accessLabel(p.access) : `You: ${p.myRoles.map(roleLabel).join(', ')}`}</span>
          {p.myOpenTasks > 0 && <span className="row-note"> · Your open tasks: {p.myOpenTasks}</span>}
          {p.isParent && <SubProjectFold parent={p} subs={children.get(p.id) ?? []} />}
        </>
      ),
    },
    { key: 'state', header: 'State', sortValue: (p) => STATES.indexOf(p.status), cell: (p) => <StatusLabel meaning={projectMeaning(p.status)} /> },
    { key: 'department', header: 'Owning department', sortValue: (p) => p.owningDepartment.toLowerCase(), cell: (p) => p.owningDepartment },
    { key: 'stage', header: 'Stage', cell: (p) => stageText(p) },
    {
      key: 'progress', header: 'Progress', sortValue: (p) => (p.measures?.completion.state === 'measurable' ? p.measures.completion.percent : -1),
      cell: (p) => (p.measures ? <ProgressBar completion={p.measures.completion} /> : <span className="row-note">Not shown</span>),
    },
    {
      key: 'attention', header: 'Needs attention', sortValue: (p) => flagsFor(p).length,
      cell: (p) => {
        const flags = flagsFor(p);
        return flags.length === 0 ? <span className="row-note">Nothing</span> : <ul className="flag-list">{flags.map((f) => <li key={f}>{f}</li>)}</ul>;
      },
    },
  ];
  if (history) cols.splice(1, 1, ...HISTORY_COLUMNS[history]);
  if (showManager) cols.push({ key: 'manager', header: 'Project Manager', sortValue: (p) => (p.manager ?? '').toLowerCase(), cell: (p) => p.manager ?? 'None yet' });
  return cols;
}

/** The current projects as compact cards, for narrow screens (spec 7.6): name, state, progress and one attention line. */
function ProjectCards({ caption, rows, subs, showOnTime }: { caption: string; rows: Row[]; subs: ReadonlyMap<string, Row[]>; showOnTime: boolean }) {
  return (
    <ul role="list" className="plain project-cards" aria-label={caption}>
      {rows.map((p) => {
        const line = attentionLine(flagsFor(p));
        return (
          <li key={p.id} className="project-card">
            <div className="project-card-head">
              <a className="project-card-name" href={`#/projects/${p.id}`}>{p.name}</a>
              {p.archived && <span className="meta"> (archived)</span>}
              <StatusLabel meaning={projectMeaning(p.status)} />
            </div>
            {p.measures ? <ProgressBar completion={p.measures.completion} /> : <span className="row-note">Not shown</span>}
            {showOnTime && <span className="row-note">On time: {p.onTime ? onTimeLabel(p.onTime) : 'Not shown'}</span>}
            {line && <span className="project-card-attention">{line}</span>}
            {p.isParent && <SubProjectFold parent={p} subs={subs.get(p.id) ?? []} />}
          </li>
        );
      })}
    </ul>
  );
}

function flagsFor(p: Row): string[] {
  const flags = attentionFlags(p.measures?.flags);
  if (p.missingAccountability && !p.measures?.flags.missingRole) flags.push('Missing a required role');
  if (p.onHold) flags.push('A member is On Hold: investigation needed');
  return flags;
}

/** The project list (spec 7.4, D138): a count by state as filters, the current projects, then History (Deferred and Closed), a new-project form, and for administrators every project's role holders. */
export function Projects({ isAdmin, outside = false, history, hash = '#/projects' }: { isAdmin: boolean; /** An external partner creates no project (spec 4.2). */ outside?: boolean; history: { archived: boolean } | null; hash?: string }) {
  const query = parseRoute(hash).query.toString();
  const filter = useMemo(() => projectsFilter(new URLSearchParams(query)), [query]);
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [all, setAll] = useState<AdminProjectRow[] | null>(null);
  const [measures, setMeasures] = useState<Map<string, PersonalProject>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  // "New project" only when the server would accept one now (D166 item 13); hidden until the list says so.
  const [mayCreate, setMayCreate] = useState(false);
  const [state, setState] = useState<ProjectStatus | null>(filter.status ?? null);
  // A new address sets the state filter again (`status=`).
  useEffect(() => setState(filter.status ?? null), [filter.status]);
  const [archived, setArchived] = useState(false);
  const historyBox = useRef<HTMLDivElement>(null);
  const goLive = useGoLiveSummary(isAdmin);

  useEffect(() => {
    api.get<{ projects: ProjectSummary[]; all?: AdminProjectRow[]; mayCreateProject?: boolean }>('/projects').then(
      (r) => {
        setProjects(r.projects);
        setAll(r.all ?? null);
        setMayCreate(r.mayCreateProject === true);
      },
      (e: Error) => setError(e.message),
    );
    // Progress and what needs attention come from the personal dashboard; the table still works without them.
    api.get<PersonalDashboard>('/dashboard/me?includeArchived=1&showCompleted=0').then(
      (d) => setMeasures(new Map(d.projects.map((p) => [p.id, p] as const))),
      () => undefined,
    );
  }, []);

  // A link to History shows every state, with archived projects when it counted some, and goes there once loaded.
  const toHistory = history !== null;
  const withArchived = history?.archived ?? false;
  const loaded = projects !== null;
  const historyDue = useRef(false);
  useEffect(() => {
    historyDue.current = toHistory && loaded;
    if (!historyDue.current) return;
    setState(null);
    if (withArchived) setArchived(true);
  }, [toHistory, withArchived, loaded]);
  // Only once every state is drawn: a tile pressed earlier may have hidden History.
  useEffect(() => {
    if (!historyDue.current || state !== null || (withArchived && !archived)) return;
    historyDue.current = false;
    historyBox.current?.scrollIntoView();
    historyBox.current?.focus({ preventScroll: true });
  });
  // What arrives later moves the page; whoever is still at History stays there.
  useEffect(() => {
    if (toHistory && historyBox.current && document.activeElement === historyBox.current) historyBox.current.scrollIntoView();
  }, [toHistory, measures]);

  const managers = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of all ?? []) {
      const names = p.roleHolders.filter((h) => h.role === 'pm').map((h) => h.displayName);
      if (names.length > 0) m.set(p.id, names.join(', '));
    }
    return m;
  }, [all]);

  const rows: Row[] = useMemo(
    () => (projects ?? []).map((p) => ({ ...p, measures: measures.get(p.id)?.header, onTime: measures.get(p.id)?.expanded?.onTime, manager: managers.get(p.id) ?? null })),
    [projects, measures, managers],
  );
  const live = rows.filter((p) => !p.archived);
  const counts = (s: ProjectStatus) => live.filter((p) => p.status === s).length;
  // Sub-projects whose parent is listed fold under it; the rest stand on their own (D144).
  const family = useMemo(() => foldSubProjects(rows), [rows]);
  const grouped = groupProjects(family.top, state, archived);
  // `sort=onTime` (Home's On time tile): the current projects, lowest on-time completion first.
  const byOnTime = filter.sort === 'onTime';
  const shown = byOnTime && grouped.current ? { ...grouped, current: [...grouped.current].sort((a, b) => onTimeValue(a) - onTimeValue(b) || a.name.localeCompare(b.name)) } : grouped;
  const archivedCount = rows.length - live.length;
  const columns = useMemo(() => {
    const showManager = isAdmin && all !== null;
    const c = family.children;
    const current = rowColumns(showManager, undefined, c);
    if (byOnTime) current.splice(2, 0, ON_TIME_COLUMN);
    return { current, deferred: rowColumns(showManager, 'deferred', c), closed: rowColumns(showManager, 'closed', c) };
  }, [isAdmin, all, family, byOnTime]);

  return (
    <main className="page">
      <PageHeader
        title="Projects"
        intro="The projects you are in, by state."
        action={
          !showNewProject(outside, mayCreate) ? undefined : (
            <Button variant="main" onClick={() => setCreating((c) => !c)} aria-expanded={creating}>
              {creating ? 'Close' : 'New project'}
            </Button>
          )
        }
      />
      {goLive && (
        <p className="golive-banner">
          <strong>{bannerText(goLive.done, goLive.total)}</strong> <a href="#/go-live">Open the go-live checklist</a>
        </p>
      )}
      {creating && <NewProject onCreated={(p) => go(`#/projects/${p.id}`)} />}
      {error && <Notice tone="error">{error}</Notice>}
      <FilterChip chip={projectsChip(filter)} />
      {filter.has ? <BehindThisNumber filter={filter} /> : (
      <>
      <div className="stat-grid" role="group" aria-label="Show projects in one state">
        {stateTiles(STATES, counts).map((t) => (
          // The label says the state, so only its symbol sits beside the label: the word is not said twice.
          <StatTile key={t.state} label={t.label} value={t.value} meaning={t.state} word="" pressed={state === t.state} onPress={() => setState(state === t.state ? null : t.state)} />
        ))}
      </div>
      <div className="table-filters">
        {state && <Button variant="quiet" type="button" onClick={() => setState(null)}>Show every state</Button>}
        {archivedCount > 0 && (
          <label className="check">
            <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} /> Include archived ({archivedCount})
          </label>
        )}
      </div>
      {shown.current && (() => {
        const caption = state ? `Your ${STATUS_LABEL[state].toLowerCase()} projects` : 'Current projects';
        const table = (
          <DataTable
            caption={caption}
            columns={columns.current}
            rows={shown.current}
            rowKey={(p) => p.id}
            loading={projects === null && !error}
            empty={
              rows.length === 0
                ? 'You are not in any project yet. Create one, or accept an invitation from its Project Manager, Owner or a Sponsor.'
                : state
                  ? 'No projects match this filter.'
                  : 'None of your projects is current.'
            }
          />
        );
        // With nothing to list the table says so at every width. Otherwise both are rendered and the stylesheet shows
        // one (the other is display:none, so a screen reader meets only the one on screen): cards below 700 px.
        if (projects === null || shown.current.length === 0) return table;
        return (
          <>
            <div className="projects-wide">{table}</div>
            <div className="projects-narrow"><ProjectCards caption={caption} rows={shown.current} subs={family.children} showOnTime={byOnTime} /></div>
          </>
        );
      })()}
      {(shown.deferred || shown.closed) && (
        <div ref={historyBox} className="project-history" role="group" aria-label="History" tabIndex={-1}>
          <Box title="History">
            {/* An empty table is one line, not a header with nothing under it (U17). */}
            {projects !== null && (shown.deferred?.length ?? 0) === 0 && (shown.closed?.length ?? 0) === 0 ? (
              <Empty>No deferred or closed projects.</Empty>
            ) : (
              <>
                {shown.deferred && (projects === null || shown.deferred.length > 0) && <DataTable caption="Deferred" columns={columns.deferred} rows={shown.deferred} rowKey={(p) => p.id} loading={projects === null && !error} empty="No deferred projects." />}
                {shown.closed && (projects === null || shown.closed.length > 0) && <DataTable caption="Closed" columns={columns.closed} rows={shown.closed} rowKey={(p) => p.id} loading={projects === null && !error} empty="No closed projects." />}
                {projects !== null && shown.deferred && shown.deferred.length === 0 && <p className="meta">No deferred projects.</p>}
                {projects !== null && shown.closed && shown.closed.length === 0 && <p className="meta">No closed projects.</p>}
              </>
            )}
          </Box>
        </div>
      )}
      </>
      )}
      {isAdmin && all && !filter.has && <AllProjects all={all} />}
    </main>
  );
}

type Behind = { has: string; total: number; rows: { id: string; name: string; status: ProjectStatus; count: number }[]; computedAt: string };
type BehindRow = Behind['rows'][number];

/**
 * The projects behind a Home number (11a.5 spec 7): a line with the total, then each project with its count in
 * "Behind this number". The server counts them from the same measures as the tile, so the column adds up to it.
 */
function BehindThisNumber({ filter }: { filter: ProjectsFilter }) {
  const q = behindQuery(filter);
  const [data, setData] = useState<Behind | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!q) return;
    let stale = false;
    setData(null);
    setError(null);
    api.get<Behind>(`/dashboard/home/projects?${q}`).then(
      (r) => !stale && setData(r),
      (e: unknown) => !stale && setError(e instanceof ApiError ? e.message : 'These projects could not be loaded. Try again.'),
    );
    return () => {
      stale = true;
    };
  }, [q]);
  const columns: Column<BehindRow>[] = [
    { key: 'project', header: 'Project', sortValue: (r) => r.name.toLowerCase(), cell: (r) => <a href={`#/projects/${r.id}`}>{r.name}</a> },
    { key: 'state', header: 'State', sortValue: (r) => STATES.indexOf(r.status), cell: (r) => <StatusLabel meaning={projectMeaning(r.status)} /> },
    { key: 'count', header: 'Behind this number', sortValue: (r) => r.count, cell: (r) => behindCell(filter, r.count) },
  ];
  return (
    <section aria-label="Projects behind this number">
      {error && <Notice tone="error">{error}</Notice>}
      {data && <p className="lede">{behindLine(filter, data.rows.length, data.total)} <span className="meta">· {updatedLabel(data.computedAt)}</span></p>}
      <DataTable caption="Projects behind this number" columns={columns} rows={data?.rows ?? []} rowKey={(r) => r.id} loading={!data && !error} empty="No project has anything to count here." />
    </section>
  );
}

const allColumns: Column<AdminProjectRow>[] = [
  { key: 'project', header: 'Project', sortValue: (p) => p.name.toLowerCase(), cell: (p) => <a href={`#/projects/${p.id}/people`}>{p.name}</a> },
  { key: 'state', header: 'State', sortValue: (p) => p.status, cell: (p) => <StatusLabel meaning={projectMeaning(p.status)} /> },
  { key: 'department', header: 'Department', sortValue: (p) => p.owningDepartment.toLowerCase(), cell: (p) => p.owningDepartment },
  {
    key: 'holders',
    header: 'Role holders',
    wide: true,
    sortValue: (p) => p.roleHolders.length,
    // A count first (U17); the names are one step away, in the row.
    cell: (p) =>
      p.roleHolders.length === 0 ? (
        'None yet'
      ) : (
        <details className="row-more">
          <summary>
            {roleSummary(p.roleHolders)}<span className="visually-hidden">: show who, in {p.name}</span>
          </summary>
          <ul className="plain">
            {p.roleHolders.map((h, i) => (
              <li key={i}>
                <PersonName person={h} /> <span className="meta">({roleLabel(h.role)})</span>
              </li>
            ))}
          </ul>
        </details>
      ),
  },
];

/** Every project and its role holders, for the Administrator (U17): filtered by state, searched by name or department. */
function AllProjects({ all }: { all: AdminProjectRow[] }) {
  const [state, setState] = useState<ProjectStatus | ''>('');
  const [search, setSearch] = useState('');
  const rows = all.filter((p) => (state === '' || p.status === state) && matchesSearch(p, search));
  return (
    <Box title="All projects">
      <p className="meta">As an administrator you manage Owner, Sponsor and Project Manager appointments. You see a project&apos;s notes only if you hold a role in it.</p>
      <div className="table-filters" role="search" aria-label="Find a project">
        <label>
          Search
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Project or department" />
        </label>
        <label>
          State
          <select value={state} onChange={(e) => setState(e.target.value as ProjectStatus | '')}>
            <option value="">Every state</option>
            {(['draft', 'planned', 'active', 'deferred', 'closed'] as const).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
          </select>
        </label>
        <p className="meta" role="status">{rows.length === all.length ? `${all.length} projects` : `${rows.length} of ${all.length} projects`}</p>
      </div>
      <DataTable
        caption="Every project and its role holders"
        captionHidden
        columns={allColumns}
        rows={rows}
        rowKey={(p) => p.id}
        empty={all.length === 0 ? 'No projects yet. Add a department and an eligible email domain, then create the first project.' : 'No project matches this search.'}
      />
    </Box>
  );
}

function NewProject({ onCreated }: { onCreated: (p: Project) => void }) {
  const [departments, setDepartments] = useState<Department[]>([]);
  const [name, setName] = useState('');
  const [purpose, setPurpose] = useState('');
  const [owning, setOwning] = useState('');
  const [contributing, setContributing] = useState<string[]>([]);
  const [plannedEnd, setPlannedEnd] = useState('');
  const [templates, setTemplates] = useState<StageTemplate[]>([]);
  const [templateId, setTemplateId] = useState('');
  const [isParent, setIsParent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const contract = useContractStep();
  const [madeId, setMadeId] = useState<string | null>(null);

  useEffect(() => {
    api.get<{ departments: Department[] }>('/departments').then((r) => setDepartments(r.departments), () => setDepartments([]));
    api.get<{ templates: StageTemplate[] }>('/stage-templates').then(
      (r) => {
        setTemplates(r.templates);
        setTemplateId((cur) => cur || (r.templates.find((t) => t.name === 'General') ?? r.templates[0])?.id || '');
      },
      () => setTemplates([]),
    );
  }, []);
  const chosen = templates.find((t) => t.id === templateId);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ project: Project }>('/projects', {
        name,
        purpose,
        owningDepartmentId: owning,
        contributingDepartmentIds: contributing,
        plannedEnd: plannedEnd || null,
        ...(templateId ? { stageTemplateId: templateId } : {}),
        ...(isParent ? { isParent: true } : {}),
        ...(isParent ? {} : contract.body),
      });
      projectsChanged();
      const warning = isParent ? null : await contract.after(r.project.id);
      if (warning) {
        // The project exists; stay here so it is not created twice, and say what did not happen.
        setMadeId(r.project.id);
        setError(warning);
      } else onCreated(r.project);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'The project was not created. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Box label="New project">
      <form className="stack" onSubmit={submit}>
        <label>
          Name
          <input required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          Purpose
          <textarea required rows={3} maxLength={4000} value={purpose} onChange={(e) => setPurpose(e.target.value)} />
        </label>
        <label>
          Owning department
          <select required value={owning} onChange={(e) => setOwning(e.target.value)}>
            <option value="">Choose a department</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        {departments.length > 1 && (
          <fieldset>
            <legend>Contributing departments (optional)</legend>
            {departments
              .filter((d) => d.id !== owning)
              .map((d) => (
                <label key={d.id} className="check">
                  <input
                    type="checkbox"
                    checked={contributing.includes(d.id)}
                    onChange={(e) => setContributing((c) => (e.target.checked ? [...c, d.id] : c.filter((x) => x !== d.id)))}
                  />{' '}
                  {d.name}
                </label>
              ))}
          </fieldset>
        )}
        {templates.length > 0 && (
          <div>
            <label>
              Type of project
              <select required value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
            </label>
            {chosen && (
              <div className="template-preview" aria-live="polite">
                <p className="meta">{chosen.description ? `${chosen.description} ` : ''}It starts in {chosen.stages[0]?.name}. Stages, in order:</p>
                <StageList stages={chosen.stages} />
              </div>
            )}
            <NewProjectLessons typeId={templateId} typeName={chosen?.name} />
          </div>
        )}
        <DateField label="Planned end (optional)" value={plannedEnd} onChange={(e) => setPlannedEnd(e.target.value)} />
        <div>
          <label className="check">
            <input type="checkbox" checked={isParent} onChange={(e) => setIsParent(e.target.checked)} /> Parent of sub-projects
          </label>
          <p className="hint">
            For work that repeats the same checklist across many teams, such as programmes or branches. The work happens in its sub-projects; it shares its leadership and items with each. This cannot be changed later.
          </p>
        </div>
        {!isParent && <ContractStep step={contract} />}
        {departments.length === 0 && <Notice tone="warning" live={false}>No departments yet. An administrator adds them under Departments.</Notice>}
        {error && <Notice tone="error">{error}</Notice>}
        {madeId && <p><a href={`#/projects/${madeId}`}>Open the new project</a></p>}
        {!isParent && <p><strong>Importing tasks.</strong> {IMPORT_NOTICE_NEW}</p>}
        <Button variant="main" type="submit" disabled={busy || madeId !== null}>Create project</Button>
        <p className="meta">
          {isParent
            ? 'You become its Project Manager. It starts as a Draft; appoint an Owner or Sponsor before making it Planned, then create its sub-projects.'
            : 'You become its Project Manager. It starts as a Draft; appoint an Owner or Sponsor and a Member before making it Planned.'}
        </p>
      </form>
    </Box>
  );
}
