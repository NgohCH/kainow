import { type FormEvent, type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Box } from '../ui/Box.tsx';
import { SidePanel } from '../ui/SidePanel.tsx';
import { type FocusBack, type RowForm, type RowFormKind, closeRowForm, openRowForm } from '../ui/rowForm.ts';
import { Button } from '../ui/Button.tsx';
import { DataTable, type Column } from '../ui/DataTable.tsx';
import { StatusLabel } from '../ui/StatusLabel.tsx';
import { QuarantineNote, ReportSecret } from './ReportSecret.tsx';
import { ApiError, api, type DueReading } from '../api.ts';
import { formatWhen } from '../format.ts';
import { recordHref } from '../proposalLinks.ts';
import { AuthoriseForm, DescriptionField, type Person } from './AuthoriseForm.tsx';
import { type AlreadyAuthorised, type ProposedSubtask, alreadyAuthorisedLine, manyCandidates } from '../authoriseMany.ts';
import type { CopiedFrom } from '../duplicate.ts';
import { AuthoriseSeveral } from './AuthoriseSeveral.tsx';
import { CopiedFromLabel } from './CopiedFromLabel.tsx';
import { useFocusItem } from './useFocusItem.ts';
import { ChangeRequestPanel, pendingAuthorisation, useRequests } from './ChangeRequest.tsx';
import { waitingLine, type RequestView } from '../changes.ts';
import { dayLabel } from '../dashboard.ts';
import { type SavedViews, useSavedView } from '../ui/useSavedView.ts';
import { type PickerTask, nameStartIds } from '../ui/startsAfterPicker.ts';
import { MilestoneField, NoStartForMilestone, PlannedStartField, StartsAfterField } from './ChangeForms.tsx';
import { EstimateField } from './EstimateField.tsx';
import { formatEstimate, readEstimateBox } from '../estimate.ts';
import { todayUtc8 } from '../changes.ts';
import type { ProposalPrefill } from '../contracts.ts';
import { REPEATING_LIMITS, type Recurrence, type RecurrenceForm, describeRule, emptyRecurrence, readRecurrenceForm } from '../series.ts';
import { RepeatsFields } from './RepeatingTasks.tsx';
import { Notice } from '../ui/Notice.tsx';
import { StatusRegion } from '../ui/StatusRegion.tsx';
import { Empty } from '../ui/Empty.tsx';
import { DateField } from '../ui/DateField.tsx';
import { personLabel } from '../person.ts';
import { dueWords } from '../proposeTask.ts';

type Kind = 'action' | 'decision' | 'question' | 'risk';
interface Proposal {
  /** "Possible credential removed — awaiting check" while this is a possible copy masked at once (history spec 7.4). */
  quarantineLabel?: string | null;
  id: string;
  kind: Kind;
  text: string;
  description: string | null;
  owner: string | null;
  due: string | null;
  proposedBy: string;
  proposedAt: string;
  reviewStatus: 'pending' | 'approved' | 'rejected';
  rejectReason: string | null;
  label: string;
  record: { kind: string; id: string } | null;
  /** The record is in view today: it can be linked to. */
  recordOpens?: boolean;
  dueReading: DueReading;
  /** Carried over by duplicating a project (D140): where from, and the subtasks to create with it. */
  copiedFrom?: CopiedFrom;
  proposedSubtasks?: ProposedSubtask[] | null;
  /** The proposer's planned start, and the tasks it is to start after as raw ids (named from the task list). */
  plannedStart?: string | null;
  startsAfter?: string[] | null;
  /** The proposer's estimate in hours (D160). */
  effortHours?: number | null;
  /** Proposed as a milestone (D159). */
  isMilestone?: boolean;
  /** Set on a row imported from a task list: it is reviewed with its batch, not here (D161). */
  importBatchId?: string | null;
  /** A repeating action (D163): authorising it authorises the series. */
  recurrence?: Recurrence | null;
}

// The stored kind `action` is a task everywhere else in the interface, so it is worded "Task" here too (U05).
const KIND_LABEL: Record<Kind, string> = { action: 'Task', decision: 'Decision', question: 'Question', risk: 'Risk' };

/** People's own proposals, without a discussion source: propose, and (Owner or Sponsor) authorise or reject. */
export function HumanProposals({
  projectId,
  canPropose,
  canReview,
  people,
  meId,
  focusId,
  prefill,
  onPrefillUsed,
  views,
}: {
  projectId: string;
  /** The person's saved view choice (D181): in full, or a compact table of one line each. */
  views?: SavedViews;
  canPropose: boolean;
  canReview: boolean;
  people: Person[];
  meId: string;
  focusId?: string;
  /** "Propose as task" from the project's Contract section: opens the form with these first fields filled in. */
  prefill?: ProposalPrefill | null;
  onPrefillUsed?: () => void;
}) {
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const shape = useSavedView('proposals', views);
  const compact = shape.value === 'compact';
  const [error, setError] = useState<string | null>(null);
  // A refusal of Authorise or Reject is shown inside the side panel: the page behind a modal panel is not seen (H2).
  const [panelError, setPanelError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'success' | 'warning'; body: ReactNode } | null>(null);
  // Proposals already authorised or rejected are folded below the ones waiting (M6); open when the address names one.
  const [showDecided, setShowDecided] = useState(false);
  const [open, setOpen] = useState(false);
  const [several, setSeveral] = useState(false);
  const severalButton = useRef<HTMLButtonElement>(null);
  const [form, setForm] = useState({ kind: 'action' as Kind, text: '', description: '', owner: '', due: '', plannedStart: '', startsAfter: [] as string[], estimate: '' });
  const [hoursPerDay, setHoursPerDay] = useState(8);
  useEffect(() => {
    if (!prefill || !canPropose) return;
    setForm((f) => ({ ...f, kind: 'action', text: prefill.text, due: prefill.due }));
    setOpen(true);
    requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('form[aria-label="Propose something"] textarea')?.focus());
    onPrefillUsed?.();
  }, [prefill, canPropose, onPrefillUsed]);
  // Repeats (D163): off by default; on, the action becomes a repeating task.
  const [repeats, setRepeats] = useState(false);
  // "This is a milestone" (D159): off by default; a milestone has no planned start and does not repeat.
  const [milestone, setMilestone] = useState(false);
  const [recurrence, setRecurrence] = useState<RecurrenceForm>(emptyRecurrence());
  // The project's tasks, to choose what an action starts after and to name the links proposed (never a raw id).
  const [tasks, setTasks] = useState<PickerTask[]>([]);
  const [rowForm, setRowForm] = useState<RowForm>(null);
  const [reason, setReason] = useState('');
  const { requests, reload: reloadRequests } = useRequests(projectId);

  const load = useCallback(() => {
    api.get<{ proposals: Proposal[] }>(`/projects/${projectId}/proposals`).then((r) => setProposals(r.proposals.filter((p) => !p.importBatchId)), (e: Error) => setError(e.message));
    api.get<{ tasks: PickerTask[]; hoursPerDay?: number }>(`/projects/${projectId}/records`).then((r) => { setTasks(r.tasks); setHoursPerDay(r.hoursPerDay ?? 8); }, () => setTasks([]));
    reloadRequests();
  }, [projectId, reloadRequests]);
  useEffect(load, [load]);
  const waitingRows = useMemo(() => proposals.filter((p) => p.reviewStatus === 'pending'), [proposals]);
  const decidedRows = useMemo(() => proposals.filter((p) => p.reviewStatus !== 'pending'), [proposals]);
  const focusDecided = !!focusId && decidedRows.some((p) => p.id === focusId);
  useEffect(() => {
    if (focusDecided) setShowDecided(true);
  }, [focusDecided]);
  useFocusItem(focusId, proposals.length > 0 && (!focusDecided || showDecided));

  const candidates = useMemo(() => manyCandidates(proposals, new Set(requests.filter((r) => r.kind === 'authorise_proposal' && r.status === 'pending').map((r) => r.target.id))), [proposals, requests]);

  /** Typed terms are not thrown away unasked; what is unsaved elsewhere on the page stays guarded. */
  const mayCloseSeveral = useRef(() => true);
  function closeSeveral() {
    if (!mayCloseSeveral.current()) return;
    setSeveral(false);
    severalButton.current?.focus();
  }

  /** `inPanel`: the work was started in a side panel, so a refusal is shown there, and the list is read again. */
  async function run(work: () => Promise<unknown>, done: string | ((result: unknown) => NonNullable<typeof notice>), inPanel = false) {
    setError(null);
    setPanelError(null);
    setNotice(null);
    try {
      const result = await work();
      setNotice(typeof done === 'string' ? { tone: 'success', body: done } : done(result));
      load();
      return true;
    } catch (e) {
      const said = e instanceof ApiError ? e.message : 'That did not work. Try again.';
      if (inPanel) {
        setPanelError(said);
        // Someone else may have authorised, rejected or withdrawn it meanwhile: the list shows where it now stands.
        load();
      } else setError(said);
      return false;
    }
  }

  /** What authorising one proposal answered: made now, already made by someone (H1), or waiting for more approvers. */
  const authorisedNotice = (r: { request?: RequestView; record?: { kind: string; id: string }; alreadyAuthorised?: AlreadyAuthorised }): NonNullable<typeof notice> => {
    if (r.request) return { tone: 'success', body: `${waitingLine(r.request)}. Another Owner or Sponsor can approve it here.` };
    if (r.alreadyAuthorised && r.record) {
      return {
        tone: 'warning',
        body: <>{alreadyAuthorisedLine(r.alreadyAuthorised, meId)} <a href={recordHref(projectId, r.record)}>Open what was authorised</a></>,
      };
    }
    return { tone: 'success', body: 'Authorised: it is now on the Work tab.' };
  };

  // A form opens below the table, titled with its row: focus moves to it, and back to the row's button (or the row) after.
  // Only one form is open at a time (ui/rowForm.ts); opening another closes the first.
  const returnFocus = useRef<FocusBack>(null);
  const openForm = (kind: RowFormKind, id: string) => {
    setReason('');
    setPanelError(null);
    setRowForm((f) => openRowForm(f, kind, id));
  };
  const closeForm = (kind: RowFormKind, id: string, outcome: 'cancel' | 'done') => {
    setPanelError(null);
    const closed = closeRowForm(rowForm, { kind, id }, outcome);
    returnFocus.current = closed.focus;
    setRowForm(closed.form);
  };
  const authorising = rowForm?.kind === 'authorise' ? rowForm.id : null;
  const rejecting = rowForm?.kind === 'reject' ? rowForm.id : null;
  const reporting = rowForm?.kind === 'report' ? rowForm.id : null;
  useEffect(() => {
    if (rowForm) {
      // The report form moves focus into itself.
      if (rowForm.kind !== 'report') document.getElementById(`row-form-${rowForm.id}`)?.focus();
      return;
    }
    const back = returnFocus.current;
    if (!back) return;
    returnFocus.current = null;
    (document.getElementById(back.elementId) ?? document.getElementById(back.fallbackId))?.focus();
  }, [rowForm]);

  const columns: Column<Proposal>[] = [
    { key: 'kind', header: 'Kind', cell: (p) => <span className={`kind kind-${p.kind}`}>{KIND_LABEL[p.kind]}</span> },
    {
      key: 'what', header: 'What', rowHeader: true, wide: true,
      cell: (p) => (
        <>
          {p.isMilestone && <span className="meta"><span aria-hidden="true">◆ </span>Milestone</span>}
          <strong>{p.text}</strong>
          {!compact && p.description && <p className="task-description">{p.description}</p>}
          {!compact && p.proposedSubtasks && p.proposedSubtasks.length > 0 && (
            <details>
              <summary>{p.proposedSubtasks.length} {p.proposedSubtasks.length === 1 ? 'subtask' : 'subtasks'}</summary>
              <ul>
                {p.proposedSubtasks.map((s, i) => (
                  <li key={i}>{s.title}{s.due ? ` (by ${s.due})` : ''}{s.effortHours ? ` · estimate: ${formatEstimate(s.effortHours, hoursPerDay)}` : ''}{s.description && <p className="task-description">{s.description}</p>}</li>
                ))}
              </ul>
            </details>
          )}
          <QuarantineNote text={p.quarantineLabel} />
          {!compact && <span className="meta">
            {p.label}
            {p.copiedFrom && <> · <CopiedFromLabel from={p.copiedFrom} /></>}
            {p.owner ? ` · who: ${p.owner}` : ''}
            {p.due ? ` · by when: ${p.due}` : ''}
            {p.plannedStart ? ` · planned start: ${dayLabel(p.plannedStart)}` : ''}
            {p.effortHours ? ` · estimate: ${formatEstimate(p.effortHours, hoursPerDay)}` : ''}
            {p.recurrence ? ` · repeats ${describeRule(p.recurrence.rule, p.recurrence.end)}` : ''}
            {p.startsAfter && p.startsAfter.length > 0 ? ` · starts after: ${nameStartIds(p.startsAfter, tasks).join(', ')}` : ''}
          </span>}
        </>
      ),
    },
    { key: 'by', header: 'Proposed by', nowrap: compact, sortValue: (p) => p.proposedBy.toLowerCase(), cell: (p) => p.proposedBy },
    { key: 'when', header: 'When', nowrap: compact, sortValue: (p) => p.proposedAt, cell: (p) => (compact ? dayLabel(p.proposedAt.slice(0, 10)) : formatWhen(p.proposedAt)) },
    {
      key: 'status', header: 'Status',
      cell: (p) =>
        p.reviewStatus === 'rejected' ? (
          <>
            <StatusLabel meaning="failing" word="Rejected" />
            <span className="meta">{p.rejectReason}</span>
          </>
        ) : p.reviewStatus === 'approved' ? (
          <>
            <StatusLabel meaning="ok" word="Authorised" />
            {p.record && !p.recordOpens && <span className="meta">authorised (see the Work tab)</span>}
          </>
        ) : (
          <StatusLabel meaning="review" />
        ),
    },
    {
      key: 'actions', header: 'Actions', wide: true,
      cell: (p) => (
        <div className="row-actions">
          {canReview && p.reviewStatus === 'pending' && authorising !== p.id && rejecting !== p.id && !pendingAuthorisation(requests, p.id) && (
            <>
              <Button id={`authorise-${p.id}`} size="small" onClick={() => openForm('authorise', p.id)}>Authorise<span className="visually-hidden"> “{p.text}”</span></Button>
              <Button id={`reject-${p.id}`} size="small" variant="danger" onClick={() => openForm('reject', p.id)}>Reject<span className="visually-hidden"> “{p.text}”</span></Button>
            </>
          )}
          <RowMore id={`more-${p.id}`} title={p.text}>
            {(close) => (
              <>
                {p.record && p.recordOpens && (
                  <li><a href={recordHref(projectId, p.record)}>authorised: open the {p.record.kind}<span className="visually-hidden"> “{p.text}”</span></a></li>
                )}
                <li>
                  <Button variant="quiet" aria-label="Report a suspected secret in this proposal" onClick={() => { close(); openForm('report', p.id); }}>
                    Report a suspected secret
                  </Button>
                </li>
              </>
            )}
          </RowMore>
        </div>
      ),
    },
  ];

  async function propose(e: FormEvent) {
    e.preventDefault();
    const action = form.kind === 'action';
    const estimate = action ? readEstimateBox(form.estimate, hoursPerDay) : { hours: null, error: null };
    if (estimate.error) return setError(estimate.error);
    const repeating = action && repeats ? readRecurrenceForm(recurrence) : null;
    if (repeating?.error) return setError(repeating.error);
    const body = {
      // Who and by when come from the people list and the date box: the exact name and the date in words, so
      // Authorise starts with them filled in (U05).
      kind: form.kind, text: form.text, owner: action ? (people.find((x) => x.userId === form.owner)?.displayName ?? '') : form.owner, due: action ? dueWords(form.due) : form.due,
      description: action ? form.description : undefined,
      ...(action && !repeating && !milestone && form.plannedStart ? { plannedStart: form.plannedStart } : {}),
      ...(action && !repeating && milestone ? { isMilestone: true } : {}),
      ...(action && !repeating && form.startsAfter.length > 0 ? { startsAfter: form.startsAfter } : {}),
      ...(estimate.hours !== null ? { effortHours: estimate.hours } : {}),
      ...(repeating?.recurrence ? { recurrence: repeating.recurrence } : {}),
    };
    if (await run(() => api.post(`/projects/${projectId}/proposals`, body), 'Proposed. The Owner or a Sponsor reviews it.')) {
      setOpen(false);
      setForm({ kind: 'action', text: '', description: '', owner: '', due: '', plannedStart: '', startsAfter: [], estimate: '' });
      setRepeats(false);
      setMilestone(false);
      setRecurrence(emptyRecurrence());
    }
  }

  return (
    <section aria-labelledby="human-proposals-heading">
      <div className="row">
        <h2 id="human-proposals-heading">Proposals from people</h2>
        {canReview && (candidates.length > 1 || several) && (
          <Button ref={severalButton} variant="quiet" onClick={() => (several ? closeSeveral() : setSeveral(true))} aria-expanded={several}>
            {several ? 'Close authorise several' : 'Authorise several'}
          </Button>
        )}
        {canPropose && (
          <Button variant="quiet" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
            {open ? 'Close' : 'Propose something'}
          </Button>
        )}
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      <StatusRegion>{notice && <Notice tone={notice.tone} live={false}>{notice.body}</Notice>}</StatusRegion>
      {several && canReview && (
        <AuthoriseSeveral
          projectId={projectId}
          proposals={candidates}
          people={people}
          onDone={load}
          onClose={closeSeveral}
          mayClose={mayCloseSeveral}
        />
      )}
      {open && (
        <Box><form className="stack" onSubmit={propose} aria-label="Propose something">
          <label>
            Kind
            <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as Kind })}>
              {(Object.keys(KIND_LABEL) as Kind[]).map((k) => (
                <option key={k} value={k}>
                  {KIND_LABEL[k]}
                </option>
              ))}
            </select>
          </label>
          <label>
            What you propose
            <textarea required rows={3} maxLength={2000} value={form.text} onChange={(e) => setForm({ ...form, text: e.target.value })} />
          </label>
          {form.kind === 'action' && <DescriptionField value={form.description} onChange={(description) => setForm({ ...form, description })} />}
          {form.kind === 'action' && (
            <div className="grid-2">
              <label>
                Who (optional)
                <select value={form.owner} onChange={(e) => setForm({ ...form, owner: e.target.value })}>
                  <option value="">Not decided yet</option>
                  {[...people].sort((a, b) => a.displayName.localeCompare(b.displayName)).map((x) => <option key={x.userId} value={x.userId}>{personLabel(x)}</option>)}
                </select>
              </label>
              <DateField label="By when (optional)" value={form.due} onChange={(e) => setForm({ ...form, due: e.target.value })} />
            </div>
          )}
          {form.kind === 'action' && (
            <>
              {/* A repeating task has no planned start and can't start after other tasks: shown disabled, with why. */}
              <MilestoneField checked={milestone} onChange={setMilestone} blocked={repeats ? "A repeating task can't be a milestone." : null} />
              <fieldset className="plain-fieldset" disabled={repeats} aria-describedby={repeats ? 'repeats-limits' : undefined}>
                {milestone ? <NoStartForMilestone /> : <PlannedStartField value={repeats ? '' : form.plannedStart} onChange={(plannedStart) => setForm({ ...form, plannedStart })} dueOn="" warnPast={false} />}
                <StartsAfterField tasks={tasks} selfId={null} chosen={repeats ? [] : form.startsAfter} onChange={(startsAfter) => setForm({ ...form, startsAfter })} />
              </fieldset>
              <EstimateField value={form.estimate} onChange={(estimate) => setForm({ ...form, estimate })} hoursPerDay={hoursPerDay} />
              <label className="choice">
                <input type="checkbox" role="switch" checked={repeats} disabled={milestone && !repeats} aria-describedby={milestone && !repeats ? 'repeats-milestone' : undefined} onChange={(e) => setRepeats(e.target.checked)} /> Repeats
              </label>
              {milestone && !repeats && <p id="repeats-milestone" className="hint">A milestone doesn&apos;t repeat.</p>}
              {repeats && (
                <>
                  <p id="repeats-limits" className="meta">{REPEATING_LIMITS} The first due date is set when it is authorised.</p>
                  <RepeatsFields value={recurrence} onChange={setRecurrence} start={/^\d{4}-\d{2}-\d{2}$/.test(form.due.trim()) ? form.due.trim() : todayUtc8()} />
                </>
              )}
            </>
          )}
          <Button type="submit" variant="main">Propose</Button>
          <p className="meta">It is labelled "Human proposal — no discussion source" with your name, and becomes a record only when the Owner or a Sponsor authorises it.</p>
        </form></Box>
      )}
      {proposals.length === 0 ? (
        <Empty>None yet.</Empty>
      ) : (
        <>
        <div className="table-filters">
          <label>
            View
            <select value={shape.value} disabled={shape.disabled} onChange={(e) => shape.choose(e.target.value === 'compact' ? 'compact' : 'full')}>
              <option value="full">Full details</option>
              <option value="compact">Compact table</option>
            </select>
          </label>
          {shape.error && <span className="field-error">{shape.error}</span>}
        </div>
        <div className={compact ? 'proposals-table proposals-compact' : 'proposals-table'}>
          {/* Waiting first; those already authorised or rejected are folded below (M6). */}
          {waitingRows.length === 0 ? (
            <Empty>None waiting for review.</Empty>
          ) : (
            <DataTable
              caption="Proposals from people waiting for review"
              captionHidden
              columns={columns}
              rows={waitingRows}
              rowKey={(p) => p.id}
              rowId={(p) => `item-${p.id}`}
              empty="None waiting for review."
            />
          )}
          {decidedRows.length > 0 && (
            <details className="decided-proposals" open={showDecided} onToggle={(e) => setShowDecided(e.currentTarget.open)}>
              <summary>Already authorised or rejected ({decidedRows.length})</summary>
              {showDecided && (
                <DataTable
                  caption="Proposals from people already authorised or rejected"
                  captionHidden
                  columns={columns}
                  rows={decidedRows}
                  rowKey={(p) => p.id}
                  rowId={(p) => `item-${p.id}`}
                  empty="None yet."
                />
              )}
            </details>
          )}
          <div className="row-forms">
            {proposals.map((p) => {
              const waiting = p.reviewStatus === 'pending' ? pendingAuthorisation(requests, p.id) : undefined;
              return (
                <div key={p.id} className="row-form-group">
                  {waiting && (
                    <Box title={p.text} headingLevel={3}>
                      <ChangeRequestPanel
                        request={waiting as RequestView}
                        current={{ taskTitles: Object.fromEntries(tasks.map((t) => [t.id, t.title])) }}
                        level={4}
                        onChanged={(m) => void run(async () => undefined, m)}
                      />
                    </Box>
                  )}
                  {/* Authorise opens beside the table, so the row pressed stays in view (U06). */}
                  {authorising === p.id && !waiting && (
                    <SidePanel title={`Authorise: ${p.text}`} onClose={() => closeForm('authorise', p.id, 'cancel')}>
                        {panelError && <Notice tone="error" role="alert">{panelError}</Notice>}
                        <AuthoriseForm
                          kind={p.kind}
                          text={p.text}
                          owner={p.owner}
                          description={p.description}
                          copiedSubtasks={p.proposedSubtasks ?? undefined}
                          plannedStart={p.plannedStart ?? null}
                          startsAfter={p.startsAfter ?? []}
                          effortHours={p.effortHours ?? null}
                          isMilestone={p.isMilestone === true}
                          offerMilestone
                          hoursPerDay={hoursPerDay}
                          tasks={tasks}
                          due={p.dueReading}
                          people={people}
                          meId={meId}
                          projectId={projectId}
                          repeats={p.recurrence ? describeRule(p.recurrence.rule, p.recurrence.end) : null}
                          onSubmit={async (body) => {
                            const ok = await run(
                              () => api.post<{ request?: RequestView }>(`/proposals/${p.id}/authorise`, body),
                              (r) => authorisedNotice(r as Parameters<typeof authorisedNotice>[0]),
                              true,
                            );
                            if (ok) closeForm('authorise', p.id, 'done');
                            return ok;
                          }}
                          onCancel={() => closeForm('authorise', p.id, 'cancel')}
                        />
                    </SidePanel>
                  )}
                  {rejecting === p.id && (
                    <SidePanel title={`Reject: ${p.text}`} onClose={() => closeForm('reject', p.id, 'cancel')}>
                        {panelError && <Notice tone="error" role="alert">{panelError}</Notice>}
                        <form
                          className="inline-form"
                          onSubmit={async (e) => {
                            e.preventDefault();
                            if (await run(() => api.post(`/proposals/${p.id}/reject`, { reason }), 'Rejected.', true)) {
                              closeForm('reject', p.id, 'done');
                              setReason('');
                            }
                          }}
                        >
                          <label>
                            Reason <input required value={reason} onChange={(e) => setReason(e.target.value)} />
                          </label>
                          <Button type="submit" variant="danger">Reject</Button>
                          <Button
                            onClick={() => closeForm('reject', p.id, 'cancel')}
                          >
                            Cancel
                          </Button>
                        </form>
                    </SidePanel>
                  )}
                  {/* Held here, not in the ⋯ list, so the form and its confirmation outlast the list closing. */}
                  <div className="report-host">
                    {reporting === p.id && <p className="meta"><strong>{p.text}</strong></p>}
                    <ReportSecret
                      projectId={projectId}
                      kind="human_proposal"
                      id={p.id}
                      label="this proposal"
                      hideButton
                      open={reporting === p.id}
                      onOpenChange={(o) => (o ? openForm('report', p.id) : closeForm('report', p.id, 'cancel'))}
                      onReported={() => void load()}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        </>
      )}
    </section>
  );
}

/** The "⋯" disclosure of a row: a button that shows or hides a short list (not a menu). Escape closes it and returns focus to the button. */
function RowMore({ id, title, children }: { id: string; title: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const listId = useId();
  return (
    <div
      className="row-more"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          setOpen(false);
          button.current?.focus();
        }
      }}
    >
      <Button id={id} ref={button} size="small" variant="quiet" aria-expanded={open} aria-controls={open ? listId : undefined} aria-label={`More for ${title}`} onClick={() => setOpen((o) => !o)}>
        <span aria-hidden="true">⋯</span>
      </Button>
      {open && <ul id={listId} role="list" className="plain row-more-list">{children(() => setOpen(false))}</ul>}
    </div>
  );
}
