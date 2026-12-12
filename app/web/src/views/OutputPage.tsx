import { type FormEvent, type ReactNode, useCallback, useEffect, useId, useRef, useState } from 'react';
import { ApiError, api } from '../api.ts';
import { formatDay, formatWhen } from '../format.ts';
import { OUTPUT_EVENT_TEXT } from '../history.ts';
import {
  type AffectedPerson, APPROVAL_NOTICE, FILE_ACTION_LABEL, type FileAction, type OpenRefusal, type OutputDetail, type OutputSummary, type OutputVersion, audiencePreviewText,
  checkLabel, fileAccess, filingLabel, formatLabel, mayAskApproval, mayFile, openRefusal, originLabel, outputMeaning, outputStatusLabel, versionMeaning, versionStatusLabel,
  SHARING_DONE, SHARING_UPDATING, sharingPollDelay, sharingRetryingLabel,
} from '../outputs.ts';
import type { ProjectRole, ProjectStatus } from '../projects.ts';
import { sizeLabel } from '../storage.ts';
import { ChangeRequestPanel, useRequests } from './ChangeRequest.tsx';
import { useReportTypes, useReturnFocus } from './ProjectOutputSettings.tsx';
import { ReportSecret } from './ReportSecret.tsx';
import { DataTable, type Column } from '../ui/DataTable.tsx';
import { StatusLabel } from '../ui/StatusLabel.tsx';
import { PersonList, PersonName } from '../ui/PersonName.tsx';
import { personSpokenName } from '../person.ts';
import { SharingNotice } from '../ui/SharingNotice.tsx';
import { Box } from '../ui/Box.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { StatusRegion } from '../ui/StatusRegion.tsx';
import { DateField } from '../ui/DateField.tsx';

/** The project's current people and departments, for contributors and audiences. */
export interface ProjectPeople {
  people: Array<{ userId: string; displayName: string; outside?: boolean; outsideDomain?: string | null }>;
  departments: Array<{ id: string; name: string }>;
}

const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'That did not work. Try again.');
const OPEN: readonly ProjectStatus[] = ['draft', 'planned', 'active'];
/** A short, readable approval reference: the end of the change request's id (the full id is its tooltip). */
const shortRef = (id: string) => id.replace(/-/g, '').slice(-8).toUpperCase();
const dayText = (day: string | null) => (day ? formatDay(`${day}T00:00:00+08:00`) : 'Not issued yet');

/** One output: summary first, then actions by role, versions, contributors, audience and history (spec 12). */
export function OutputPage({ projectId, outputId, roles, status, people }: {
  projectId: string; outputId: string; roles: ProjectRole[]; status: ProjectStatus; people: ProjectPeople;
}) {
  const [output, setOutput] = useState<OutputDetail | null>(null);
  const [gone, setGone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [mode, setMode] = useState<null | 'register' | 'edit' | 'decline' | 'withdraw' | 'delete' | 'version' | 'accept' | 'review-clear' | 'review-withdraw'>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const remember = useReturnFocus(mode !== null, heading);
  const openMode = (m: NonNullable<typeof mode>) => {
    remember();
    setMode(m);
  };
  const { requests, reload: reloadRequests } = useRequests(projectId);
  const pmOrDeputy = roles.some((r) => r === 'pm' || r === 'deputy_pm');
  const manages = pmOrDeputy && OPEN.includes(status);
  const mayRequestApproval = pmOrDeputy && (status === 'planned' || status === 'active');

  /** Loads the output; true when it was read. A quiet load (the sharing poll) does not show a failure to reach the server. */
  const load = useCallback(async (quiet = false): Promise<boolean> => {
    let ok = false;
    try {
      setOutput(await api.get<OutputDetail>(`/projects/${projectId}/outputs/${outputId}`));
      setGone(null);
      ok = true;
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) setGone('This output was not found, or you cannot read it.');
      else if (!quiet) setError(errText(e));
    }
    reloadRequests();
    return ok;
  }, [projectId, outputId, reloadRequests]);
  useEffect(() => void load(), [load]);
  // While sharing in SharePoint is being updated, look again every few seconds (less often while it waits to try again),
  // so the page shows the work running and then finished rather than appearing stuck.
  const sharingUpdate = output?.sharingUpdate;
  const [sharingDone, setSharingDone] = useState(false);
  const sharingWasPending = useRef(false);
  // Looks that failed in a row: the next look waits longer (backoff) rather than the poll stopping for good.
  const [pollFailures, setPollFailures] = useState(0);
  useEffect(() => {
    if (!sharingUpdate) {
      if (sharingWasPending.current) setSharingDone(true);
      sharingWasPending.current = false;
      return undefined;
    }
    sharingWasPending.current = true;
    setSharingDone(false);
    const timer = window.setTimeout(() => {
      // A failed look counts towards a longer wait; a good one starts again from the usual wait.
      void load(true).then((ok) => setPollFailures((n) => (ok ? 0 : n + 1)));
    }, sharingPollDelay(sharingUpdate.state, pollFailures));
    return () => window.clearTimeout(timer);
  }, [sharingUpdate, load, pollFailures]);
  const arrived = output !== null;
  useEffect(() => {
    if (arrived) heading.current?.focus();
  }, [arrived]);

  // One change at a time: a second click while a change is being sent does nothing (no second version or entry).
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  /** Runs one change, then reloads; a result the person can no longer read says so rather than failing. */
  const act = useCallback(
    async (work: () => Promise<unknown>, done: string): Promise<boolean> => {
      if (sending.current) return false;
      sending.current = true;
      setBusy(true);
      setError(null);
      setNotice(null);
      try {
        const r = (await work()) as { readable?: boolean; deleted?: boolean } | undefined;
        setMode(null);
        if (r && r.deleted) {
          setGone(`${done} It no longer appears in the register; the Project Manager or a Deputy can restore it from the Outputs tab.`);
          return true;
        }
        if (r && r.readable === false) {
          setGone(`${done} You are not in its audience, so you can no longer read it.`);
          return true;
        }
        setNotice(done);
        await load();
        return true;
      } catch (e) {
        setError(errText(e));
        return false;
      } finally {
        sending.current = false;
        setBusy(false);
      }
    },
    [load],
  );

  const back = <p><a href={`#/projects/${projectId}/outputs`}>All outputs</a></p>;
  if (gone) return <Box label="Output">{back}<p role="status">{gone}</p></Box>;
  if (!output) return error ? <Notice tone="error">{error}</Notice> : <p className="loading">Loading</p>;

  const base = `/projects/${projectId}/outputs/${outputId}`;
  const approvals = requests.filter((r) => r.kind === 'approve_output' && r.status === 'pending' && r.output?.id === outputId);
  const live = output.status === 'submitted' || output.status === 'registered';
  const versionManages = manages && output.status === 'registered';
  const versionColumns: Column<OutputVersion>[] = [
    {
      key: 'version',
      header: 'Version',
      sortValue: (v) => v.no,
      cell: (v) => (
        <span>
          Version {v.no}
          <span className="meta work-parent">{originLabel(v.origin)} · {formatLabel(v.format)} · {sizeLabel(v.sizeBytes)} · <PersonName person={v.createdBy} />, {formatWhen(v.createdAt)}</span>
        </span>
      ),
    },
    { key: 'status', header: 'Status', sortValue: (v) => versionStatusLabel(v.status), cell: (v) => <StatusLabel meaning={versionMeaning(v.status)} word={versionStatusLabel(v.status)} /> },
    { key: 'filing', header: 'Filing', cell: (v) => <VersionFiling v={v} base={base} manages={versionManages} act={act} busy={busy} /> },
    {
      key: 'check',
      header: 'Check',
      cell: (v) => {
        const f = v.filing;
        return (
          <span>
            {fileAccess(f.state).open ? checkLabel(f.checkStatus, f.lastCheckedAt, v.status) : '—'}
            {f.recovery && <span className="hint">{f.recovery}</span>}
            {f.registering && <span className="hint">{f.registering}</span>}
            {f.registerFailed && <StatusLabel meaning="attention" word={f.registerFailed} />}
          </span>
        );
      },
    },
    {
      key: 'actions',
      header: 'Approval and file',
      wide: true,
      cell: (v) => (
        <VersionActions
          v={v}
          base={base}
          manages={versionManages}
          mayRequestApproval={mayRequestApproval && output.status === 'registered' && !approvals.some((r) => r.output?.versionNo === v.no)}
          approvalPending={approvals.some((r) => r.output?.versionNo === v.no)}
          act={act}
          busy={busy}
        />
      ),
    },
  ];

  return (
    <section aria-labelledby="output-heading">
      {back}
      <Box as="div">
      <div className="settings-box-head">
        <h2 id="output-heading" className="box-title" tabIndex={-1} ref={heading}>{output.title}</h2>
        <span className="label-stack">
          <StatusLabel meaning={outputMeaning(output.status)} word={outputStatusLabel(output.status)} />
          {output.reviewLabel && <StatusLabel meaning="review" word={output.reviewLabel} />}
        </span>
      </div>
      <dl className="facts">
        <dt>Report type</dt>
        <dd>
          {output.reportType?.name ?? 'Report type not chosen yet'}
          {output.categories.length > 0 && ` (also ${output.categories.map((c) => c.name).join(', ')})`}
        </dd>
        <dt>Issue date</dt>
        <dd>{dayText(output.issueDate)}</dd>
        <dt>Author</dt>
        <dd><PersonName person={output.author} />{output.aiAssisted && ' · AI-assisted'}</dd>
        <dt>Who may read it</dt>
        <dd>{output.audience.mode === 'restricted' ? 'Restricted' : 'Project-wide'}</dd>
        {output.registeredBy && output.registeredAt && (
          <>
            <dt>Registered</dt>
            <dd><PersonName person={output.registeredBy} />, {formatWhen(output.registeredAt)}</dd>
          </>
        )}
      </dl>
      <StatusRegion>{notice && <Notice tone="success" live={false}>{notice}</Notice>}</StatusRegion>
      {error && <Notice tone="error">{error}</Notice>}

      <div className="actions">
        {output.may.register && <Button type="button" variant="main" onClick={() => openMode('register')}>Register</Button>}
        {output.may.decline && <Button type="button" onClick={() => openMode('decline')}>Decline</Button>}
        {output.may.register && <Button type="button" onClick={() => openMode('accept')}>Add to an existing output</Button>}
        {output.may.update && output.status === 'registered' && <Button type="button" onClick={() => openMode('edit')}>Edit details</Button>}
        {output.may.addVersion && <Button type="button" onClick={() => openMode('version')}>Add a new version</Button>}
        {output.may.review && <Button type="button" onClick={() => openMode('review-clear')}>Clear the access review</Button>}
        {output.may.review && <Button variant="danger" type="button" onClick={() => openMode('review-withdraw')}>Withdraw for the access review</Button>}
        {manages && live && !output.may.review && <Button variant="danger" type="button" onClick={() => openMode('withdraw')}>Withdraw</Button>}
        {manages && <Button variant="danger" type="button" onClick={() => openMode('delete')}>Delete</Button>}
        <ReportSecret projectId={projectId} kind="output" id={outputId} label={`output “${output.title}”`} onReported={() => void load()} />
      </div>

      {(mode === 'register' || mode === 'edit') && (
        <RegisterForm busy={busy} projectId={projectId} output={output} people={people} edit={mode === 'edit'} onCancel={() => setMode(null)}
          onSubmit={(body) => act(() => (mode === 'edit' ? api.put(base, body) : api.post(`${base}/register`, body)), mode === 'edit' ? 'The details were saved.' : 'Registered. It is not filed or approved yet.')} />
      )}
      {mode === 'decline' && <ReasonForm busy={busy} title="Decline this submission" button="Decline" hint="The submitter still sees it, marked Declined. Nothing is deleted." onCancel={() => setMode(null)} onSubmit={(reason) => act(() => api.post(`${base}/decline`, { reason }), 'Declined.')} />}
      {mode === 'withdraw' && <ReasonForm busy={busy} title="Withdraw this output" button="Withdraw" hint="Withdrawn is final. Its files move to the output's own folder, which nobody is given access to. They are not deleted." onCancel={() => setMode(null)} onSubmit={(reason) => act(() => api.post(`${base}/withdraw`, { reason }), 'Withdrawn.')} />}
      {mode === 'delete' && <ReasonForm busy={busy} title="Delete this register entry" button="Delete" hint="The entry leaves the register and search. Its files in storage are never deleted. It can be restored." onCancel={() => setMode(null)} onSubmit={(reason) => act(() => api.post(`${base}/delete`, { reason }), 'Deleted.')} />}
      {mode === 'review-clear' && <ReasonForm busy={busy} title="Clear the access review" button="Clear the review" hint="The output goes back to its audience and is shared with them again." onCancel={() => setMode(null)} onSubmit={(reason) => act(() => api.post(`${base}/review/clear`, { reason }), 'The access review was cleared.')} />}
      {mode === 'review-withdraw' && <ReasonForm busy={busy} title="Withdraw the output" button="Withdraw" hint="Withdrawn is final. Its files stay in storage, shared with nobody." onCancel={() => setMode(null)} onSubmit={(reason) => act(() => api.post(`${base}/review/withdraw`, { reason }), 'Withdrawn.')} />}
      {mode === 'version' && <AddVersionForm busy={busy} base={base} onCancel={() => setMode(null)} act={act} />}
      {mode === 'accept' && <AcceptIntoForm busy={busy} projectId={projectId} outputId={outputId} onCancel={() => setMode(null)} act={act} />}
      </Box>

      <Box labelledBy="output-versions">
        <h3 id="output-versions" className="box-title">Versions</h3>
        <DataTable caption={`Versions of ${output.title}`} columns={versionColumns} rows={output.versions} rowKey={(v) => String(v.no)} empty="No versions." />
      </Box>

      {approvals.length > 0 && (
        <Box labelledBy="output-approvals">
          <h3 id="output-approvals" className="box-title" tabIndex={-1}>Waiting for approval</h3>
          {approvals.map((r) => (
            <ChangeRequestPanel key={`${r.id}:${r.version}`} request={r} projectId={projectId} onChanged={(m) => { setNotice(m); void load(); }} />
          ))}
        </Box>
      )}

      <Box labelledBy="output-contributors">
      <h3 id="output-contributors" className="box-title">Contributors</h3>
      {output.contributors.people.length === 0 && output.contributors.departments.length === 0 ? (
        <p className="meta">Only the author (<PersonName person={output.author} />).</p>
      ) : (
        <ul className="plain">
          {output.contributors.people.map((p) => <li key={p.id}><PersonName person={p} />{p.departmentName ? `, ${p.departmentName}` : ''}</li>)}
          {output.contributors.departments.map((d) => <li key={d.id}>{d.name} (department)</li>)}
        </ul>
      )}
      </Box>

      <AudienceSection projectId={projectId} output={output} base={base} people={people} act={act} busy={busy} sharingDone={sharingDone} />

      <Box labelledBy="output-history">
      <h3 id="output-history" className="box-title">History</h3>
      <ol className="plain">
        {output.history.map((h, i) => (
          <li key={i}>
            {formatWhen(h.at)} — This output {OUTPUT_EVENT_TEXT[h.kind] ?? `had an event (${h.kind.replace(/_/g, ' ')})`}{h.versionNo ? ` (version ${h.versionNo})` : ''}
            {h.actor ? <> by <PersonName person={h.actor} /></> : ''}
            {h.reason ? ` — "${h.reason}"` : ''}
          </li>
        ))}
      </ol>
      </Box>
    </section>
  );
}

type Act = (work: () => Promise<unknown>, done: string) => Promise<boolean>;
/** True while a change is being sent: its buttons are disabled so a double click sends it once. */
type Busy = boolean;

/** A version's filing, with File it (or Try again) for the PM or a Deputy. */
function VersionFiling({ v, base, manages, act, busy }: { v: OutputVersion; base: string; manages: boolean; act: Act; busy: Busy }) {
  const f = v.filing;
  return (
    <span>
      {f.label || filingLabel(f.state)}
      {f.location && <span className="hint">{f.location}</span>}
      {f.destination && <span className="hint">In {f.destination}</span>}
      {f.path && <span className="hint path">{f.path}</span>}
      {f.sharing && <span className="hint">{f.sharing}</span>}
      {manages && mayFile(v) && (
        <Button type="button" variant="quiet" size="small" disabled={busy} onClick={() => void act(() => api.post(`${base}/versions/${v.no}/file`), 'Filing was requested. The register shows when it is filed.')}>
          {f.state === 'failed' ? 'Try again' : 'File it'}<span className="visually-hidden"> (version {v.no})</span>
        </Button>
      )}
    </span>
  );
}

/** One version's approval and file: the approval state and Ask for approval, Open and (for a filed file) Download, and the file actions. */
function VersionActions({ v, base, manages, mayRequestApproval, approvalPending, act, busy }: {
  v: OutputVersion; base: string; manages: boolean; mayRequestApproval: boolean; approvalPending: boolean; act: Act; busy: Busy;
}) {
  const [refusal, setRefusal] = useState<OpenRefusal | null>(null);
  const [opening, setOpening] = useState(false);
  const [mode, setMode] = useState<null | 'approval' | 'relink'>(null);
  const [url, setUrl] = useState('');
  const remember = useReturnFocus(mode !== null);
  const f = v.filing;
  const path = `${base}/versions/${v.no}`;
  const access = fileAccess(f.state);
  const hasFile = access.open;

  /** Open goes through Kainow: a quick check, then the file itself; a Changed, Missing or Access denied file is shown instead. */
  async function open() {
    setOpening(true);
    setRefusal(null);
    try {
      const res = await fetch(api.url(`${path}/open`), { credentials: 'same-origin', redirect: 'manual' });
      if (res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400)) {
        window.location.assign(api.url(`${path}/open`));
        return;
      }
      const body = await res.json().catch(() => null);
      setRefusal(openRefusal(body) ?? { state: 'error', label: (body as { message?: string } | null)?.message ?? 'The file could not be opened.', actions: [] });
    } catch {
      setRefusal({ state: 'error', label: 'Cannot reach the Kainow server. Try again.', actions: [] });
    } finally {
      setOpening(false);
    }
  }

  const actions: FileAction[] = [...new Set([...(f.actions ?? []), ...(refusal?.actions ?? [])])].filter(() => manages);
  return (
    <div className="work-details">
      <div>
        {approvalPending ? (
          <Button type="button" variant="quiet" size="small" onClick={() => { const h = document.getElementById('output-approvals'); h?.scrollIntoView(); h?.focus(); }}>Approval requested — waiting</Button>
        ) : v.approvalRequestId ? (
          <>
            {v.status === 'approved' ? 'Approved' : 'Was approved'} — request <span title={v.approvalRequestId}>{shortRef(v.approvalRequestId)}</span>
          </>
        ) : (
          '—'
        )}
        {mayRequestApproval && mayAskApproval(v) && mode !== 'approval' && (
          <Button type="button" variant="quiet" size="small" onClick={() => { remember(); setMode('approval'); }}>Ask for approval<span className="visually-hidden"> of version {v.no}</span></Button>
        )}
        {mode === 'approval' && (
          <Box as="div" className="stack change-form" role="group" label={`Ask for approval of version ${v.no}`}>
            <p>An Owner or Sponsor approves this exact version under the project's approval policy.</p>
            <Notice tone="warning" live={false}>{APPROVAL_NOTICE}</Notice>
            <div className="actions">
              <Button type="button" variant="main" autoFocus disabled={busy} onClick={() => void act(() => api.post(`${path}/approval`), 'Approval was requested.').then((ok) => ok && setMode(null))}>Ask for approval</Button>
              <Button type="button" onClick={() => setMode(null)}>Cancel</Button>
            </div>
          </Box>
        )}
      </div>
      <div>
        <div className="actions">
          {hasFile && <Button type="button" onClick={() => void open()} disabled={opening}>Open<span className="visually-hidden"> version {v.no}</span></Button>}
          {access.download && <a href={api.url(`${path}/download`)} download>Download a copy<span className="visually-hidden"> of version {v.no}</span></a>}
        </div>
        {refusal && <Notice tone="warning">{refusal.label}</Notice>}
        {actions.includes('register_changed') && (
          <Button type="button" variant="quiet" size="small" disabled={busy} onClick={() => void act(() => api.post(`${path}/register-changed`), 'Kainow is registering the changed file as a new version.')}>
            {FILE_ACTION_LABEL.register_changed}
          </Button>
        )}
        {actions.includes('relink') && mode !== 'relink' && (
          <Button type="button" variant="quiet" size="small" onClick={() => { remember(); setMode('relink'); }}>{FILE_ACTION_LABEL.relink}</Button>
        )}
        {actions.includes('add_version') && <span className="hint">Or add a new version from a fresh upload.</span>}
        {mode === 'relink' && (
          <form
            className="stack"
            aria-label={`Relink version ${v.no}`}
            onSubmit={(e) => {
              e.preventDefault();
              void act(() => api.post(`${path}/relink`, url.trim() ? { url: url.trim() } : {}), 'The file was relinked.').then((ok) => ok && setMode(null));
            }}
          >
            <label>
              Link to where the file is now <span className="hint">Leave empty to relink the same file where Kainow finds it.</span>
              <input type="url" maxLength={2048} value={url} onChange={(e) => setUrl(e.target.value)} />
            </label>
            <div className="actions">
              <Button type="submit" variant="main" disabled={busy}>Relink</Button>
              <Button type="button" onClick={() => setMode(null)}>Cancel</Button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

/** A form with one required reason, focus placed in it, Escape closes it. */
function ReasonForm({ title, button, hint, onSubmit, onCancel, busy }: { title: string; button: string; hint: string; onSubmit: (reason: string) => Promise<boolean>; onCancel: () => void; busy: Busy }) {
  const [reason, setReason] = useState('');
  const uid = useId();
  return (
    <Box className="change-form"><form
      className="stack"
      aria-labelledby={`${uid}-t`}
      onKeyDown={(e) => e.key === 'Escape' && onCancel()}
      onSubmit={(e) => {
        e.preventDefault();
        void onSubmit(reason);
      }}
    >
      <h3 id={`${uid}-t`} className="form-box-title">{title}</h3>
      <p className="hint">{hint}</p>
      <label>
        Reason <input required autoFocus value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <div className="actions">
        <Button type="submit" variant="main" disabled={busy}>{button}</Button>
        <Button type="button" onClick={onCancel}>Cancel</Button>
      </div>
    </form></Box>
  );
}

/** Registering (or later editing): title, report type, categories, issue date, contributors and, when registering, the audience (spec 4.2). */
function RegisterForm({ projectId, output, people, edit, onSubmit, onCancel, busy }: {
  projectId: string; output: OutputDetail; people: ProjectPeople; edit: boolean; onSubmit: (body: Record<string, unknown>) => Promise<boolean>; onCancel: () => void; busy: Busy;
}) {
  const types = useReportTypes();
  const uid = useId();
  const [allDepartments, setAllDepartments] = useState<Array<{ id: string; name: string }>>([]);
  useEffect(() => {
    api.get<{ departments: Array<{ id: string; name: string; status: string }> }>('/departments').then(
      (r) => setAllDepartments(r.departments.filter((d) => d.status === 'active')),
      () => setAllDepartments([]),
    );
  }, []);
  const [title, setTitle] = useState(output.title);
  const [typeId, setTypeId] = useState(output.reportType?.id ?? '');
  const [categories, setCategories] = useState<string[]>(output.categories.map((c) => c.id));
  const [issueDate, setIssueDate] = useState(output.issueDate ?? '');
  // Each contributing person with the department recorded for them (a saved contributor keeps theirs as the default).
  const [personDepts, setPersonDepts] = useState<Record<string, string>>(
    Object.fromEntries(output.contributors.people.map((p) => [p.id, p.departmentId ?? ''])),
  );
  const [departmentIds, setDepartmentIds] = useState<string[]>(output.contributors.departments.map((d) => d.id));
  const [audienceMode, setAudienceMode] = useState<'project' | 'restricted'>(output.audience.mode);
  const [audiencePeople, setAudiencePeople] = useState<string[]>(output.audience.people.map((p) => p.id));
  const [reason, setReason] = useState('');
  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  const knownPeople = [
    ...people.people,
    ...output.contributors.people.filter((p) => !people.people.some((x) => x.userId === p.id)).map((p) => ({ userId: p.id, displayName: p.displayName, outside: p.outside, outsideDomain: p.outsideDomain })),
  ].filter((p) => p.userId !== output.author.id);
  // Every active department, the project's own first (then any already recorded that is no longer active).
  const own = new Set(people.departments.map((d) => d.id));
  const departments = [
    ...people.departments,
    ...allDepartments.filter((d) => !own.has(d.id)).sort((a, b) => a.name.localeCompare(b.name)),
    ...[...output.contributors.departments, ...output.contributors.people.filter((p) => p.departmentId).map((p) => ({ id: p.departmentId as string, name: p.departmentName ?? 'A department' }))]
      .filter((d, i, all) => !own.has(d.id) && !allDepartments.some((x) => x.id === d.id) && all.findIndex((x) => x.id === d.id) === i),
  ];
  const chosenPeople = Object.keys(personDepts);
  return (
    <Box className="change-form"><form
      className="stack"
      aria-labelledby={`${uid}-h`}
      onKeyDown={(e) => e.key === 'Escape' && onCancel()}
      onSubmit={(e) => {
        e.preventDefault();
        void onSubmit({
          title,
          reportTypeId: typeId,
          categoryIds: categories.filter((c) => c !== typeId),
          ...(issueDate ? { issueDate } : {}),
          contributors: { people: chosenPeople.map((userId) => ({ userId, departmentId: personDepts[userId] })), departmentIds },
          ...(!edit ? { audience: { mode: audienceMode, namedUserIds: audienceMode === 'restricted' ? audiencePeople : [] } } : {}),
          ...(edit && reason.trim() ? { reason } : {}),
        });
      }}
    >
      <h3 id={`${uid}-h`} className="form-box-title">{edit ? 'Edit the details' : 'Register this output'}</h3>
      {!edit && <p className="hint">Registering does not file or approve it. File each version afterwards, then ask for approval.</p>}
      <label>
        Title <input required autoFocus maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label>
        Report type
        <select required value={typeId} onChange={(e) => setTypeId(e.target.value)}>
          <option value="">Choose a report type</option>
          {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </label>
      <fieldset>
        <legend>Also list under <span className="hint">Optional categories, for finding it later.</span></legend>
        {types.filter((t) => t.id !== typeId).map((t) => (
          <label key={t.id} className="check"><input type="checkbox" checked={categories.includes(t.id)} onChange={() => setCategories((c) => toggle(c, t.id))} /> {t.name}</label>
        ))}
      </fieldset>
      <DateField label={<>Issue date <span className="hint">Today (UTC+8) when left empty. Its year is the filing year.</span></>} value={issueDate} onChange={(e) => setIssueDate(e.target.value)} />
      <fieldset>
        <legend>Contributing people <span className="hint"><PersonName person={output.author} /> is the author. Give each contributor the department they contributed for.</span></legend>
        {knownPeople.length === 0 && <p className="meta">Nobody else in the project.</p>}
        {knownPeople.map((p) => {
          const on = p.userId in personDepts;
          return (
            <div key={p.userId} className="inline-form">
              <label className="check">
                <input
                  type="checkbox"
                  checked={on}
                  onChange={() =>
                    setPersonDepts((m) => {
                      const next = { ...m };
                      if (on) delete next[p.userId];
                      else next[p.userId] = '';
                      return next;
                    })
                  }
                />{' '}
                <PersonName person={p} />
              </label>
              {on && (
                <label>
                  <span className="visually-hidden">Department of {personSpokenName(p)}</span>
                  <select required value={personDepts[p.userId]} onChange={(e) => setPersonDepts((m) => ({ ...m, [p.userId]: e.target.value }))}>
                    <option value="">Choose their department</option>
                    {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                  </select>
                </label>
              )}
            </div>
          );
        })}
      </fieldset>
      <fieldset>
        <legend>Contributing departments <span className="hint">The project's own departments are listed first.</span></legend>
        {departments.map((d) => (
          <label key={d.id} className="check"><input type="checkbox" checked={departmentIds.includes(d.id)} onChange={() => setDepartmentIds((c) => toggle(c, d.id))} /> {d.name}</label>
        ))}
      </fieldset>
      {!edit && (
        <fieldset>
          <legend>Who may read it</legend>
          <label className="check"><input type="radio" name={`${uid}-aud`} checked={audienceMode === 'project'} onChange={() => setAudienceMode('project')} /> Project-wide: everyone who may read the project</label>
          <label className="check"><input type="radio" name={`${uid}-aud`} checked={audienceMode === 'restricted'} onChange={() => setAudienceMode('restricted')} /> Restricted: only the people chosen below</label>
          {audienceMode === 'restricted' && people.people.map((p) => (
            <label key={p.userId} className="check"><input type="checkbox" checked={audiencePeople.includes(p.userId)} onChange={() => setAudiencePeople((c) => toggle(c, p.userId))} /> <PersonName person={p} /></label>
          ))}
          {audienceMode === 'project' && <SharingNotice projectId={projectId} />}
          <span className="hint">When a version was built from material some people cannot read, only people who can read all of it may be chosen; Kainow refuses anyone else.</span>
        </fieldset>
      )}
      {edit && (
        <label>
          Reason for the change <span className="hint">Optional.</span>
          <input value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
      )}
      <div className="actions">
        <Button type="submit" variant="main" disabled={busy}>{edit ? 'Save' : 'Register'}</Button>
        <Button type="button" onClick={onCancel}>Cancel</Button>
      </div>
    </form></Box>
  );
}

/** A new version from a file or a link (the output keeps its title). */
function AddVersionForm({ base, act, onCancel, busy }: { base: string; act: Act; onCancel: () => void; busy: Busy }) {
  const uid = useId();
  const [how, setHow] = useState<'upload' | 'link'>('upload');
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState('');
  return (
    <Box className="change-form"><form
      className="stack"
      aria-labelledby={`${uid}-h`}
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void act(async () => {
          if (how === 'link') return api.post(`${base}/versions`, { kind: 'link', url });
          if (!file) throw new ApiError('Choose the file to upload.', 400);
          const form = new FormData();
          form.append('file', file);
          return api.post(`${base}/versions`, form);
        }, 'A new Draft version was added. File it, then ask for approval.');
      }}
    >
      <h3 id={`${uid}-h`} className="form-box-title">Add a new version</h3>
      <p className="hint">Earlier versions never change. To add a draft report, open it under Drafts and choose "Submit as output".</p>
      <fieldset>
        <legend>From</legend>
        <label className="check"><input type="radio" name={`${uid}-how`} checked={how === 'upload'} onChange={() => setHow('upload')} /> A file from this computer</label>
        <label className="check"><input type="radio" name={`${uid}-how`} checked={how === 'link'} onChange={() => setHow('link')} /> A link to a document in SharePoint or OneDrive</label>
      </fieldset>
      {how === 'upload' ? (
        <label>File <input type="file" required onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
      ) : (
        <label>Link <input type="url" required maxLength={2000} value={url} onChange={(e) => setUrl(e.target.value)} /></label>
      )}
      <div className="actions">
        <Button type="submit" variant="main" disabled={busy}>{busy ? 'Adding…' : 'Add version'}</Button>
        <Button type="button" onClick={onCancel}>Cancel</Button>
      </div>
    </form></Box>
  );
}

/** A submission accepted into a registered output: its versions become new versions there (spec 4.3). */
function AcceptIntoForm({ projectId, outputId, act, onCancel, busy }: { projectId: string; outputId: string; act: Act; onCancel: () => void; busy: Busy }) {
  const [targets, setTargets] = useState<OutputSummary[]>([]);
  const [target, setTarget] = useState('');
  useEffect(() => {
    api.get<{ outputs: OutputSummary[] }>(`/projects/${projectId}/outputs?status=registered`).then((r) => setTargets(r.outputs.filter((o) => o.id !== outputId)), () => setTargets([]));
  }, [projectId, outputId]);
  return (
    <Box className="change-form"><form
      className="stack"
      aria-label="Add this submission to an existing output"
      onSubmit={(e) => {
        e.preventDefault();
        void act(async () => {
          const r = await api.post<{ id: string }>(`/projects/${projectId}/outputs/${outputId}/accept-into`, { targetOutputId: target });
          window.location.hash = `#/projects/${projectId}/outputs/${r.id}`;
          return r;
        }, 'The submission was added as a new version.');
      }}
    >
      <label>
        Registered output
        <select required value={target} onChange={(e) => setTarget(e.target.value)}>
          <option value="">Choose an output</option>
          {targets.map((o) => <option key={o.id} value={o.id}>{o.title}</option>)}
        </select>
      </label>
      {targets.length === 0 && <p className="meta">There is no registered output to add it to.</p>}
      <div className="actions">
        <Button type="submit" variant="main" disabled={!target || busy}>Add as a new version</Button>
        <Button type="button" onClick={onCancel}>Cancel</Button>
      </div>
    </form></Box>
  );
}

/** Who may read the output, people Kainow could not share with, and (for the PM, Owner or a Sponsor) changing it. */
function AudienceSection({ projectId, output, base, people, act, busy, sharingDone }: { projectId: string; output: OutputDetail; base: string; people: ProjectPeople; act: Act; busy: Busy; sharingDone: boolean }) {
  const [editing, setEditing] = useState(false);
  const [mode, setMode] = useState<'project' | 'restricted'>(output.audience.mode);
  const [chosen, setChosen] = useState<string[]>(output.audience.people.map((p) => p.id));
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const uid = useId();
  const opener = useRef<HTMLButtonElement>(null);
  useReturnFocus(editing, opener);
  const body = () => ({ mode, ...(mode === 'restricted' ? { userIds: chosen } : {}), reason });
  async function previewChange(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      setPreview(audiencePreviewText(await api.put<{ gaining: AffectedPerson[]; losing: AffectedPerson[] }>(`${base}/audience`, { ...body(), preview: true })));
    } catch (err) {
      setError(errText(err));
    }
  }
  let content: ReactNode = null;
  if (editing) {
    content = (
      <Box className="change-form"><form className="stack" aria-labelledby={`${uid}-h`} onSubmit={previewChange} onKeyDown={(e) => e.key === 'Escape' && setEditing(false)}>
        <h4 id={`${uid}-h`}>Change who may read it</h4>
        <fieldset>
          <legend>Readers</legend>
          <label className="check"><input type="radio" name={`${uid}-m`} checked={mode === 'project'} onChange={() => { setMode('project'); setPreview(null); }} /> Project-wide: everyone who may read the project</label>
          <label className="check"><input type="radio" name={`${uid}-m`} checked={mode === 'restricted'} onChange={() => { setMode('restricted'); setPreview(null); }} /> Restricted: only the people chosen below</label>
        </fieldset>
        {mode === 'restricted' && (
          <fieldset>
            <legend>People who may read it</legend>
            {people.people.map((p) => (
              <label key={p.userId} className="check">
                <input type="checkbox" checked={chosen.includes(p.userId)} onChange={() => { setChosen((c) => (c.includes(p.userId) ? c.filter((x) => x !== p.userId) : [...c, p.userId])); setPreview(null); }} /> <PersonName person={p} />
              </label>
            ))}
          </fieldset>
        )}
        {mode === 'project' && <SharingNotice projectId={projectId} />}
        <label>Reason <input required value={reason} onChange={(e) => setReason(e.target.value)} /></label>
        {preview && <Notice tone="warning">{preview}</Notice>}
        {error && <Notice tone="error">{error}</Notice>}
        <div className="actions">
          {!preview ? (
            <Button type="submit" variant="main">Check who gains or loses access</Button>
          ) : (
            <Button type="button" variant="main" disabled={busy} onClick={() => void act(() => api.put(`${base}/audience`, body()), 'Who may read it was changed. Sharing in SharePoint follows.').then((ok) => ok && setEditing(false))}>
              Confirm the change
            </Button>
          )}
          <Button type="button" onClick={() => setEditing(false)}>Cancel</Button>
        </div>
      </form></Box>
    );
  }
  return (
    <Box labelledBy={`${uid}-a`}>
      <h3 id={`${uid}-a`} className="box-title">Who may read it</h3>
      <p>
        {output.audience.mode === 'project'
          ? 'Project-wide: everyone who may read the project.'
          : <>Restricted: <PersonList people={output.audience.people} empty="nobody named" />.</>}
      </p>
      {/* One live region that keeps its place, so screen readers hear the work start, wait and finish. */}
      <div role="status">
        {output.sharingUpdate ? (
          <p className={output.sharingUpdate.state === 'updating' ? 'meta working' : 'meta'}>
            {output.sharingUpdate.state === 'updating' ? SHARING_UPDATING : sharingRetryingLabel(formatWhen(output.sharingUpdate.at))}
          </p>
        ) : sharingDone && <p className="meta">{SHARING_DONE}</p>}
      </div>
      {output.notShared && output.notShared.length > 0 && (
        <ul className="plain">
          {output.notShared.map((n) => <li key={n.person.id}><StatusLabel meaning="attention" word={n.message} /> <span className="meta">(<PersonName person={n.person} />, who can still read it in Kainow)</span></li>)}
        </ul>
      )}
      {output.may.changeAudience && !editing && <Button type="button" ref={opener} onClick={() => { setEditing(true); setPreview(null); setError(null); }}>Change who may read it</Button>}
      {content}
    </Box>
  );
}
