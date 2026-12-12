import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { ApiError, api, type Department, type Finding, type Grant, type Membership, type Project } from '../api.ts';
import { formatWhen } from '../format.ts';
import { type FolderChoice, MOVING_FILES, type TransferView, transferConfirmText } from '../outputs.ts';
import { GRANT_MEANING, type GrantKind, handoverHint, sentExpiry, accessLabel, canManageGrants, grantStateLabel, roleLabel } from '../projects.ts';
import { DataTable, type Column } from '../ui/DataTable.tsx';
import { StatusLabel } from '../ui/StatusLabel.tsx';
import { PersonName } from '../ui/PersonName.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { Box } from '../ui/Box.tsx';
import { dayLabel } from '../dashboard.ts';
import { Empty } from '../ui/Empty.tsx';
import { DateField } from '../ui/DateField.tsx';

export type Act = (work: () => Promise<unknown>, done: string | ((result: unknown) => string)) => Promise<boolean>;

const todayUtc8 = () => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
const plusDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** A reason box with one button, used for archive, suspend, restore and similar changes. */
function ReasonForm({ label, button, onSubmit, onCancel, danger = false }: { label: string; button: string; onSubmit: (reason: string) => Promise<boolean>; onCancel: () => void; danger?: boolean }) {
  const [reason, setReason] = useState('');
  return (
    <form
      className="inline-form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await onSubmit(reason)) setReason('');
      }}
    >
      <label>
        {label} <input required value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <Button variant={danger ? 'danger' : 'main'} type="submit">{button}</Button>
      <Button type="button" onClick={onCancel}>Cancel</Button>
    </form>
  );
}

/** What archiving means for a Closed project, or that it is archived (the facts panel shows it to everyone). */
export function ArchiveNote({ project }: { project: Project }) {
  if (project.status !== 'closed') return null;
  const delay = archiveDelayLabel(project.archiveAfterMonths);
  return (
    <p className="meta">
      {project.archived
        ? project.archivedAutomatically
          ? `Archived automatically ${delay} after closing. It stays Closed and read-only.`
          : 'Archived. It stays Closed and read-only.'
        : `Closed projects are archived automatically ${delay} after closing. Archiving changes only where the project is listed.`}
    </p>
  );
}

/** "1 month", "12 months"; the Administrator's archive delay, or the default of twelve months if the server did not say. */
export function archiveDelayLabel(months: number | undefined): string {
  const n = months ?? 12;
  return n === 1 ? '1 month' : `${n} months`;
}

/**
 * Archive or unarchive a Closed project (navigation only; it stays Closed and read-only): the reason form, opened from
 * "Manage this project". `onDone` closes it: `true` after a change, `false` on Cancel.
 */
export function ArchiveForm({ project, act, onDone }: { project: Project; act: Act; onDone: (saved: boolean) => void }) {
  const verb = project.archived ? 'unarchive' : 'archive';
  return (
    <>
      <ArchiveNote project={project} />
      <ReasonForm
        label="Reason"
        button={project.archived ? 'Unarchive' : 'Archive'}
        onCancel={() => onDone(false)}
        onSubmit={async (reason) => {
          const ok = await act(() => api.post(`/projects/${project.id}/${verb}`, { reason }), project.archived ? 'Unarchived.' : 'Archived.');
          if (ok) onDone(true);
          return ok;
        }}
      />
    </>
  );
}

type DepartmentView = { department: { id: string; name: string }; filedFiles: number; transfer: TransferView | null };

/** The owning department's transfer state, read for an Administrator (the only one who is offered the move). */
export function useDepartmentMove(project: Project) {
  const [view, setView] = useState<DepartmentView | null>(null);
  const owning = project.owningDepartment.id;
  const loadView = useCallback(() => {
    api.get<DepartmentView>(`/projects/${project.id}/owning-department`).then(setView, () => setView(null));
  }, [project.id]);
  useEffect(() => {
    if (project.isAdmin) loadView();
  }, [project.isAdmin, loadView, owning]);
  return { view, loadView };
}
export type DepartmentMoveState = ReturnType<typeof useDepartmentMove>;

/** Project Settings → Owning department, as it stands: the name, filed files, the transfer's state and Try again. */
export function DepartmentCurrent({ project, act, state }: { project: Project; act: Act; state: DepartmentMoveState }) {
  const { view, loadView } = state;
  const filed = view?.filedFiles ?? 0;
  const transfer = view?.transfer ?? null;
  return (
    <>
      <p>
        {project.owningDepartment.name}
        {filed > 0 && <span className="meta"> · {filed === 1 ? '1 filed output file' : `${filed} filed output files`}</span>}
      </p>
      {transfer && transfer.label && (
        (transfer.state === 'move_failed' || transfer.state === 'rejected' ? (
          <Notice tone="warning">
            {transfer.label}
            <span className="hint">Changed from {transfer.from.name} to {transfer.to.name} by {transfer.actor}, {formatWhen(transfer.at)}.</span>
          </Notice>
        ) : (
          <p className="meta" role="status">
            {transfer.label}
            <span className="hint">Changed from {transfer.from.name} to {transfer.to.name} by {transfer.actor}, {formatWhen(transfer.at)}.</span>
          </p>
        ))
      )}
      {transfer?.tryAgain && (
        <Button type="button" onClick={() => void act(() => api.post(`/projects/${project.id}/owning-department/retry`), `${MOVING_FILES}.`).then((ok) => ok && loadView())}>
          Try again
        </Button>
      )}
    </>
  );
}

/** The Administrator moves the project to another owning department, with a reason. */
export function DepartmentMove({ project, act, state, onDone }: { project: Project; act: Act; state: DepartmentMoveState; onDone: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [to, setTo] = useState('');
  const [reason, setReason] = useState('');
  const [choice, setChoice] = useState<FolderChoice | ''>('');
  const { view, loadView } = state;
  const owning = project.owningDepartment.id;
  useEffect(() => {
    api.get<{ departments: Department[] }>('/departments').then((r) => setDepartments(r.departments), () => setDepartments([]));
  }, []);
  if (!project.isAdmin) return null;
  const contributing = new Set(project.contributingDepartments.map((d) => d.id));
  const choices = departments.filter((d) => d.status === 'active' && d.id !== owning && !contributing.has(d.id));
  const filed = view?.filedFiles ?? 0;
  const transfer = view?.transfer ?? null;
  const busy = transfer?.state === 'moving' || transfer?.state === 'move_failed';
  const toName = departments.find((d) => d.id === to)?.name ?? 'the new department';
  function close() {
    setConfirming(false);
    onDone();
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!confirming) {
      setConfirming(true);
      return;
    }
    const body = { departmentId: to, reason, ...(filed > 0 ? { folderChoice: choice } : {}) };
    const ok = await act(
      () => api.put(`/projects/${project.id}/owning-department`, body),
      (r) => ((r as { state?: string } | undefined)?.state === 'moving' ? `The project now belongs to ${toName}. ${MOVING_FILES}.` : `The project now belongs to ${toName}.`),
    );
    if (ok) {
      close();
      setReason('');
      setChoice('');
      setTo('');
      loadView();
    }
  }
  // The files are still moving: the department cannot be changed until they are.
  if (busy) return <p id="department-busy" className="hint">The department can be changed again once the files are moved.</p>;
  return (
    <>
      <form className="stack change-form" onSubmit={submit} aria-label="Change owning department" onKeyDown={(e) => e.key === 'Escape' && close()}>
          <label>
            New owning department
            <select required value={to} disabled={confirming} onChange={(e) => setTo(e.target.value)}>
              <option value="">Choose a department</option>
              {choices.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Reason
            <input required value={reason} disabled={confirming} onChange={(e) => setReason(e.target.value)} />
          </label>
          {filed > 0 && (
            <fieldset disabled={confirming}>
              <legend>The project's filed outputs ({filed === 1 ? '1 file' : `${filed} files`})</legend>
              <label className="check">
                <input type="radio" name="folder-choice" required checked={choice === 'move'} onChange={() => setChoice('move')} /> Move the folder into the new department's folder
              </label>
              <label className="check">
                <input type="radio" name="folder-choice" required checked={choice === 'keep'} onChange={() => setChoice('keep')} /> Keep it where it is (new filings go under the new department)
              </label>
            </fieldset>
          )}
          {confirming && (
            <Notice tone="warning">{transferConfirmText(filed, choice || null, project.owningDepartment.name, toName)}</Notice>
          )}
          <div className="decision">
            <Button variant="main" type="submit">{confirming ? 'Change department' : 'Continue'}</Button>
            {confirming && <Button type="button" onClick={() => setConfirming(false)}>Back</Button>}
            <Button type="button" onClick={close}>Cancel</Button>
          </div>
      </form>
    </>
  );
}

/** For a held membership: findings (for those who may read them), recording one, and restoring. */
export function HoldActions({ m, project, act, canRestore }: { m: Membership; project: Project; act: Act; canRestore: boolean }) {
  const canRecord = canRestore || project.myRoles.includes('pm');
  const [mode, setMode] = useState<'none' | 'finding' | 'restore'>('none');
  const [findings, setFindings] = useState<Finding[] | null>(null);
  const [finding, setFinding] = useState('');
  const [recommendation, setRecommendation] = useState<'restore' | 'revoke'>('restore');
  if (!canRecord) return null;
  async function loadFindings() {
    try {
      setFindings((await api.get<{ findings: Finding[] }>(`/memberships/${m.id}/findings`)).findings);
    } catch (e) {
      setFindings([]);
      void e;
    }
  }
  return (
    <div className="hold-actions">
      {mode === 'none' && (
        <>
          <Button variant="quiet" size="small" onClick={() => setMode('finding')}>Record finding</Button>{' '}
          <Button variant="quiet" size="small" onClick={() => void loadFindings()}>Show findings</Button>{' '}
          {canRestore && <Button variant="quiet" size="small" onClick={() => setMode('restore')}>Restore</Button>}
        </>
      )}
      {mode === 'finding' && (
        <form
          className="stack"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await act(() => api.post(`/memberships/${m.id}/findings`, { finding, recommendation }), 'Finding recorded.')) {
              setMode('none');
              setFinding('');
              void loadFindings();
            }
          }}
        >
          <label>
            Finding <textarea required rows={3} maxLength={4000} value={finding} onChange={(e) => setFinding(e.target.value)} />
          </label>
          <label>
            Recommendation
            <select value={recommendation} onChange={(e) => setRecommendation(e.target.value as 'restore' | 'revoke')}>
              <option value="restore">Restore the membership</option>
              <option value="revoke">Remove the membership</option>
            </select>
          </label>
          <div className="decision">
            <Button variant="main" type="submit">Record</Button>
            <Button type="button" onClick={() => setMode('none')}>Cancel</Button>
          </div>
        </form>
      )}
      {mode === 'restore' && (
        <ReasonForm
          label="Reason for restoring"
          button="Restore"
          onCancel={() => setMode('none')}
          onSubmit={async (reason) => {
            const ok = await act(() => api.post(`/memberships/${m.id}/restore`, { reason }), `${m.displayName}'s ${roleLabel(m.role)} role is restored.`);
            if (ok) setMode('none');
            return ok;
          }}
        />
      )}
      {findings && (
        <ul className="plain findings">
          {findings.length === 0 && <li><Empty>No findings yet, or you may not read them.</Empty></li>}
          {findings.map((f) => (
            <li key={f.id}>
              {formatWhen(f.at)}, {f.recordedBy}: {f.finding} <span className="meta">(recommends {f.recommendation === 'restore' ? 'restoring' : 'removing'})</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The current Project Manager hands the project over to someone who must accept. */
export function HandoverForm({ project, act }: { project: Project; act: Act }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [outgoingRole, setOutgoingRole] = useState<'deputy_pm' | 'member' | 'leave'>('member');
  const isPm = project.memberships.some((m) => m.state === 'active' && m.role === 'pm' && project.myRoles.includes('pm'));
  if (!isPm || !['draft', 'planned', 'active'].includes(project.status)) return null;
  async function submit(e: FormEvent) {
    e.preventDefault();
    const ok = await act(
      () => api.post(`/projects/${project.id}/handover`, { email, outgoingRole }),
      (r) => ((r as { delivered?: boolean }).delivered === false ? 'The email was not sent. Send again.' : `Handover sent to ${email}.${sentExpiry(r)} You stay Project Manager until they accept.`),
    );
    if (ok) {
      setOpen(false);
      setEmail('');
    }
  }
  return (
    <Box labelledBy="handover-heading">
      <h2 id="handover-heading" className="box-title">Hand over</h2>
      {!open && <p className="meta">Name the new Project Manager. You stay Project Manager until they accept.</p>}
      {open ? (
        <form className="stack" onSubmit={submit} aria-label="Hand over the project">
          <label>
            Work email of the new Project Manager
            <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label>
            Your role afterwards
            <select value={outgoingRole} onChange={(e) => setOutgoingRole(e.target.value as 'deputy_pm' | 'member' | 'leave')}>
              <option value="deputy_pm">Deputy Project Manager</option>
              <option value="member">Member</option>
              <option value="leave">Leave the project</option>
            </select>
          </label>
          <div className="decision">
            <Button variant="main" type="submit">Send handover</Button>
            <Button type="button" onClick={() => setOpen(false)}>Cancel</Button>
          </div>
          <p className="meta">{handoverHint(project.invitationValidDays)}</p>
        </form>
      ) : (
        <Button onClick={() => setOpen(true)}>Hand over the project</Button>
      )}
    </Box>
  );
}

/** Audit and Oversight access: managers record, decide and manage it; a holder sees their own. */
export function GrantsSection({ project, act }: { project: Project; act: Act }) {
  const manager = canManageGrants(project.myRoles, project.isAdmin);
  const [recording, setRecording] = useState(false);
  if (!manager && project.grants.length === 0) return null;
  return (
    <Box labelledBy="grants-heading">
      <div className="settings-box-head">
        <h2 id="grants-heading" className="box-title">Audit and Oversight access</h2>
        {manager && (
          <Button variant="quiet" onClick={() => setRecording((r) => !r)} aria-expanded={recording}>
            {recording ? 'Close' : 'Record a request'}
          </Button>
        )}
      </div>
      <p className="meta">{grantTermsText(project.grantDefaultDays, project.grantMaxDays)}</p>
      {recording && <GrantRequestForm project={project} act={act} onDone={() => setRecording(false)} />}
      <DataTable caption="Audit and Oversight access to this project" columns={grantColumns(manager, act, project.grantMaxDays)} rows={project.grants} rowKey={(g) => g.id} empty="No requests yet." />
    </Box>
  );
}

/** The grant terms as the Administrator set them; the server applies the same limits. */
export function grantTermsText(defaultDays: number | undefined, maxDays: number | undefined): string {
  const days = (n: number) => (n === 1 ? '1 day' : `${n} days`);
  const lengths =
    defaultDays !== undefined && maxDays !== undefined ? `: ${days(defaultDays)} by default, at most ${days(maxDays)} at a time` : '';
  return `Read-only access for a set period${lengths}. Someone other than the person who recorded the request approves it, and someone other than them extends it.`;
}

type Candidate = { id: string; displayName: string; email: string };

function GrantRequestForm({ project, act, onDone }: { project: Project; act: Act; onDone: () => void }) {
  // Any enabled organisation account (not an external partner): an auditor is usually not yet in the project.
  const [people, setPeople] = useState<Candidate[] | null>(null);
  const [loadError, setLoadError] = useState('');
  useEffect(() => {
    let live = true;
    api.get<{ people: Candidate[] }>(`/projects/${project.id}/grant-candidates`).then(
      (r) => live && setPeople(r.people),
      (e) => live && setLoadError(errText(e, 'The list of people could not be loaded.')),
    );
    return () => {
      live = false;
    };
  }, [project.id]);
  const [userId, setUserId] = useState('');
  const [kind, setKind] = useState<GrantKind>('audit');
  const [purpose, setPurpose] = useState('');
  const [scope, setScope] = useState('Read the project, its people, history, notes and proposals');
  const [startsOn, setStartsOn] = useState(todayUtc8());
  const [expiresOn, setExpiresOn] = useState(plusDays(todayUtc8(), project.grantDefaultDays ?? 30));
  const [inspectDeleted, setInspectDeleted] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (await act(() => api.post(`/projects/${project.id}/grants`, { userId, kind, purpose, scope, startsOn, expiresOn, inspectDeleted }), 'Request recorded. Another manager now approves or declines it.')) onDone();
  }
  return (
    <Box className="change-form">
      <form className="stack" onSubmit={submit} aria-label="Record an access request">
        <p className="meta">Access is for a person in the organisation who already has an account; external partners cannot be given it.</p>
        {loadError && <Notice tone="warning">{loadError}</Notice>}
        <div className="grid-2">
          <label>
            Person
            <select required value={userId} onChange={(e) => setUserId(e.target.value)} disabled={people === null}>
              <option value="">{people === null && !loadError ? 'Loading people…' : 'Choose a person'}</option>
              {(people ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.displayName} ({p.email})
                </option>
              ))}
            </select>
          </label>
          <label>
            Kind
            <select value={kind} onChange={(e) => setKind(e.target.value as GrantKind)}>
              <option value="audit">Audit</option>
              <option value="oversight">Oversight</option>
            </select>
          </label>
          <DateField label="Starts on" required value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
          <DateField
            label="Ends on"
            required
            value={expiresOn}
            min={startsOn}
            max={project.grantMaxDays !== undefined ? plusDays(startsOn, project.grantMaxDays) : undefined}
            onChange={(e) => setExpiresOn(e.target.value)}
          />
        </div>
        <label>
          Purpose
          <input required maxLength={2000} value={purpose} onChange={(e) => setPurpose(e.target.value)} />
        </label>
        <label>
          Requested scope
          <input required maxLength={2000} value={scope} onChange={(e) => setScope(e.target.value)} />
        </label>
        <div className="check-row">
          <label className="check">
            <input type="checkbox" checked={inspectDeleted} onChange={(e) => setInspectDeleted(e.target.checked)} aria-describedby="inspect-deleted-help" />
            Include Inspect Deleted Content
          </label>
          <p id="inspect-deleted-help" className="meta">Lets this person read, but not change, what has been deleted from this project; each time they open an item is recorded. It cannot be added later.</p>
        </div>
        <div className="decision">
          <Button variant="main" type="submit">Record request</Button>
          <Button type="button" onClick={onDone}>Cancel</Button>
        </div>
      </form>
    </Box>
  );
}

/** The grants table: who, which access, its state, the period and terms, and (for a manager) what can be done next. */
function grantColumns(manager: boolean, act: Act, maxDays: number | undefined): Column<Grant>[] {
  return [
    { key: 'person', header: 'Person', sortValue: (g) => g.user.displayName.toLowerCase(), cell: (g) => <PersonName person={g.user} /> },
    { key: 'kind', header: 'Access', sortValue: (g) => g.kind, cell: (g) => accessLabel(g.kind) },
    { key: 'state', header: 'State', sortValue: (g) => grantStateLabel(g.state), cell: (g) => <StatusLabel meaning={GRANT_MEANING[g.state]} word={grantStateLabel(g.state)} /> },
    { key: 'period', header: 'Period', sortValue: (g) => g.startsOn, cell: (g) => `${dayLabel(g.startsOn)} to ${dayLabel(g.expiresOn)}` },
    {
      key: 'terms',
      header: 'Purpose and scope',
      wide: true,
      cell: (g) => (
        <span>
          Purpose: {g.purpose}. Scope: {g.scope}.
          <span className="meta work-parent">
            Recorded by {g.requestedBy}
            {g.decidedBy ? `; decided by ${g.decidedBy}` : ''}.{g.inspectDeleted ? ' Includes Inspect Deleted Content.' : ''}
          </span>
        </span>
      ),
    },
    ...(manager ? [{ key: 'actions', header: 'Actions', wide: true, cell: (g: Grant) => <GrantActions g={g} act={act} maxDays={maxDays} /> }] : []),
  ];
}

function GrantActions({ g, act, maxDays }: { g: Grant; act: Act; maxDays: number | undefined }) {
  const [mode, setMode] = useState<'none' | 'decline' | 'extend' | 'suspend' | 'restore' | 'revoke'>('none');
  const [date, setDate] = useState(g.expiresOn);
  const post = (path: string, body: object, done: string) => act(() => api.post(`/grants/${g.id}/${path}`, body), done);
  const reasoned = (path: string, button: string, done: string, danger = false) => (
    <ReasonForm
      label="Reason"
      button={button}
      danger={danger}
      onCancel={() => setMode('none')}
      onSubmit={async (reason) => {
        const ok = await post(path, { reason }, done);
        if (ok) setMode('none');
        return ok;
      }}
    />
  );
  return (
    <div className="work-details">
      {mode === 'none' && (
        <div className="decision">
          {g.state === 'requested' && g.mayDecide && (
            <>
              <Button onClick={() => void post('approve', {}, 'Approved.')}>Approve</Button>
              <Button onClick={() => setMode('decline')}>Decline</Button>
            </>
          )}
          {g.mayExtend && !g.self && <Button onClick={() => setMode('extend')}>Extend</Button>}
          {['scheduled', 'active'].includes(g.state) && <Button onClick={() => setMode('suspend')}>Suspend</Button>}
          {!g.self && g.state === 'suspended' && <Button onClick={() => setMode('restore')}>Restore</Button>}
          {g.state !== 'revoked' && g.state !== 'declined' && <Button variant="danger" onClick={() => setMode('revoke')}>Revoke</Button>}
        </div>
      )}
      {mode === 'decline' && reasoned('decline', 'Decline', 'Declined.')}
      {mode === 'suspend' && reasoned('suspend', 'Suspend', 'Suspended.')}
      {mode === 'restore' && reasoned('restore', 'Restore', 'Restored.')}
      {mode === 'revoke' && reasoned('revoke', 'Revoke', 'Revoked.', true)}
      {mode === 'extend' && (
        <form
          className="inline-form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await post('extend', { expiresOn: date }, 'Extended.')) setMode('none');
          }}
        >
          <DateField
            label="New end"
            required
            value={date}
            min={plusDays(g.expiresOn, 1)}
            max={maxDays !== undefined ? plusDays(g.expiresOn, maxDays) : undefined}
            onChange={(e) => setDate(e.target.value)}
          />
          <Button variant="main" type="submit">Save</Button>
          <Button type="button" onClick={() => setMode('none')}>Cancel</Button>
        </form>
      )}
    </div>
  );
}

export const errText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);
