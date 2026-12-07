import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { ApiError, api } from '../api.ts';
import { type CurrentView, type RequestView, approvalsLine, kindLabel, termsRows, waitingLine } from '../changes.ts';
import { formatWhen } from '../format.ts';
import { approvalNoticeFor } from '../outputs.ts';
import { StatusLabel } from '../ui/StatusLabel.tsx';
import type { Meaning } from '../ui/meanings.ts';
import { descriptionNow } from '../taskPage.ts';
import { useTaskDescription } from './useTaskDescription.ts';
import { AddSubtaskForm, AmendForm, CancelForm, SupersedeForm, type WorkContext, WithdrawForm } from './ChangeForms.tsx';
import { markOfField, personSpokenName } from '../person.ts';
import { DataTable } from '../ui/DataTable.tsx';
import { PersonName } from '../ui/PersonName.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { Box } from '../ui/Box.tsx';
import { DateField } from '../ui/DateField.tsx';

/** A project's waiting change requests (newest first), reloaded on demand. Failing to load them leaves the list empty. */
export function useRequests(projectId: string | undefined): { requests: RequestView[]; reload: () => void; setRequests: (requests: RequestView[]) => void } {
  const [requests, setRequests] = useState<RequestView[]>([]);
  const reload = useCallback(() => {
    if (!projectId) return;
    api.get<{ requests: RequestView[] }>(`/projects/${projectId}/changes?status=pending`).then(
      (r) => setRequests(r.requests),
      () => setRequests([]),
    );
  }, [projectId]);
  useEffect(reload, [reload]);
  return { requests, reload, setRequests };
}

/** The pending request to authorise a given proposal, if there is one. */
export const pendingAuthorisation = (requests: RequestView[], proposalId: string): RequestView | undefined =>
  requests.find((r) => r.status === 'pending' && r.kind === 'authorise_proposal' && r.target.id === proposalId);

/** What the viewer already knows of the request's target, to set beside the proposal. */
function currentFor(request: RequestView, work?: WorkContext, description?: string): CurrentView {
  if (!work) return { description };
  const names = Object.fromEntries(work.people.map((p) => [p.userId, p.displayName]));
  const taskTitles = Object.fromEntries(work.tasks.map((t) => [t.id, t.title]));
  const task = request.target.kind === 'task' ? work.tasks.find((t) => t.id === request.target.id) : undefined;
  const decision = request.target.kind === 'decision' ? work.decisions.find((d) => d.id === request.target.id) : undefined;
  return {
    names,
    subtaskTitles: taskTitles,
    taskTitles,
    ...(task ? { title: task.title, assigneeId: task.assignee.id ?? undefined, dueOn: task.dueOn, description } : {}),
    ...(task && task.plannedStart !== undefined ? { plannedStart: task.plannedStart } : {}),
    ...(task && task.startsAfter !== undefined ? { startsAfter: task.startsAfter.flatMap((l) => (l.id ? [l.id] : [])) } : {}),
    ...(decision ? { statement: decision.statement } : {}),
  };
}

/** The request's state as a label: waiting, authorised, rejected or withdrawn. */
const STATE: Record<string, { meaning: Meaning; word: string }> = {
  pending: { meaning: 'review', word: 'Waiting for authorisation' },
  authorised: { meaning: 'ok', word: 'Authorised' },
  rejected: { meaning: 'failing', word: 'Rejected' },
  withdrawn: { meaning: 'off', word: 'Withdrawn' },
};

const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'That did not work. Try again.');

/**
 * One change request: current and proposed terms side by side, the approvals so far, the reason, and the actions
 * the server says this viewer may take (or why there are none). `onChanged` gets a short message to show.
 */
export function ChangeRequestPanel({ request, work, current, onChanged, projectId, level = 3 }: {
  request: RequestView; work?: WorkContext; onChanged: (message: string) => void; projectId?: string; level?: 3 | 4 | 5;
  /** What the viewer knows of the target now, when it is not a record of the Work tab (a parent's shared item). */
  current?: CurrentView;
}) {
  const Title = `h${level}` as 'h3';
  const [mode, setMode] = useState<'reject' | 'withdraw' | 'revise' | 'accept' | null>(null);
  const [reason, setReason] = useState('');
  const [responsible, setResponsible] = useState('');
  const [reviewOn, setReviewOn] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const amended = request.kind === 'amend_task' && 'description' in request.terms ? request.target.id : null;
  const { description, failed } = useTaskDescription(amended, work?.tasks.find((t) => t.id === amended)?.description);
  const known = request.currentTerms ?? current ?? currentFor(request, work, amended ? descriptionNow(description, failed) : undefined);
  const rows = termsRows(request.kind, request.terms, request.rescheduleReason ? { ...known, rescheduleReason: request.rescheduleReason } : known);
  const pending = request.status === 'pending';

  /** Sends one action; shows the server's refusal if it fails. */
  async function send(path: string, body: object, message: (r: { request: RequestView; applied?: unknown }) => string): Promise<boolean> {
    setError(null);
    setBusy(true);
    try {
      const r = await api.post<{ request: RequestView; applied?: unknown }>(`/changes/${request.id}/${path}`, body);
      setMode(null);
      setReason('');
      onChanged(message(r));
      return true;
    } catch (e) {
      setError(errText(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  const approve = (terms?: object) =>
    send('approve', { version: request.version, ...(terms ? { terms } : {}) }, (r) => (r.applied ? 'Approved: the change has been made.' : `Approved. ${waitingLine(r.request)}.`));
  const needsAcceptanceTerms = request.kind === 'risk_handover';
  const reviseKinds = ['amend_task', 'cancel_task', 'supersede_decision', 'withdraw_decision'];
  const task = request.target.kind === 'task' && work ? work.tasks.find((t) => t.id === request.target.id) : undefined;
  const decision = request.target.kind === 'decision' && work ? work.decisions.find((d) => d.id === request.target.id) : undefined;
  const mayReviseHere = request.mayRevise && !!work && reviseKinds.includes(request.kind) && (task !== undefined || decision !== undefined);
  const anyAction = (request.mayApprove) || mayReviseHere || request.mayWithdraw;

  function reviseForm() {
    if (!work) return null;
    const onSubmit = async (terms: Record<string, unknown>) => send('revise', { terms, reason: String(terms.reason ?? '') }, () => 'Revised. It waits for approval again.');
    const onCancel = () => setMode(null);
    const initial = request.terms;
    if (task && request.kind === 'amend_task') {
      return initial.addSubtask !== undefined ? (
        <AddSubtaskForm task={task} people={work.people} initial={initial} projectId={projectId} hoursPerDay={work.hoursPerDay} onSubmit={onSubmit} onCancel={onCancel} />
      ) : (
        <AmendForm task={task} people={work.people} tasks={work.tasks} initial={initial} projectId={projectId} hoursPerDay={work.hoursPerDay} hasOpenSubtasks={work.tasks.some((x) => x.parentId === task.id && x.status !== 'cancelled')} onSubmit={onSubmit} onCancel={onCancel} />
      );
    }
    if (task && request.kind === 'cancel_task') return <CancelForm task={task} tasks={work.tasks} initial={initial} onSubmit={onSubmit} onCancel={onCancel} />;
    if (decision && request.kind === 'supersede_decision') return <SupersedeForm decision={decision} work={work} initial={initial} onSubmit={onSubmit} onCancel={onCancel} />;
    if (decision && request.kind === 'withdraw_decision') return <WithdrawForm decision={decision} work={work} initial={initial} onSubmit={onSubmit} onCancel={onCancel} />;
    return null;
  }

  async function reasoned(e: FormEvent, path: 'reject' | 'withdraw', done: string) {
    e.preventDefault();
    await send(path, { reason }, () => done);
  }

  return (
    <Box
      as="article"
      className="change-request"
      meaning={STATE[request.status]?.meaning ?? 'review'}
      label={`${kindLabel(request.kind)}, proposed by ${personSpokenName(markOfField(request, 'submittedBy'))}`}
    >
      <div className="settings-box-head">
        <Title className="box-title">{kindLabel(request.kind)}</Title>
        {STATE[request.status] && <StatusLabel meaning={STATE[request.status].meaning} word={STATE[request.status].word} />}
      </div>
      <p className="meta">
        Proposed by <PersonName person={markOfField(request, 'submittedBy')} />, {formatWhen(request.submittedAt)}
        {request.batchId ? ' · part of a group of changes' : ''}
      </p>
      {request.offer && (
        <p>
          From {request.offer.fromProject.name}: <strong>{request.offer.risk.description}</strong> <span className="meta">(severity: {request.offer.risk.severity})</span>
        </p>
      )}
      {request.kind === 'approve_output' && (
        <>
          <p>
            {request.output ? (
              <>
                {projectId ? <a href={`#/projects/${projectId}/outputs/${request.output.id}`}>{request.output.title}</a> : <strong>{request.output.title}</strong>}, version {request.output.versionNo}
              </>
            ) : (
              'An output version you cannot read'
            )}
          </p>
          <Notice tone="warning" live={false}>{approvalNoticeFor(request)}</Notice>
        </>
      )}
      {rows.length > 0 && (
        <DataTable
          caption="What the change would alter"
          captionHidden
          columns={[
            { key: 'what', header: 'What', cell: (r: (typeof rows)[number] & { at: number }) => r.label },
            { key: 'now', header: 'Now', cell: (r) => r.from || '—' },
            { key: 'proposed', header: 'Proposed', cell: (r) => r.to },
          ]}
          rows={rows.map((r, at) => ({ ...r, at }))}
          rowKey={(r) => `${r.at}-${r.label}`}
          empty="Nothing changes."
        />
      )}
      {request.reason && <p>Reason: {request.reason}</p>}
      <p className="meta">{approvalsLine(request)}</p>
      {!pending && (
        <p className="meta">
          {request.status === 'authorised' ? 'Authorised.' : request.status === 'rejected' ? 'Rejected' : request.status === 'withdrawn' ? 'Withdrawn' : request.status}
          {request.outcomeReason ? `: ${request.outcomeReason}` : ''}
        </p>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {pending && mode === null && (
        <div className="decision">
          {request.mayApprove && !needsAcceptanceTerms && (
            <Button variant="main" disabled={busy} onClick={() => void approve()}>Approve</Button>
          )}
          {request.mayApprove && needsAcceptanceTerms && (
            <Button variant="main" onClick={() => setMode('accept')}>Accept the risk</Button>
          )}
          {request.mayApprove && (
            <Button onClick={() => setMode('reject')}>{needsAcceptanceTerms ? 'Decline' : 'Reject'}</Button>
          )}
          {mayReviseHere && <Button onClick={() => setMode('revise')}>Revise</Button>}
          {request.mayWithdraw && <Button variant="danger" onClick={() => setMode('withdraw')}>Withdraw</Button>}
          {!anyAction && request.why && <span className="meta">{request.why}</span>}
        </div>
      )}
      {mode === 'accept' && (
        <form
          className="inline-form stack"
          aria-label="Accept the risk"
          onSubmit={(e) => {
            e.preventDefault();
            void approve({ responsibleId: responsible, reviewOn });
          }}
        >
          <label>
            Risk Responsible Person
            <select required value={responsible} onChange={(e) => setResponsible(e.target.value)}>
              <option value="">Choose a person</option>
              {(work?.people ?? []).map((p) => (
                <option key={p.userId} value={p.userId}>{p.displayName}</option>
              ))}
            </select>
          </label>
          <DateField label="Review date" required value={reviewOn} onChange={(e) => setReviewOn(e.target.value)} />
          <Button type="submit" variant="main" disabled={busy}>Accept</Button>
          <Button type="button" onClick={() => setMode(null)}>Cancel</Button>
        </form>
      )}
      {(mode === 'reject' || mode === 'withdraw') && (
        <form
          className="inline-form"
          aria-label={mode === 'reject' ? 'Reject this change' : 'Withdraw this change'}
          onSubmit={(e) => void reasoned(e, mode, mode === 'reject' ? 'Rejected.' : 'Withdrawn.')}
        >
          <label>
            Reason <input required value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <Button type="submit" variant={mode === 'reject' ? 'plain' : 'danger'} disabled={busy}>{mode === 'reject' ? 'Reject' : 'Withdraw'}</Button>
          <Button type="button" onClick={() => setMode(null)}>Cancel</Button>
        </form>
      )}
      {mode === 'revise' && reviseForm()}
    </Box>
  );
}
