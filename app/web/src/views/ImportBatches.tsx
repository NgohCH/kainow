import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { ApiError, api } from '../api.ts';
import { batchLine, batchStatusLine } from '../imports.ts';
import { AuthoriseBatch, type BatchRow } from './AuthoriseSeveral.tsx';
import type { Person } from './AuthoriseForm.tsx';

interface Batch {
  id: string; fileName: string; rowCount: number; importedBy: string; importedAt: string; status: string;
  pending: number; created: number; waiting: number; skippedRows: Array<{ line: number; reasons: string[] }> | null; approvalsReset: number;
  approvals: number; required: number; mayAuthorise: boolean; mayWithdraw: boolean; approvedByMe: boolean;
}
interface Row extends BatchRow { importBatchId: string | null; reviewStatus: string; dueOn: string | null }

const message = (e: unknown): string => (e instanceof ApiError ? e.message : 'That did not work. Try again.');

/** The task lists imported into the project (D161): what each still needs, with Review import, Withdraw this import and a fix for a single row. */
export function ImportBatches({ projectId, people }: { projectId: string; people: Person[] }) {
  const [batches, setBatches] = useState<Batch[] | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState<string | null>(null);
  const [withdrawing, setWithdrawing] = useState<string | null>(null);
  const [fixing, setFixing] = useState<{ id: string; kind: 'correct' | 'withdraw' } | null>(null);
  const [reason, setReason] = useState('');
  const [title, setTitle] = useState('');
  const [dueOn, setDueOn] = useState('');

  const load = useCallback(() => {
    api.get<Batch[]>(`/projects/${projectId}/imports`).then(
      (b) => {
        setBatches(Array.isArray(b) ? b : (b as unknown as { batches: Batch[] }).batches ?? []);
        setError(null);
      },
      (e) => setError(message(e)),
    );
    api.get<{ proposals: Row[] }>(`/projects/${projectId}/proposals`).then((r) => setRows(r.proposals.filter((p) => p.importBatchId)), () => setRows([]));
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

  const finish = () => {
    setWithdrawing(null);
    setFixing(null);
    setReason('');
  };

  if (batches === null) return error ? <p role="alert" className="error">{error}</p> : null;
  if (batches.length === 0) return null;
  return (
    <section aria-labelledby="imports-heading">
      <h2 id="imports-heading">Imported task lists</h2>
      {error && <p role="alert" className="error">{error}</p>}
      {notice && <p role="status" className="meta">{notice}</p>}
      <ul className="plain work-list">
        {batches.map((b) => {
          const mine = rows.filter((r) => r.importBatchId === b.id);
          const waiting = mine.filter((r) => r.reviewStatus === 'pending');
          return (
            <li key={b.id} className="work-item">
              <div><strong>{batchLine(b)}</strong></div>
              <p className="meta">{batchStatusLine(b)}</p>
              {b.skippedRows && b.skippedRows.length > 0 && (
                <p className="meta">{b.skippedRows.length} {b.skippedRows.length === 1 ? 'row was' : 'rows were'} left out when it was imported: line {b.skippedRows.map((r) => r.line).join(', ')}.</p>
              )}
              {b.approvalsReset > 0 && <p className="meta">{b.approvalsReset} {b.approvalsReset === 1 ? 'approval was' : 'approvals were'} set aside after a correction; the batch is approved again.</p>}
              {b.approvedByMe && <p className="meta">You have approved this import.</p>}
              <div className="decision">
                {b.mayAuthorise && (
                  <button type="button" className="approve" aria-expanded={reviewing === b.id} onClick={() => setReviewing(reviewing === b.id ? null : b.id)}>Review import<span className="visually-hidden"> from {b.fileName}</span></button>
                )}
                {b.mayWithdraw && (
                  <button type="button" className="reject" aria-expanded={withdrawing === b.id} onClick={() => { finish(); setWithdrawing(b.id); }}>Withdraw this import<span className="visually-hidden"> from {b.fileName}</span></button>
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
                  <label>Reason <input required value={reason} onChange={(e) => setReason(e.target.value)} /></label>
                  <button className="reject">Withdraw this import</button>
                  <button type="button" onClick={finish}>Cancel</button>
                </form>
              )}
              {reviewing === b.id && b.mayAuthorise && (
                <AuthoriseBatch projectId={projectId} batchId={b.id} rows={waiting} people={people} onDone={load} onClose={() => setReviewing(null)} />
              )}
              {waiting.length > 0 && (b.mayAuthorise || b.mayWithdraw) && (
                <details>
                  <summary>Correct or withdraw a single task ({waiting.length})</summary>
                  <ul className="plain">
                    {waiting.map((r) => (
                      <li key={r.id}>
                        Line {r.importLine}: {r.text}{' '}
                        <button type="button" className="quiet" onClick={() => { finish(); setTitle(r.text); setDueOn(r.dueOn ?? ''); setFixing({ id: r.id, kind: 'correct' }); }}>Correct<span className="visually-hidden"> line {r.importLine}</span></button>
                        <button type="button" className="quiet" onClick={() => { finish(); setFixing({ id: r.id, kind: 'withdraw' }); }}>Withdraw<span className="visually-hidden"> line {r.importLine}</span></button>
                        {fixing?.id === r.id && (
                          <form
                            className="inline-form"
                            onSubmit={async (e: FormEvent) => {
                              e.preventDefault();
                              const ok = fixing.kind === 'correct'
                                ? await act(() => api.post(`/proposals/${r.id}/correct`, { terms: { title, ...(dueOn ? { dueOn } : {}) }, reason }), `Line ${r.importLine} was corrected.`)
                                : await act(() => api.post(`/proposals/${r.id}/withdraw`, { reason }), `Line ${r.importLine} was withdrawn.`);
                              if (ok) finish();
                            }}
                          >
                            {fixing.kind === 'correct' && (
                              <>
                                <label>Task <input required maxLength={2000} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
                                <label>Due date <input type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} /></label>
                              </>
                            )}
                            <label>Reason <input required value={reason} onChange={(e) => setReason(e.target.value)} /></label>
                            <button className={fixing.kind === 'correct' ? 'primary' : 'reject'}>{fixing.kind === 'correct' ? 'Save the correction' : 'Withdraw this task'}</button>
                            <button type="button" onClick={finish}>Cancel</button>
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
