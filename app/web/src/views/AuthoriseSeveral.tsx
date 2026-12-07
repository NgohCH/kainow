import { type MutableRefObject, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, api } from '../api.ts';
import { type ItemTerms, type ManyProposal, type ManyResult, type SubtaskTerms, MAX_AT_ONCE, buildItems, isTyped, itemProblem, resultLine, startItem } from '../authoriseMany.ts';
import type { CopiedFrom } from '../duplicate.ts';
import { type RowResult, authoriseLabel } from '../imports.ts';
import { dayLabel } from '../dashboard.ts';
import { formatEstimate } from '../estimate.ts';
import { useAddressCheck } from '../ui/OutsideInviteNotice.tsx';
import { recordHref } from '../proposalLinks.ts';
import { DataTable, type Column } from '../ui/DataTable.tsx';
import { StatusLabel } from '../ui/StatusLabel.tsx';
import { leaveGuard } from '../ui/leaveGuard.ts';
import { useLeaveGuard } from '../ui/useLeaveGuard.ts';
import { Assignee, type Person } from './AuthoriseForm.tsx';
import { CopiedFromLabel } from './CopiedFromLabel.tsx';
import { QuarantineNote } from './ReportSecret.tsx';
import { Box } from '../ui/Box.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';

export interface SeveralProposal extends ManyProposal {
  description: string | null;
  proposedBy: string;
  copiedFrom?: CopiedFrom;
  quarantineLabel?: string | null;
}
interface Draft { on: boolean; terms: ItemTerms }
type Edit = (id: string, change: (d: Draft) => Draft) => void;

/** One waiting action: its terms show once it is ticked. Drawn again only when it changes itself. */
const Item = memo(function Item({ projectId, proposal: p, draft, people, error, showNeeds, edit }: { projectId: string; proposal: SeveralProposal; draft: Draft; people: Person[]; error: string | undefined; showNeeds: boolean; edit: Edit }) {
  const terms = (change: Partial<ItemTerms>) => edit(p.id, (d) => ({ ...d, terms: { ...d.terms, ...change } }));
  const sub = (i: number, change: Partial<SubtaskTerms>) => edit(p.id, (d) => ({ ...d, terms: { ...d.terms, subtasks: d.terms.subtasks.map((x, j) => (j === i ? { ...x, ...change } : x)) } }));
  const needs = draft.on ? itemProblem(draft.terms) : null;
  return (
    <li className="many-item" id={`many-${p.id}`} tabIndex={-1}>
      <label className="check">
        <input type="checkbox" checked={draft.on} onChange={(e) => edit(p.id, (d) => ({ ...d, on: e.target.checked }))} />
        <strong>{p.text}</strong>
      </label>
      <QuarantineNote text={p.quarantineLabel} />
      <span className="meta">
        {p.copiedFrom ? <><CopiedFromLabel from={p.copiedFrom} />, by {p.proposedBy}</> : `Proposed by ${p.proposedBy}`}
        {p.owner ? ` · who: ${p.owner}` : ''}
        {p.due ? ` · by when: ${p.due}` : ''}
        {draft.terms.subtasks.length > 0 ? ` · ${draft.terms.subtasks.length} ${draft.terms.subtasks.length === 1 ? 'subtask' : 'subtasks'}` : ''}
      </span>
      {error && <Notice tone="error" live={false}>Not authorised: {error}</Notice>}
      {draft.on && (
        <>
          {p.description && <p className="task-description">{p.description}</p>}
          <div className="grid-2">
            <Assignee label="Assignee" projectId={projectId} people={people} value={draft.terms.assignee} onChange={(assignee) => terms({ assignee })} email={draft.terms.email} onEmail={(email) => terms({ email })} />
            <label>
              Due date
              <input type="date" required value={draft.terms.dueOn} onChange={(e) => terms({ dueOn: e.target.value })} />
            </label>
          </div>
          {draft.terms.subtasks.map((s, i) => (
            <fieldset key={i} className="subtask-row">
              <legend>Subtask {i + 1}</legend>
              <label className="check">
                <input type="checkbox" checked={s.on} onChange={(e) => sub(i, { on: e.target.checked })} /> Create “{s.title}”
              </label>
              {s.on && (
                <>
                  {s.description && <p className="task-description">{s.description}</p>}
                  <div className="grid-2">
                    <Assignee label="Assignee of the subtask" projectId={projectId} people={people} value={s.assignee} onChange={(assignee) => sub(i, { assignee })} email={s.email} onEmail={(email) => sub(i, { email })} />
                    <label>
                      Due date of the subtask
                      <input type="date" required value={s.dueOn} onChange={(e) => sub(i, { dueOn: e.target.value })} />
                    </label>
                  </div>
                </>
              )}
            </fieldset>
          ))}
          {showNeeds && needs && <Notice tone="error" live={false}>{needs}</Notice>}
        </>
      )}
    </li>
  );
});

/**
 * Authorises several waiting actions at once (D140), each with its own assignee and due date and each on its own: one
 * that is refused undoes none of the others, stays ticked with what was typed, and says why.
 */
export function AuthoriseSeveral({ projectId, proposals, people, onDone, onClose, mayClose }: {
  projectId: string;
  proposals: SeveralProposal[];
  people: Person[];
  onDone: () => void;
  onClose: () => void;
  /** Filled with the question to ask before closing: true when nothing typed here would be lost, or the person agrees. */
  mayClose: MutableRefObject<() => boolean>;
}) {
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [results, setResults] = useState<Array<{ result: ManyResult; text: string }>>([]);
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const resultBox = useRef<HTMLDivElement>(null);

  const starts = useMemo(() => new Map(proposals.map((p) => [p.id, { on: false, terms: startItem(p, people) }])), [proposals, people]);
  const draftOf = (id: string): Draft => drafts[id] ?? (starts.get(id) as Draft);
  const startsRef = useRef(starts);
  startsRef.current = starts;
  const edit = useCallback<Edit>((id, change) => setDrafts((d) => ({ ...d, [id]: change(d[id] ?? (startsRef.current.get(id) as Draft)) })), []);
  const chooseAll = (on: boolean) => setDrafts((d) => ({ ...d, ...Object.fromEntries(proposals.map((p, i) => [p.id, { ...(d[p.id] ?? (starts.get(p.id) as Draft)), on: on && i < MAX_AT_ONCE }])) }));

  const chosen = proposals.filter((p) => draftOf(p.id).on);
  const waiting = chosen.filter((p) => itemProblem(draftOf(p.id).terms) !== null);
  const typed = proposals.some((p) => drafts[p.id] !== undefined && isTyped(drafts[p.id], (starts.get(p.id) as Draft).terms));
  useLeaveGuard(typed);
  useEffect(() => {
    mayClose.current = () => !typed || leaveGuard.mayDiscard('What you typed here has not been saved and will be lost. Close it?');
  }, [mayClose, typed]);
  useEffect(() => {
    if (results.length > 0) resultBox.current?.focus();
  }, [results]);

  async function submit() {
    setTried(true);
    setError(null);
    if (waiting.length > 0) {
      const first = document.getElementById(`many-${waiting[0].id}`);
      first?.scrollIntoView({ block: 'center' });
      first?.focus({ preventScroll: true });
      return;
    }
    setBusy(true);
    setResults([]);
    try {
      const titles = new Map(chosen.map((p) => [p.id, p.text]));
      const r = await api.post<{ results: ManyResult[] }>(`/projects/${projectId}/proposals/authorise-many`, { items: buildItems(chosen.map((p) => [p.id, draftOf(p.id).terms])) });
      setResults(r.results.map((result) => ({ result, text: titles.get(result.proposalId) ?? 'A proposal' })));
      const done = new Set(r.results.filter((x) => x.ok).map((x) => x.proposalId));
      setDrafts((d) => Object.fromEntries(Object.entries(d).filter(([id]) => !done.has(id))));
      setTried(false);
      onDone();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'That did not work. Try again.');
      onDone();
    } finally {
      setBusy(false);
    }
  }

  const failures = new Map(results.flatMap(({ result }) => (result.ok ? [] : [[result.proposalId, result.error] as const])));
  const ok = results.filter((r) => r.result.ok).length;
  return (
    <Box labelledBy="several-heading">
      <h3 id="several-heading" className="box-title">Authorise several actions</h3>
      <p className="meta">Each ticked action needs its own assignee and due date. Each is authorised on its own: one that fails does not undo the others. Where the project needs more than one approval, they wait for the others first.</p>
      {results.length > 0 && (
        <div ref={resultBox} tabIndex={-1} role="status">
          <p><strong>{ok} of {results.length} accepted.</strong></p>
          <ul>
            {results.map(({ result, text }) => (
              <li key={result.proposalId}>
                <StatusLabel meaning={!result.ok ? 'failing' : 'waiting' in result ? 'review' : 'ok'} word={resultLine(result).word} />{' '}
                {result.ok && 'record' in result ? <a href={recordHref(projectId, result.record)}>{text}</a> : text}. {resultLine(result).detail}
              </li>
            ))}
          </ul>
        </div>
      )}
      {proposals.length === 0 ? (
        <p className="meta">No action from people is waiting.</p>
      ) : (
        <>
          <div className="dup-tools">
            <Button type="button" onClick={() => chooseAll(true)}>{proposals.length > MAX_AT_ONCE ? `Select the first ${MAX_AT_ONCE}` : 'Select all'}</Button>
            <Button type="button" onClick={() => chooseAll(false)}>Select none</Button>
            <span role="status">{chosen.length} of {proposals.length} chosen</span>
          </div>
          <ul className="plain">
            {proposals.map((p) => (
              <Item key={p.id} projectId={projectId} proposal={p} draft={draftOf(p.id)} people={people} error={failures.get(p.id)} showNeeds={tried} edit={edit} />
            ))}
          </ul>
        </>
      )}
      {error && <Notice tone="error">{error} What you typed is kept.</Notice>}
      {tried && waiting.length > 0 && <Notice tone="error">{waiting.length} of the chosen actions still {waiting.length === 1 ? 'needs' : 'need'} an assignee or a due date.</Notice>}
      {chosen.length > MAX_AT_ONCE && <Notice tone="error" live={false}>At most {MAX_AT_ONCE} can be authorised at once. Take out {chosen.length - MAX_AT_ONCE}.</Notice>}
      <div className="decision">
        <Button type="button" variant="main" disabled={busy || chosen.length === 0 || chosen.length > MAX_AT_ONCE} onClick={() => void submit()}>
          {busy ? 'Working' : `Authorise ${chosen.length} ${chosen.length === 1 ? 'action' : 'actions'}`}
        </Button>
        <Button type="button" onClick={onClose}>Close</Button>
      </div>
    </Box>
  );
}

/** One waiting row of an imported batch, as the proposals list gives it. */
export interface BatchRow {
  id: string;
  text: string;
  importLine: number | null;
  assigneeId: string | null;
  inviteEmail: string | null;
  dueOn: string | null;
  plannedStart?: string | null;
  isMilestone?: boolean;
  effortHours?: number | null;
  /** Proposal ids of the rows of the batch this one starts after. */
  importStartsAfter?: string[] | null;
  /** The row's subtasks (rows of the file that are "Subtask of" it), with every term they are authorised with. */
  proposedSubtasks?: Array<{ title: string; assigneeId?: string | null; inviteEmail?: string | null; dueOn?: string | null; due?: string | null; effortHours?: number | null }> | null;
}

/** An invited assignee: the address, and a word when it is outside the organisation. */
function InviteCell({ projectId, email }: { projectId: string; email: string }) {
  const check = useAddressCheck(projectId, email);
  return <>{email} (will be invited{check?.outside ? ' as an external partner' : ''})</>;
}

/**
 * Authorises a whole imported batch with one action (D161). The rows are read-only here with every term the approver
 * authorises; each has a Leave out box, and the one button authorises every row that is not left out. The results are
 * handed to `onAuthorised` (with the titles as they were), so they stay on screen after the batch has nothing waiting.
 */
export function AuthoriseBatch({ projectId, batchId, rows: given, lineOf, people, hoursPerDay, onAuthorised, onClose }: {
  projectId: string;
  batchId: string;
  rows: BatchRow[];
  /** Hours in a working day (C129), for estimates written as elsewhere ("1.5 d (12 h)"). */
  hoursPerDay: number;
  /** The line of each row of the batch by proposal id, for "Starts after row N". */
  lineOf: Map<string, number | null>;
  people: Person[];
  onAuthorised: (results: RowResult[], titles: Map<string, string>) => void;
  onClose: () => void;
}) {
  const [left, setLeft] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // In the order of the file's lines.
  const rows = [...given].sort((a, b) => (a.importLine ?? 0) - (b.importLine ?? 0));
  const names = new Map(people.map((p) => [p.userId, p.displayName]));
  const count = rows.length - left.size;

  const toggle = (id: string, on: boolean) => setLeft((s) => {
    const next = new Set(s);
    if (on) next.add(id);
    else next.delete(id);
    return next;
  });

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const titles = new Map(rows.map((r) => [r.id, r.text]));
      const r = await api.post<{ results: RowResult[] }>(`/projects/${projectId}/imports/${batchId}/authorise`, { leaveOut: [...left] });
      onAuthorised(r.results, titles);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'That did not work. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const who = (r: { assigneeId?: string | null; inviteEmail?: string | null }) => (r.assigneeId ? names.get(r.assigneeId) ?? 'A project member' : r.inviteEmail ? <InviteCell projectId={projectId} email={r.inviteEmail} /> : 'No assignee');
  const day = (d: string | null | undefined) => (d ? dayLabel(d) : '');
  const estimate = (h: number | null | undefined) => (h ? formatEstimate(h, hoursPerDay) : '');
  const starts = (r: BatchRow) => (r.importStartsAfter ?? []).map((id) => `Starts after row ${lineOf.get(id) ?? '?'}`).join('; ');
  type Line = { key: string; task: BatchRow; sub?: NonNullable<BatchRow['proposedSubtasks']>[number]; at: number };
  const tableRows: Line[] = rows.flatMap((r) => [
    { key: r.id, task: r, at: -1 },
    ...(r.proposedSubtasks ?? []).map((s, i) => ({ key: `${r.id}-${i}`, task: r, sub: s, at: i })),
  ]);
  // Each subtask sits under its task with the terms it is authorised with; it is left out with its task.
  const columns: Column<Line>[] = [
    { key: 'line', header: 'Line', cell: (l) => (l.sub ? <span className="visually-hidden">Subtask {l.at + 1} of line {l.task.importLine ?? ''}</span> : l.task.importLine ?? '') },
    {
      key: 'task',
      header: 'Task',
      cell: (l) => l.sub ? <span className="import-subtask">Subtask: {l.sub.title}</span> : (
        <>
          {l.task.isMilestone && <><span aria-hidden="true">◆ </span><strong>Milestone</strong>: </>}
          {l.task.text}{l.task.proposedSubtasks && l.task.proposedSubtasks.length > 0 ? ` (${l.task.proposedSubtasks.length} ${l.task.proposedSubtasks.length === 1 ? 'subtask' : 'subtasks'}, listed below)` : ''}
        </>
      ),
    },
    { key: 'assignee', header: 'Assignee', cell: (l) => who(l.sub ?? l.task) },
    { key: 'due', header: 'Due date', cell: (l) => (l.sub ? day(l.sub.dueOn ?? l.sub.due) : day(l.task.dueOn)) },
    { key: 'start', header: 'Planned start', cell: (l) => (l.sub ? '' : day(l.task.plannedStart)) },
    { key: 'estimate', header: 'Estimate', cell: (l) => estimate(l.sub ? l.sub.effortHours : l.task.effortHours) },
    { key: 'after', header: 'Starts after', cell: (l) => (l.sub ? '' : starts(l.task)) },
    {
      key: 'leave',
      header: 'Leave out',
      cell: (l) => l.sub ? (left.has(l.task.id) ? 'Left out with its task' : '') : (
        <label className="check">
          <input type="checkbox" checked={left.has(l.task.id)} onChange={(e) => toggle(l.task.id, e.target.checked)} />
          <span className="visually-hidden">Leave out line {l.task.importLine ?? ''}: {l.task.text}</span>
          <span aria-hidden="true">Leave out</span>
        </label>
      ),
    },
  ];
  return (
    <Box labelledBy="review-import-heading">
      <h3 id="review-import-heading" className="box-title">Review import</h3>
      <p className="meta">Every task below is authorised together, with the terms shown. Tick Leave out for a task to keep it waiting. A task that starts after a task left out waits too. Where the project needs more than one approval, the tasks wait for the others first.</p>
      {rows.length > 0 && (
        <DataTable caption="Tasks waiting in this import" columns={columns} rows={tableRows} rowKey={(r) => r.key} empty="No tasks are waiting in this import." />
      )}
      {error && <Notice tone="error">{error}</Notice>}
      <div className="decision">
        <Button type="button" variant="main" disabled={busy || count === 0} onClick={() => void submit()}>{busy ? 'Working' : authoriseLabel(count)}</Button>
        <Button type="button" onClick={onClose}>Close</Button>
      </div>
    </Box>
  );
}
