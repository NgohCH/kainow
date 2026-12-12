import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { type BatchSummary, approveAllLabel, approveAllQuestion } from '../batchApproval.ts';
import { ApiError, api } from '../api.ts';
import { type RequestView, approvalsLine, termsRows } from '../changes.ts';
import { dayLabel } from '../dashboard.ts';
import { type BatchResult, type RescheduleLine, approveAllText, lineId, rescheduleBatches, sentText, waitingTargets } from '../reschedule.ts';
import { DataTable, type Column } from '../ui/DataTable.tsx';
import { useRequests } from './ChangeRequest.tsx';
import { markOfField } from '../person.ts';
import { PersonName } from '../ui/PersonName.tsx';
import { Box } from '../ui/Box.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { StatusRegion } from '../ui/StatusRegion.tsx';

const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'That did not work. Try again.');
/** A date as the app writes it ("7 Dec 2026"); any other words as they are. */
const day = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? dayLabel(v) : v);
const dates = (d: { plannedStart: string | null; dueOn: string }) => (d.plannedStart ? `${dayLabel(d.plannedStart)} to ${dayLabel(d.dueOn)}` : `Due ${dayLabel(d.dueOn)}`);

/**
 * Reschedule (11a.4, spec §7), above the Gantt chart. For whoever may propose it, while forecasts differ from approved
 * dates: "Reschedule (n)" opens the lines (old dates, the forecast ones and why), each ticked, to send for approval as one
 * batch. For an Owner or Sponsor: each waiting batch, with "Approve all" and "Take out" (a rejection with a reason) per line.
 * Forecasts never change dates by themselves: only an approved request does.
 */
export function Reschedule({ projectId, parent, mayReschedule, count, titles, onChanged, reloadKey = 0 }: {
  /** A change made elsewhere on the screen: each new value reads the waiting changes again. */
  reloadKey?: number;
  projectId: string;
  /** On a parent the lines are shared items (their common dates). */
  parent: boolean;
  mayReschedule: boolean;
  /** How many lines the schedule says differ. */
  count: number;
  /** Task (or shared item) id → title, to name the lines of a waiting batch. */
  titles: ReadonlyMap<string, string>;
  /** After a send or an approval: the schedule is read again. */
  onChanged: () => void;
}) {
  const { requests, reload } = useRequests(projectId);
  const [open, setOpen] = useState(false);
  const [lines, setLines] = useState<RescheduleLine[] | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const waiting = waitingTargets(requests);
  const batches = rescheduleBatches(requests);
  const what = parent ? 'shared items' : 'tasks';
  const noun = parent ? { one: 'shared item', many: 'shared items' } : { one: 'task', many: 'tasks' };
  const [approving, setApproving] = useState(false);
  // Each box is one group: named with its count and who sent it.
  const summaryOf = (b: { batchId: string; requests: RequestView[] }): BatchSummary => ({
    batchId: b.batchId, count: b.requests.length, submittedBy: b.requests[0].submittedBy, submittedAt: b.requests[0].submittedAt,
  });
  // Something changed elsewhere on the screen (the task side panel): the waiting changes are read again (M8).
  const firstKey = useRef(reloadKey);
  useEffect(() => {
    if (reloadKey !== firstKey.current) reload();
  }, [reloadKey, reload]);

  const loadLines = useCallback(() => {
    setLines(null);
    api.get<{ lines: RescheduleLine[] }>(`/projects/${projectId}/reschedule`).then(
      (r) => {
        setLines(r.lines);
        setChosen(new Set(r.lines.map(lineId)));
      },
      (e) => setError(errText(e)),
    );
  }, [projectId]);
  useEffect(() => {
    if (open) loadLines();
  }, [open, loadLines]);

  const done = (message: string) => {
    setNotice(message);
    reload();
    onChanged();
  };

  async function send(e: FormEvent) {
    e.preventDefault();
    if (!lines) return;
    const ids = lines.map(lineId).filter((id) => chosen.has(id) && !waiting.has(id));
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await api.post(`/projects/${projectId}/reschedule`, parent ? { sharedItemIds: ids } : { taskIds: ids });
      setOpen(false);
      done(sentText(ids.length, parent));
    } catch (err) {
      // A line already sent is named by the server (409): read the waiting changes again so it is marked.
      setError(errText(err));
      reload();
    } finally {
      setBusy(false);
    }
  }

  // A group is named with its count and confirmed first (M9); a second click while it runs does nothing (L14).
  async function approveAll(batch: BatchSummary) {
    if (approving || !window.confirm(approveAllQuestion(batch, noun))) return;
    setApproving(true);
    setError(null);
    setNotice(null);
    try {
      // The server approves only the reschedule requests of the group: anything else in it is listed as not approved.
      const r = await api.post<{ results: BatchResult[] }>(`/changes/batch/${batch.batchId}/approve`, { kind: 'reschedule' });
      done(approveAllText(r.results, parent));
    } catch (err) {
      setError(errText(err));
      reload();
    } finally {
      setApproving(false);
    }
  }

  const sendable = (lines ?? []).filter((l) => chosen.has(lineId(l)) && !waiting.has(lineId(l))).length;
  const columns: Column<RescheduleLine>[] = [
    {
      key: 'send',
      header: 'Send',
      cell: (l) => {
        const id = lineId(l);
        const already = waiting.has(id);
        return (
          <label className="check">
            <input
              type="checkbox"
              checked={chosen.has(id) && !already}
              disabled={already}
              onChange={(e) => setChosen((c) => {
                const next = new Set(c);
                if (e.target.checked) next.add(id);
                else next.delete(id);
                return next;
              })}
            />
            <span className="visually-hidden">Send {l.title}</span>
            {already && <span className="meta"> A change is already waiting</span>}
          </label>
        );
      },
    },
    { key: 'what', header: parent ? 'Shared item' : 'Task', cell: (l) => l.title },
    { key: 'now', header: 'Approved dates', cell: (l) => dates(l.from) },
    { key: 'new', header: 'New dates', cell: (l) => <>→ {dates(l.to)}</> },
    { key: 'why', header: 'Why', wide: true, cell: (l) => l.reason },
  ];

  const offer = mayReschedule && count > 0;
  if (!offer && batches.length === 0 && !notice && !error) return null;
  return (
    <div className="reschedule">
      {offer && (
        <div className="decision">
          <Button type="button" aria-expanded={open} onClick={() => { setError(null); setNotice(null); setOpen((o) => !o); }}>
            Reschedule ({count})
          </Button>
        </div>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      <StatusRegion>{notice && <Notice tone="success" live={false}>{notice}</Notice>}</StatusRegion>
      {open && (
        <Box><form className="stack" onSubmit={send} aria-labelledby="reschedule-heading">
          <h3 id="reschedule-heading" className="box-title">Reschedule</h3>
          <p className="meta">
            These {what} are forecast to finish on other dates than the approved ones. Each ticked line becomes a change for the Owner or a Sponsor to approve;
            nothing moves until then.
          </p>
          {!lines && !error && <p className="loading">Loading</p>}
          {lines && (
            <DataTable caption={`${parent ? 'Shared items' : 'Tasks'} to give new dates`} columns={columns} rows={lines} rowKey={lineId} empty={`No ${what} need new dates now.`} />
          )}
          <div className="decision">
            <Button type="submit" variant="main" disabled={busy || sendable === 0}>Send for approval</Button>
            <Button type="button" onClick={() => setOpen(false)}>Cancel</Button>
            <span className="meta">{sendable} of {lines?.length ?? 0} ticked</span>
          </div>
        </form></Box>
      )}
      {batches.map((b) => (
        <Box key={b.batchId} labelledBy={`batch-${b.batchId}`}>
          <div className="settings-box-head">
            <h3 id={`batch-${b.batchId}`} className="box-title">Reschedule waiting for approval ({b.requests.length})</h3>
            {b.mayApprove && (
              <Button variant="main" disabled={approving} onClick={() => void approveAll(summaryOf(b))}>
                {approveAllLabel(summaryOf(b), noun, false)}
              </Button>
            )}
          </div>
          <p className="meta">Proposed by <PersonName person={markOfField(b.requests[0], 'submittedBy')} />. {approvalsLine(b.requests[0])}.</p>
          <ul className="plain reschedule-lines">
            {b.requests.map((r) => (
              <BatchLine key={`${r.id}:${r.version}`} request={r} title={titles.get(r.target.id) ?? (parent ? 'Shared item' : 'A task')} onChanged={done} />
            ))}
          </ul>
        </Box>
      ))}
    </div>
  );
}

/** One line of a waiting batch: its dates now and proposed, why, and "Take out" with a required reason. */
function BatchLine({ request, title, onChanged }: { request: RequestView; title: string; onChanged: (message: string) => void }) {
  const [taking, setTaking] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const rows = termsRows(request.kind, request.terms, request.rescheduleReason ? { rescheduleReason: request.rescheduleReason } : {});
  async function takeOut(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api.post(`/changes/${request.id}/reject`, { reason });
      setTaking(false);
      onChanged(`Taken out: ${title}.`);
    } catch (err) {
      setError(errText(err));
    }
  }
  return (
    <li>
      <strong>{title}</strong>
      <dl className="facts">
        {rows.flatMap((row) => [
          <dt key={`${row.label}-l`}>{row.label}</dt>,
          <dd key={`${row.label}-v`}>{row.from ? `${day(row.from)} → ${day(row.to)}` : day(row.to)}</dd>,
        ])}
      </dl>
      {error && <Notice tone="error">{error}</Notice>}
      {request.mayApprove && !taking && (
        <Button variant="danger" size="small" onClick={() => setTaking(true)}>Take out<span className="visually-hidden"> {title}</span></Button>
      )}
      {taking && (
        <form className="inline-form" onSubmit={takeOut} aria-label={`Take out ${title}`}>
          <label>
            Reason <input required value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <Button type="submit" variant="danger">Take out</Button>
          <Button type="button" onClick={() => setTaking(false)}>Cancel</Button>
        </form>
      )}
    </li>
  );
}
