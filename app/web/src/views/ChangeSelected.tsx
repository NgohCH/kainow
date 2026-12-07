import { type FormEvent, useEffect, useRef, useState } from 'react';
import { ApiError, api } from '../api.ts';
import { INVITE } from '../authoriseMany.ts';
import { type Form, type Line, WHAT_CHOICES, type What, checkSummary, readForm, sendLabel, sentSummary } from '../bulkChange.ts';
import { Assignee, type Person } from './AuthoriseForm.tsx';
import { Box } from '../ui/Box.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';

const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'That did not work. Try again.');

/**
 * Changing the ticked tasks at once (D162): what to change and the value, a reason, a check that lists any task left
 * out and why, then one batch sent for approval. Closing returns focus to the "Change selected" button (the caller's
 * useReturnFocus).
 */
export function ChangeSelected({ projectId, tasks, people, onClose, onSent }: {
  projectId: string; tasks: Array<{ id: string; title: string }>; people: Person[]; onClose: () => void; onSent: (message: string) => void;
}) {
  const [form, setForm] = useState<Form>({ what: 'due', assignee: '', email: '', invite: INVITE, mode: 'shift', date: '', days: '' });
  const [reason, setReason] = useState('');
  const [lines, setLines] = useState<Line[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const first = useRef<HTMLSelectElement>(null);
  const result = useRef<HTMLDivElement>(null);
  useEffect(() => first.current?.focus(), []);
  // The check belongs to the tasks it was made for: ticking or unticking while the form is open asks for a new one.
  const key = tasks.map((t) => t.id).join(',');
  useEffect(() => setLines(null), [key]);
  useEffect(() => {
    if (lines) result.current?.focus();
  }, [lines]);

  const set = (patch: Partial<Form>) => {
    setForm((f) => ({ ...f, ...patch }));
    setLines(null);
  };
  const body = () => {
    const read = readForm(form);
    if ('error' in read) {
      setError(read.error);
      return null;
    }
    return { taskIds: tasks.map((t) => t.id), change: read.change };
  };

  async function check() {
    setError(null);
    const b = body();
    if (!b) return;
    setBusy(true);
    try {
      const r = await api.post<{ lines: Line[] }>(`/projects/${projectId}/bulk-changes/check`, { ...b, reason: reason.trim() });
      setLines(r.lines);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  }

  async function send(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!lines) return void check();
    if (reason.trim() === '') return setError('A reason is required.');
    const b = body();
    if (!b) return;
    setBusy(true);
    try {
      const r = await api.post<{ sent: number; leftOut: unknown[] }>(`/projects/${projectId}/bulk-changes`, { ...b, reason: reason.trim() });
      onSent(sentSummary(r.sent, r.leftOut.length));
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  }

  const kept = lines?.filter((l) => l.ok).length ?? 0;
  const out = lines?.filter((l) => !l.ok) ?? [];
  return (
    <Box className="change-form"><form className="stack" onSubmit={send} aria-labelledby="bulk-heading">
      <h3 id="bulk-heading" className="form-box-title">Change {tasks.length === 1 ? '1 selected task' : `${tasks.length} selected tasks`}</h3>
      <p className="meta">The changes are sent together, as one batch. An Owner or Sponsor approves the batch once, and nothing changes before then.</p>
      <label>
        What to change
        <select ref={first} value={form.what} onChange={(e) => set({ what: e.target.value as What })}>
          {WHAT_CHOICES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </select>
      </label>
      {form.what === 'assignee' && (
        <Assignee label="New assignee" people={people} value={form.assignee} onChange={(v) => set({ assignee: v })} email={form.email} onEmail={(v) => set({ email: v })} projectId={projectId} />
      )}
      {(form.what === 'due' || form.what === 'start') && (
        <>
          <label>
            How
            <select value={form.mode} onChange={(e) => set({ mode: e.target.value === 'set' ? 'set' : 'shift' })}>
              <option value="shift">Move by working days</option>
              <option value="set">Set to a date</option>
            </select>
          </label>
          {form.mode === 'set' ? (
            <label>
              {form.what === 'due' ? 'New due date' : 'New planned start'}
              <input type="date" value={form.date} onChange={(e) => set({ date: e.target.value })} />
            </label>
          ) : (
            <label>
              Working days to move by
              <input type="number" step={1} min={-260} max={260} value={form.days} onChange={(e) => set({ days: e.target.value })} aria-describedby="bulk-days-hint" />
              <span id="bulk-days-hint" className="hint">Counted with this project's working days and holidays. A minus sign moves the date earlier.{form.what === 'start' ? ' A task with no planned start is left out.' : ''}</span>
            </label>
          )}
        </>
      )}
      {form.what === 'cancel' && <p className="meta">Each task is cancelled with its unfinished subtasks.</p>}
      <label>
        Reason
        <input required value={reason} onChange={(e) => { setReason(e.target.value); }} />
      </label>
      {error && <Notice tone="error">{error}</Notice>}
      {lines && (
        <div ref={result} tabIndex={-1} role="status" aria-label="Result of the check">
          <p>{checkSummary(lines)}</p>
          {out.length > 0 && (
            <>
              <h4>Left out</h4>
              <ul>
                {out.map((l) => <li key={l.taskId}>{l.title}: {l.reason}</li>)}
              </ul>
            </>
          )}
        </div>
      )}
      <div className="decision">
        <Button type="button" disabled={busy} onClick={() => void check()}>Check</Button>
        <Button type="submit" variant="main" disabled={busy || !lines || kept === 0} aria-describedby={!lines ? 'bulk-send-why' : undefined}>{sendLabel(kept)}</Button>
        <Button type="button" onClick={onClose}>Cancel</Button>
        {!lines && <span id="bulk-send-why" className="hint">Check the changes first.</span>}
      </div>
    </form></Box>
  );
}
