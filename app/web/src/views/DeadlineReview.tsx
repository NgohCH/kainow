import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api, type Project } from '../api.ts';
import { isPastDay, todayUtc8 } from '../changes.ts';
import { MEMBERSHIP_MEANING, membershipStateLabel, type MembershipState } from '../projects.ts';
import { DataTable, type Column } from '../ui/DataTable.tsx';
import { StatTile } from '../ui/StatTile.tsx';
import { StatusLabel } from '../ui/StatusLabel.tsx';
import { NonWorkingDayNote } from './ProjectCalendar.tsx';
import { ChangeRequestPanel, useRequests } from './ChangeRequest.tsx';
import { Button } from '../ui/Button.tsx';
import { Empty } from '../ui/Empty.tsx';
import { Notice } from '../ui/Notice.tsx';
import { Box } from '../ui/Box.tsx';
import { dayLabel } from '../dashboard.ts';
import { StatusRegion } from '../ui/StatusRegion.tsx';
import { DateField } from '../ui/DateField.tsx';
import { type BatchSummary, approveAllLabel, approveAllQuestion, summariseBatches } from '../batchApproval.ts';

const DATES = { one: 'new due date', many: 'new due dates' };

const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'That did not work. Try again.');

interface MarkedTask {
  id: string;
  title: string;
  depth: number;
  parentId: string | null;
  status: string;
  assignee: { id: string; displayName: string };
  membershipState: string;
  previousDueOn: string;
  parentDueOn: string | null;
  pendingRequest: { id: string; kind: string; version: number; dueOn: string | null } | null;
}
interface Review {
  projectStatus: string;
  mayPrepare?: boolean;
  tasks: MarkedTask[];
}
interface BatchResult {
  requestId: string;
  taskId: string;
  outcome: 'applied' | 'waiting' | 'refused';
  reason?: string;
}

const stateText = (s: string) => (s === 'none' ? 'No longer on the project' : membershipStateLabel(s as MembershipState));
const flagged = (s: string) => s === 'expired' || s === 'on_hold' || s === 'none';

/** The Deadline review screen: a new date for each marked task, the waiting requests, and finished-during-the-pause confirmations. */
export function DeadlineReview({ project }: { project: Project }) {
  const [review, setReview] = useState<Review | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dates, setDates] = useState<Record<string, string>>({});
  const [reconciling, setReconciling] = useState<string | null>(null);
  const { requests, reload } = useRequests(project.id);
  const base = `#/projects/${project.id}`;

  const load = useCallback(() => {
    api.get<Review>(`/projects/${project.id}/deadline-review`).then(
      (r) => {
        setReview(r);
        setError(null);
      },
      (e) => setError(errText(e)),
    );
  }, [project.id]);
  useEffect(load, [load]);

  const changed = (message: string) => {
    setNotice(message);
    load();
    reload();
  };

  const waiting = requests.filter((r) => r.status === 'pending' && (r.kind === 'deadline_review' || r.kind === 'reconcile_completion'));
  // Each group of new dates is named with its count (and, with more than one, who sent it), and confirmed first (M9).
  const batches = summariseBatches(waiting, (r) => r.kind === 'deadline_review');
  const [approving, setApproving] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const tasks = Object.entries(dates).filter(([, d]) => d !== '').map(([taskId, dueOn]) => ({ taskId, dueOn }));
    try {
      await api.post(`/projects/${project.id}/deadline-review`, { tasks });
      setDates({});
      changed(`${tasks.length} new ${tasks.length === 1 ? 'date' : 'dates'} sent for authorisation.`);
    } catch (err) {
      setError(errText(err));
    }
  }

  async function approveAll(batch: BatchSummary) {
    if (approving || !window.confirm(approveAllQuestion(batch, DATES))) return;
    setApproving(true);
    setError(null);
    setNotice(null);
    try {
      // The server approves only the deadline review requests of the group: anything else in it is listed as not approved.
      const r = await api.post<{ results: BatchResult[] }>(`/changes/batch/${batch.batchId}/approve`, { kind: 'deadline' });
      const count = (o: string) => r.results.filter((x) => x.outcome === o).length;
      const refused = r.results.filter((x) => x.outcome === 'refused');
      const titleOf = (id: string) => review?.tasks.find((t) => t.id === id)?.title ?? 'A task';
      changed(
        `${count('applied')} applied, ${count('waiting')} waiting for more approvals, ${refused.length} not approved.` +
          refused.map((x) => ` ${titleOf(x.taskId)}: ${x.reason ?? 'Not approved.'}`).join(''),
      );
    } catch (err) {
      setError(errText(err));
    } finally {
      setApproving(false);
    }
  }

  const mayPrepare = review?.mayPrepare ?? false;
  const open = mayPrepare ? (review?.tasks.filter((t) => !t.pendingRequest) ?? []) : [];
  const anyDate = Object.values(dates).some((d) => d !== '');
  const columns: Column<MarkedTask>[] = [
    { key: 'task', header: 'Task', cell: (t) => <span className={`work-title depth-${Math.min(t.depth, 2)}`}>{t.title}</span> },
    {
      key: 'now',
      header: 'Now',
      cell: (t) => (
        <span className="label-stack">
          <span>{t.status} · {t.assignee.displayName}</span>
          {flagged(t.membershipState) && <StatusLabel meaning={t.membershipState === 'none' ? 'attention' : MEMBERSHIP_MEANING[t.membershipState as MembershipState]} word={stateText(t.membershipState)} />}
          <span className="meta">Was due {dayLabel(t.previousDueOn)}</span>
        </span>
      ),
    },
    {
      key: 'date',
      header: 'New due date',
      wide: true,
      cell: (t) => {
        const date = dates[t.id] ?? '';
        return (
          <div className="work-details">
            <DateField
              label={<>New due date<span className="visually-hidden"> for {t.title}</span></>}
              value={date}
              onChange={(e) => setDates({ ...dates, [t.id]: e.target.value })}
              aria-describedby={`dr-hint-${t.id} dr-nwd-${t.id}`}
            />
            <NonWorkingDayNote date={date} id={`dr-nwd-${t.id}`} />
            <span id={`dr-hint-${t.id}`} className="hint">
              {date !== '' && date === t.previousDueOn && 'This is the date it already has. Choose a different one.'}
              {date !== '' && isPastDay(date) && `This date is before today (${dayLabel(todayUtc8())}).`}
              {date !== '' && t.parentDueOn && date > t.parentDueOn && `Later than its parent task, due ${dayLabel(t.parentDueOn)}. It will be flagged, not changed.`}
            </span>
            <Button
              variant="quiet"
              size="small"
              type="button"
              aria-expanded={reconciling === t.id}
              aria-controls={reconciling === t.id ? 'dr-reconcile' : undefined}
              onClick={() => setReconciling(reconciling === t.id ? null : t.id)}
            >
              This work was finished during the pause<span className="visually-hidden">: {t.title}</span>
            </Button>
          </div>
        );
      },
    },
  ];

  return (
    <>
      <p><a href={base}>Back to the project overview</a></p>
      <h2>Deadline review</h2>
      <p className="meta">
        These tasks were left unfinished when the project paused or closed. Each needs a new, authorised due date before it can restart, or
        confirmation that the work was finished.{!mayPrepare && ' The project manager prepares the new dates; you can approve them here.'}
      </p>
      {error && <Notice tone="error">{error}</Notice>}
      <StatusRegion>{notice && <Notice tone="success" live={false}>{notice}</Notice>}</StatusRegion>
      {!review && !error && <p className="loading">Loading</p>}
      {review && review.tasks.length === 0 && <Empty>No tasks are waiting for a deadline review.</Empty>}
      {review && review.tasks.length > 0 && !mayPrepare && waiting.length === 0 && <Empty>Nothing is waiting for your approval here.</Empty>}
      {review && review.tasks.length > 0 && mayPrepare && (
        <div className="stat-grid">
          <StatTile label="Need a new date" value={String(open.length)} meaning={open.length > 0 ? 'review' : undefined} />
          <StatTile label="Waiting for authorisation" value={String(waiting.length)} />
        </div>
      )}

      {waiting.length > 0 && (
        <Box labelledBy="dr-waiting">
          <div className="settings-box-head">
            <h3 id="dr-waiting" className="box-title">Waiting for authorisation</h3>
            {batches.map((b) => (
              <Button variant={batches.length === 1 ? 'main' : undefined} key={b.batchId} disabled={approving} onClick={() => void approveAll(b)}>
                {approveAllLabel(b, DATES, batches.length > 1)}
              </Button>
            ))}
          </div>
          {waiting.map((r) => (
            <div key={`${r.id}:${r.version}`}>
              <p><strong>{review?.tasks.find((t) => t.id === r.target.id)?.title ?? 'A task'}</strong></p>
              <ChangeRequestPanel request={r} onChanged={changed} />
            </div>
          ))}
        </Box>
      )}

      {review && open.length > 0 && (
        <Box>
          <form className="stack" onSubmit={submit} aria-label="New due dates">
            <h3 className="box-title">New due dates</h3>
            <p className="meta">Each new date is a request: the task restarts with it once it is authorised.</p>
            <DataTable caption="Tasks that need a new due date" columns={columns} rows={open} rowKey={(t) => t.id} empty="No tasks need a new date." />
            <div className="decision">
              <Button variant="main" type="submit" disabled={!anyDate} aria-describedby={anyDate ? undefined : 'dr-send-why'}>Send for authorisation</Button>
              {!anyDate && <span id="dr-send-why" className="hint">Enter at least one new date first.</span>}
            </div>
          </form>
          {/* Its own form, outside "New due dates": sending it never sends the dates typed above (H3). */}
          {reconciling && open.some((t) => t.id === reconciling) && (
            <ReconcileForm
              key={reconciling}
              projectId={project.id}
              task={open.find((t) => t.id === reconciling) as MarkedTask}
              onDone={(m) => { setReconciling(null); changed(m); }}
              onCancel={() => setReconciling(null)}
            />
          )}
        </Box>
      )}
    </>
  );
}

function ReconcileForm({ projectId, task, onDone, onCancel }: { projectId: string; task: MarkedTask; onDone: (message: string) => void; onCancel: () => void }) {
  const [completedOn, setCompletedOn] = useState('');
  const [explanation, setExplanation] = useState('');
  const [evidence, setEvidence] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  // It opens below the table: the focus moves to it, so the person pressing the row's button is taken there.
  useEffect(() => heading.current?.focus(), []);
  async function submit(e: FormEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.post(`/projects/${projectId}/changes`, {
        kind: 'reconcile_completion',
        targetKind: 'task',
        targetId: task.id,
        terms: { completedOn, explanation, ...(evidence ? { evidence } : {}) },
        reason: explanation,
      });
      onDone('Sent for authorisation.');
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form id="dr-reconcile" className="change-form stack" onSubmit={submit} aria-labelledby="dr-reconcile-title">
      <h4 id="dr-reconcile-title" ref={heading} tabIndex={-1} className="box-title">Confirm that {task.title} was finished</h4>
      <DateField label="Finished on" required max={todayUtc8()} value={completedOn} onChange={(e) => setCompletedOn(e.target.value)} />
      <label>
        How it was finished
        <textarea required rows={2} value={explanation} onChange={(e) => setExplanation(e.target.value)} />
      </label>
      <label>
        Evidence (optional text or link)
        <input value={evidence} onChange={(e) => setEvidence(e.target.value)} />
      </label>
      {error && <Notice tone="error">{error}</Notice>}
      <div className="decision">
        <Button variant="main" type="submit" disabled={busy}>Send for authorisation</Button>
        <Button type="button" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
