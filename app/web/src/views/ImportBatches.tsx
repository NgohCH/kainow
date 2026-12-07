import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api } from '../api.ts';
import { INVITE } from '../authoriseMany.ts';
import { type RowResult, batchLine, batchStatusLine, resultText, resultsSummary } from '../imports.ts';
import { StatusLabel } from '../ui/StatusLabel.tsx';
import { AuthoriseBatch, type BatchRow } from './AuthoriseSeveral.tsx';
import { Assignee, type Person } from './AuthoriseForm.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { StatusRegion } from '../ui/StatusRegion.tsx';
import { DateField } from '../ui/DateField.tsx';

interface Batch {
  id: string; fileName: string; rowCount: number; importedBy: string; importedAt: string; status: string;
  pending: number; created: number; waiting: number; skippedRows: Array<{ line: number; reasons: string[] }> | null; approvalsReset: number;
  approvals: number; required: number; mayAuthorise: boolean; mayWithdraw: boolean; mayCorrect?: boolean; approvedByMe: boolean;
}
interface Row extends BatchRow { importBatchId: string | null; reviewStatus: string }
interface Outcome { batchId: string; results: RowResult[]; titles: Map<string, string> }

/** "Correct, reject or withdraw a single task", naming only what this person may do. */
function singleSummary(b: { mayCorrect?: boolean; mayAuthorise: boolean; mayWithdraw: boolean }): string {
  const verbs = [b.mayCorrect && 'correct', b.mayAuthorise && 'reject', b.mayWithdraw && 'withdraw'].filter((v): v is string => typeof v === 'string');
  const words = verbs.length === 1 ? verbs[0] : `${verbs.slice(0, -1).join(', ')} or ${verbs[verbs.length - 1]}`;
  return `${words.charAt(0).toUpperCase()}${words.slice(1)} a single task`;
}

const message = (e: unknown): string => (e instanceof ApiError ? e.message : 'That did not work. Try again.');

/** The task lists imported into the project (D161): what each still needs, with Review import, Withdraw this import and a fix for a single row. */
export function ImportBatches({ projectId, people }: { projectId: string; people: Person[] }) {
  const [batches, setBatches] = useState<Batch[] | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState<string | null>(null);
  const [withdrawing, setWithdrawing] = useState<string | null>(null);
  const [fixing, setFixing] = useState<{ id: string; kind: 'correct' | 'withdraw' | 'reject' } | null>(null);
  const [rowsFailed, setRowsFailed] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const outcomeBox = useRef<HTMLDivElement>(null);
  const [assignee, setAssignee] = useState('');
  const [email, setEmail] = useState('');
  const [start, setStart] = useState({ assignee: '', email: '' });
  const [reason, setReason] = useState('');
  const [title, setTitle] = useState('');
  const [dueOn, setDueOn] = useState('');
  const [hoursPerDay, setHoursPerDay] = useState(8);

  const load = useCallback(() => {
    api.get<Batch[]>(`/projects/${projectId}/imports`).then(
      (b) => {
        setBatches(Array.isArray(b) ? b : (b as unknown as { batches: Batch[] }).batches ?? []);
        setError(null);
      },
      (e) => setError(message(e)),
    );
    api.get<{ hoursPerDay?: number }>(`/projects/${projectId}/task-summary`).then((r) => setHoursPerDay(r.hoursPerDay ?? 8), () => undefined);
    api.get<{ proposals: Row[] }>(`/projects/${projectId}/proposals`).then((r) => { setRows(r.proposals.filter((p) => p.importBatchId)); setRowsFailed(false); }, () => { setRows([]); setRowsFailed(true); });
  }, [projectId]);
  useEffect(load, [load]);

  async function act(work: () => Promise<{ notice?: string } | undefined>, done: string) {
    setError(null);
    setNotice(null);
    try {
      const r = await work();
      setNotice(r?.notice ? `${done} ${r.notice}` : done);
      load();
      return true;
    } catch (e) {
      setError(message(e));
      return false;
    }
  }

  useEffect(() => {
    if (outcome) outcomeBox.current?.focus();
  }, [outcome]);

  const finish = () => {
    setWithdrawing(null);
    setFixing(null);
    setReason('');
  };

  if (batches === null) return error ? <Notice tone="error">{error}</Notice> : null;
  if (batches.length === 0) return null;
  return (
    <section aria-labelledby="imports-heading">
      <h2 id="imports-heading">Imported task lists</h2>
      {error && <Notice tone="error">{error}</Notice>}
      <StatusRegion>{notice && <Notice tone="success" live={false}>{notice}</Notice>}</StatusRegion>
      <ul className="plain work-list">
        {batches.map((b) => {
          // In the order of the file's lines (the server lists them so too).
          const mine = rows.filter((r) => r.importBatchId === b.id).sort((x, y) => (x.importLine ?? 0) - (y.importLine ?? 0));
          const waiting = mine.filter((r) => r.reviewStatus === 'pending');
          return (
            <li key={b.id} className="work-item">
              <div><strong>{batchLine(b)}</strong></div>
              <p className="meta">{batchStatusLine(b)}</p>
              {outcome?.batchId === b.id && (
                <div ref={outcomeBox} tabIndex={-1} role="status">
                  <p><strong>{resultsSummary(outcome.results)}</strong></p>
                  <ul>
                    {[...outcome.results].sort((x, y) => x.line - y.line).map((r) => {
                      const t = resultText(r);
                      return (
                        <li key={r.proposalId}>
                          <StatusLabel meaning={r.outcome === 'held' ? 'failing' : r.outcome === 'created' ? 'ok' : 'review'} word={t.word} /> Line {r.line}: {outcome.titles.get(r.proposalId) ?? 'A task'}. {t.detail}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
              {b.skippedRows && b.skippedRows.length > 0 && (
                <p className="meta">{b.skippedRows.length} {b.skippedRows.length === 1 ? 'row was' : 'rows were'} left out when it was imported: line {b.skippedRows.map((r) => r.line).join(', ')}.</p>
              )}
              {b.approvalsReset > 0 && <p className="meta">{b.approvalsReset} {b.approvalsReset === 1 ? 'approval was' : 'approvals were'} set aside after a correction; the batch is approved again.</p>}
              {b.approvedByMe && <p className="meta">You have approved this import.</p>}
              <div className="decision">
                {b.mayAuthorise && !rowsFailed && (
                  <Button type="button" variant="main" aria-expanded={reviewing === b.id} onClick={() => setReviewing(reviewing === b.id ? null : b.id)}>Review import<span className="visually-hidden"> from {b.fileName}</span></Button>
                )}
                {b.mayWithdraw && (
                  <Button type="button" variant="danger" aria-expanded={withdrawing === b.id} onClick={() => { finish(); setWithdrawing(b.id); }}>Withdraw this import<span className="visually-hidden"> from {b.fileName}</span></Button>
                )}
              </div>
              {withdrawing === b.id && (
                <form
                  className="inline-form"
                  onSubmit={async (e: FormEvent) => {
                    e.preventDefault();
                    if (await act(() => api.post(`/projects/${projectId}/imports/${b.id}/withdraw`, { reason }), 'The import was withdrawn.')) finish();
                  }}
                >
                  <label>Reason <input required autoFocus value={reason} onChange={(e) => setReason(e.target.value)} /></label>
                  <Button type="submit" variant="danger">Withdraw this import</Button>
                  <Button type="button" onClick={finish}>Cancel</Button>
                </form>
              )}
              {reviewing === b.id && b.mayAuthorise && (
                <AuthoriseBatch
                  projectId={projectId} batchId={b.id} rows={waiting} people={people} hoursPerDay={hoursPerDay}
                  lineOf={new Map(mine.map((r) => [r.id, r.importLine]))}
                  onAuthorised={(results, titles) => { setOutcome({ batchId: b.id, results, titles }); setReviewing(null); load(); }}
                  onClose={() => setReviewing(null)}
                />
              )}
              {waiting.length > 0 && (b.mayAuthorise || b.mayWithdraw || b.mayCorrect) && (
                <details>
                  <summary>{singleSummary(b)} ({waiting.length})</summary>
                  <ul className="plain">
                    {waiting.map((r) => (
                      <li key={r.id}>
                        Line {r.importLine}: {r.text}{' '}
                        {b.mayCorrect && <Button type="button" variant="quiet" onClick={() => {
                          finish(); setTitle(r.text); setDueOn(r.dueOn ?? '');
                          const a = r.assigneeId ?? (r.inviteEmail ? INVITE : '');
                          setAssignee(a); setEmail(r.inviteEmail ?? ''); setStart({ assignee: a, email: r.inviteEmail ?? '' });
                          setFixing({ id: r.id, kind: 'correct' });
                        }}>Correct<span className="visually-hidden"> line {r.importLine}</span></Button>}
                        {b.mayAuthorise && <Button type="button" variant="quiet" onClick={() => { finish(); setFixing({ id: r.id, kind: 'reject' }); }}>Reject<span className="visually-hidden"> line {r.importLine}</span></Button>}
                        {b.mayWithdraw && <Button type="button" variant="quiet" onClick={() => { finish(); setFixing({ id: r.id, kind: 'withdraw' }); }}>Withdraw<span className="visually-hidden"> line {r.importLine}</span></Button>}
                        {fixing?.id === r.id && (
                          <form
                            className="inline-form"
                            onSubmit={async (e: FormEvent) => {
                              e.preventDefault();
                              const who = assignee === start.assignee && email === start.email ? {} : assignee === INVITE ? { inviteEmail: email.trim() } : assignee ? { assigneeId: assignee } : {};
                              const ok = fixing.kind === 'correct'
                                ? await act(() => api.post(`/proposals/${r.id}/correct`, { terms: { title, ...(dueOn ? { dueOn } : {}), ...who }, reason }), `Line ${r.importLine} was corrected.`)
                                : fixing.kind === 'reject'
                                  ? await act(() => api.post(`/proposals/${r.id}/reject`, { reason }), `Line ${r.importLine} was rejected.`)
                                  : await act(() => api.post(`/proposals/${r.id}/withdraw`, { reason }), `Line ${r.importLine} was withdrawn.`);
                              if (ok) finish();
                            }}
                          >
                            {fixing.kind === 'correct' && (
                              <>
                                <label>Task <input required autoFocus maxLength={2000} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
                                <DateField label="Due date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
                                <Assignee label="Assignee" projectId={projectId} people={people} value={assignee} onChange={setAssignee} email={email} onEmail={setEmail} />
                              </>
                            )}
                            <label>Reason <input required autoFocus={fixing.kind !== 'correct'} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
                            <Button type="submit" variant={fixing.kind === 'correct' ? 'main' : fixing.kind === 'withdraw' ? 'danger' : 'plain'}>{fixing.kind === 'correct' ? 'Save the correction' : fixing.kind === 'reject' ? 'Reject this task' : 'Withdraw this task'}</Button>
                            <Button type="button" onClick={finish}>Cancel</Button>
                          </form>
                        )}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
