import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { ApiError, api, type Project } from '../api.ts';
import { go } from '../App.tsx';
import { formatWhen } from '../format.ts';
import { STATUS_LABEL } from '../projects.ts';
import { DataTable, type Column } from '../ui/DataTable.tsx';
import { StatusLabel } from '../ui/StatusLabel.tsx';
import { projectMeaning } from '../ui/meanings.ts';
import { projectsChanged } from '../ui/menu.ts';
import {
  SORT_FIELDS, SORT_LABEL, type SortDir, type SortField, type SubProjectFigures, type ViewState,
  gridAddress, leadText, standInText, parseGridQuery, progressShown, viewQuery,
} from '../ui/parentGrid.ts';
import { ContractStep, useContractStep } from './ContractStep.tsx';
import { ExportControls } from './ProjectOutputs.tsx';
import { useOutputPolicy } from './ProjectOutputSettings.tsx';
import { Box } from '../ui/Box.tsx';
import { Button, ButtonLink } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { StatusRegion } from '../ui/StatusRegion.tsx';

const errText = (e: unknown, fallback = 'That did not work. Try again.') => (e instanceof ApiError ? e.message : fallback);

/** The page and sort of the grid or the sub-projects table, read from the address and kept up to date with it. */
export function useViewState(): ViewState {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const on = () => setHash(window.location.hash);
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return parseGridQuery(hash);
}

/** "Sort by" and its direction: each choice opens the first page in that order (the address keeps it). */
export function SortControls({ projectId, tab, state }: { projectId: string; tab: 'grid' | 'sub-projects'; state: ViewState }) {
  const to = (sort: SortField, dir?: SortDir) => go(gridAddress(projectId, tab, { page: 1, sort, dir: dir ?? parseGridQuery(`?sort=${sort}`).dir }));
  return (
    <div className="table-filters">
      <label>
        Sort sub-projects by
        <select value={state.sort} onChange={(e) => to(e.target.value as SortField)}>
          {SORT_FIELDS.map((f) => <option key={f} value={f}>{SORT_LABEL[f]}</option>)}
        </select>
      </label>
      <label>
        Direction
        <select value={state.dir} onChange={(e) => to(state.sort, e.target.value as SortDir)}>
          <option value="desc">{state.sort === 'name' ? 'Z to A' : 'Highest or latest first'}</option>
          <option value="asc">{state.sort === 'name' ? 'A to Z' : 'Lowest or earliest first'}</option>
        </select>
      </label>
    </div>
  );
}

/** Page buttons: Previous, the page and the count, Next. Each is a link, so the address says which page is shown. */
export function Pager({ projectId, tab, state, page, pages, label }: { projectId: string; tab: 'grid' | 'sub-projects'; state: ViewState; page: number; pages: number; label: string }) {
  if (pages <= 1) return null;
  const at = (n: number) => gridAddress(projectId, tab, { ...state, page: n });
  return (
    <nav className="actions" aria-label={label}>
      {page > 1 ? <ButtonLink href={at(page - 1)}>Previous page</ButtonLink> : <span className="meta">First page</span>}
      <span aria-current="page">Page {page} of {pages}</span>
      {page < pages ? <ButtonLink href={at(page + 1)}>Next page</ButtonLink> : <span className="meta">Last page</span>}
    </nav>
  );
}

/** Progress as shown, with the words a screen reader says ("—" means no shared item yet). */
export function Progress({ value }: { value: number | null }) {
  const p = progressShown(value);
  return (
    <>
      <span aria-hidden="true">{p.text}</span>
      <span className="visually-hidden">{p.spoken}</span>
    </>
  );
}

const activity = (s: SubProjectFigures) => (s.lastActivity ? formatWhen(s.lastActivity) : 'None yet');

export type SubProjectRow = SubProjectFigures & { lead: { userId: string; displayName: string; marked: boolean } | null; vacancy: boolean };
interface SubProjectsView { subProjects: SubProjectRow[]; page: number; pages: number; apart: SubProjectRow[] }

/**
 * The parent's Sub-projects tab (spec §8): the open sub-projects in a sorted, paged table with their lead (or who stands
 * in), state and figures; the Deferred and Closed ones in their own table below, not counted as late. The parent's
 * Project Manager creates sub-projects here and marks each one's lead.
 */
export function SubProjects({ project }: { project: Project }) {
  const state = useViewState();
  const [view, setView] = useState<SubProjectsView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [leading, setLeading] = useState<string | null>(null);
  const { policy } = useOutputPolicy(project.id);
  const isPm = project.myRoles.includes('pm');
  const mayCreate = isPm && (project.status === 'planned' || project.status === 'active');
  const query = viewQuery(state);

  const load = useCallback(() => {
    api.get<SubProjectsView>(`/projects/${project.id}/sub-projects?${query}`).then(
      (v) => {
        setView(v);
        setError(null);
      },
      (e) => setError(errText(e, 'The sub-projects could not be read. Try again.')),
    );
  }, [project.id, query]);
  useEffect(load, [load]);

  const columns = (withLead: boolean): Column<SubProjectRow>[] => [
    { key: 'name', header: 'Sub-project', cell: (s) => <a href={`#/projects/${s.id}`}>{s.name}</a> },
    {
      key: 'lead', header: 'Lead', wide: withLead,
      cell: (s) => (
        <div className="work-details">
          {s.vacancy ? (
            <>
              <StatusLabel meaning="attention" word="No lead" />
              {standInText(s) && <span className="hint">{standInText(s)}</span>}
            </>
          ) : <span>{leadText(s)}</span>}
          {withLead && isPm && leading !== s.id && (
            <Button type="button" variant="quiet" size="small" onClick={() => setLeading(s.id)}>
              {s.vacancy ? 'Mark a lead' : 'Change lead'}<span className="visually-hidden"> of {s.name}</span>
            </Button>
          )}
          {leading === s.id && (
            <LeadForm
              parentId={project.id}
              sub={s}
              onDone={(m) => {
                setLeading(null);
                setNotice(m);
                load();
              }}
              onCancel={() => setLeading(null)}
            />
          )}
        </div>
      ),
    },
    { key: 'state', header: 'State', cell: (s) => <StatusLabel meaning={projectMeaning(s.state)} word={STATUS_LABEL[s.state]} /> },
    { key: 'progress', header: 'Progress (shared items)', cell: (s) => <Progress value={s.progress} /> },
    { key: 'overdue', header: 'Overdue (all items)', cell: (s) => String(s.overdue) },
    { key: 'blocked', header: 'Blocked (all items)', cell: (s) => String(s.blocked) },
    { key: 'dueSoon', header: 'Due soon (all items)', cell: (s) => String(s.dueSoon) },
    { key: 'activity', header: 'Last activity (UTC+8)', cell: (s) => activity(s) },
  ];

  return (
    <section aria-labelledby="subprojects-heading">
      <div className="row">
        <h2 id="subprojects-heading">Sub-projects</h2>
        {mayCreate && (
          <Button variant="main" aria-expanded={creating} onClick={() => setCreating((c) => !c)}>
            {creating ? 'Close' : 'New sub-project'}
          </Button>
        )}
      </div>
      <p className="meta">
        Progress counts the shared items only. Overdue, blocked and due soon count every item of a sub-project: the shared ones and its own.
      </p>
      {creating && (
        <NewSubProject
          parentId={project.id}
          onCreated={(name, warning) => {
            setCreating(false);
            setNotice(`"${name}" was created as a Draft. It is listed below: open it to invite its people.${warning ? ` ${warning}` : ''}`);
            projectsChanged();
            load();
          }}
        />
      )}
      <StatusRegion>{notice && <Notice tone="success" live={false}>{notice}</Notice>}</StatusRegion>
      {error && <Notice tone="error">{error}</Notice>}
      <SortControls projectId={project.id} tab="sub-projects" state={state} />
      <DataTable
        caption={view ? `Open sub-projects, page ${view.page} of ${view.pages}` : 'Open sub-projects'}
        columns={columns(true)}
        rows={view?.subProjects ?? []}
        rowKey={(s) => s.id}
        loading={!view && !error}
        empty={mayCreate ? 'No open sub-projects yet. Create the first one with New sub-project.' : 'No open sub-projects.'}
      />
      {view && <Pager projectId={project.id} tab="sub-projects" state={state} page={view.page} pages={view.pages} label="Pages of sub-projects" />}
      {view && view.apart.length > 0 && (
        <section aria-labelledby="apart-heading">
          <h3 id="apart-heading">Deferred and closed</h3>
          <p className="meta">These are shown apart and are not counted as late.</p>
          <DataTable caption="Deferred and closed sub-projects" columns={columns(false)} rows={view.apart} rowKey={(s) => s.id} empty="None." />
        </section>
      )}
      <section aria-labelledby="subprojects-export-heading">
        <h3 id="subprojects-export-heading">Export</h3>
        <p className="meta">Exports never include evidence content, notes or the titles of a sub-project&apos;s own items.</p>
        <ExportControls projectId={project.id} kind="sub-projects" policy={policy} onSaved={setNotice} />
        <ExportControls projectId={project.id} kind="status" policy={policy} onSaved={setNotice} />
      </section>
    </section>
  );
}

/** A new sub-project: its name (unique among this parent's, ignoring case) and, optionally, its own purpose. */
function NewSubProject({ parentId, onCreated }: { parentId: string; onCreated: (name: string, warning?: string) => void }) {
  const [name, setName] = useState('');
  const [purpose, setPurpose] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const contract = useContractStep(parentId);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ id: string }>(`/projects/${parentId}/sub-projects`, { name, ...(purpose.trim() ? { purpose } : {}), ...contract.body });
      const warning = await contract.after(r.id);
      onCreated(name.trim(), warning ?? undefined);
    } catch (err) {
      setError(errText(err, 'The sub-project was not created. Try again.'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Box label="New sub-project">
      <form className="stack" onSubmit={submit}>
        <label>
          Name
          <input required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
          <span className="hint">For example a programme or a branch. No two sub-projects of this parent may share a name.</span>
        </label>
        <label>
          Purpose (optional)
          <textarea rows={2} maxLength={4000} value={purpose} onChange={(e) => setPurpose(e.target.value)} />
          <span className="hint">Left empty, it takes the parent&apos;s purpose.</span>
        </label>
        <ContractStep step={contract} />
        {error && <Notice tone="error">{error}</Notice>}
        <Button type="submit" variant="main" disabled={busy}>Create sub-project</Button>
        <p className="meta">
          It starts as a Draft with this project&apos;s Owner, Sponsor, Project Manager and Deputies, its stages, holidays and settings, and every shared item once it is Planned.
        </p>
      </form>
    </Box>
  );
}

/** The parent's Project Manager marks one of the sub-project's own Active Deputies as its lead, or clears the mark. */
function LeadForm({ parentId, sub, onDone, onCancel }: { parentId: string; sub: SubProjectRow; onDone: (message: string) => void; onCancel: () => void }) {
  const [deputies, setDeputies] = useState<Array<{ id: string; displayName: string }> | null>(null);
  const [chosen, setChosen] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.get<{ project: Project }>(`/projects/${sub.id}`).then(
      (r) => {
        const own = r.project.memberships.filter((m) => m.role === 'deputy_pm' && !m.fromParent && m.state === 'active');
        setDeputies(own.map((m) => ({ id: m.id, displayName: m.displayName })));
        setChosen(own.find((m) => m.isLead)?.id ?? '');
      },
      (e) => setError(errText(e)),
    );
  }, [sub.id]);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api.post(`/projects/${parentId}/sub-projects/${sub.id}/lead`, { membershipId: chosen || null });
      onDone(chosen ? `The lead of ${sub.name} is marked.` : `${sub.name} has no lead marked: you stand in as its lead.`);
    } catch (err) {
      setError(errText(err));
    }
  }
  return (
    <form className="inline-form stack" onSubmit={submit} aria-label={`Lead of ${sub.name}`}>
      {deputies === null && !error && <p className="loading">Loading</p>}
      {deputies && deputies.length === 0 && <p className="meta">{sub.name} has no Deputy Project Manager of its own yet. Invite one there first.</p>}
      {deputies && deputies.length > 0 && (
        <label>
          Lead
          <select value={chosen} onChange={(e) => setChosen(e.target.value)}>
            <option value="">No lead (you stand in)</option>
            {deputies.map((d) => <option key={d.id} value={d.id}>{d.displayName}</option>)}
          </select>
        </label>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      <div className="decision">
        {deputies && deputies.length > 0 && <Button type="submit" variant="main">Save lead</Button>}
        <Button type="button" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
