import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { QuarantineNote, ReportSecret } from './ReportSecret.tsx';
import { ApiError } from '../api.ts';
import {
  CATEGORIES,
  CATEGORY_LABEL,
  FEEDBACK_STATUS_MEANING,
  canEscalate,
  type Category,
  escalateFeedback,
  type FeedbackView,
  feedbackErrors,
  listFeedback,
  MAX_NOTE,
  sendFeedback,
  setFeedbackStatus,
  STATUS_LABEL,
  statusActions,
  TARGET_LABEL,
  type TargetKind,
} from '../feedback.ts';
import { formatWhen } from '../format.ts';
import { StatusLabel } from '../ui/StatusLabel.tsx';
import { Box } from '../ui/Box.tsx';
import { Button } from '../ui/Button.tsx';
import { Empty } from '../ui/Empty.tsx';
import { Notice } from '../ui/Notice.tsx';

const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Try again.');

/** A "Give feedback" button that opens a small form under it. Feedback never changes the output it is about. */
export function FeedbackButton({ projectId, targetKind, targetId, label = 'Give feedback', defaultCategory = '' }: {
  projectId: string;
  targetKind: TargetKind;
  targetId: string;
  label?: string;
  defaultCategory?: Category | '';
}) {
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<Category | ''>(defaultCategory);
  const [note, setNote] = useState('');
  const [problems, setProblems] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  async function send(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const found = feedbackErrors(category, note);
    setProblems(found);
    if (found.length > 0 || category === '') return;
    setBusy(true);
    try {
      await sendFeedback(projectId, { targetKind, targetId, category, note: note.trim() });
      setSent(true);
      setOpen(false);
      setNote('');
      setCategory(defaultCategory);
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="feedback">
      <Button type="button" variant="quiet" aria-expanded={open} onClick={() => { setOpen(!open); setSent(false); }}>{label}</Button>
      <span role="status">{sent && <span className="meta"> Feedback sent. The Project Manager will see it; it does not change this output.</span>}</span>
      {open && (
        <Box className="change-form"><form className="stack" onSubmit={send} aria-label={`Feedback on ${TARGET_LABEL[targetKind].toLowerCase()}`} noValidate>
          <p className="meta">The Project Manager sees it. It does not change this output, train a model or change a setting.</p>
          <fieldset>
            <legend>What was wrong?</legend>
            {CATEGORIES.map((c) => (
              <label key={c} className="check">
                <input type="radio" name={`fb-${targetKind}-${targetId}`} checked={category === c} onChange={() => setCategory(c)} /> {CATEGORY_LABEL[c]}
              </label>
            ))}
          </fieldset>
          <label>
            Correction note
            <textarea rows={3} maxLength={MAX_NOTE} value={note} onChange={(e) => setNote(e.target.value)} />
            <span className="hint">Do not include passwords or keys. Up to {MAX_NOTE.toLocaleString('en-US')} characters.</span>
          </label>
          {problems.length > 0 && <Notice tone="error">{problems.join(' ')}</Notice>}
          {error && <Notice tone="error">{error}</Notice>}
          <span className="actions">
            <Button type="submit" variant="main" disabled={busy}>Send feedback</Button>
            <Button type="button" onClick={() => setOpen(false)}>Cancel</Button>
          </span>
        </form></Box>
      )}
    </span>
  );
}

function Item({ projectId, f, canReview, onChanged }: { projectId: string; f: FeedbackView; canReview: boolean; onChanged: (f: FeedbackView) => void }) {
  const [acting, setActing] = useState<{ kind: 'status'; to: FeedbackView['status']; label: string } | { kind: 'escalate' } | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!acting) return;
    setError(null);
    if (note.trim() === '') return setError('Write a note.');
    setBusy(true);
    try {
      onChanged(acting.kind === 'status' ? await setFeedbackStatus(f.id, acting.to, note.trim()) : await escalateFeedback(f.id, note.trim()));
      setActing(null);
      setNote('');
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Box as="li" className="stack">
      <div className="settings-box-head">
        <h3 className="box-title">{CATEGORY_LABEL[f.category]} · {TARGET_LABEL[f.targetKind]}</h3>
        <span className="label-stack">
          <StatusLabel meaning={FEEDBACK_STATUS_MEANING[f.status]} word={STATUS_LABEL[f.status]} />
          {f.escalatedAt && <StatusLabel meaning="attention" word="Escalated to the Administrator" />}
        </span>
      </div>
      <p className="meta">{f.reporterName}, {formatWhen(f.createdAt)}</p>
      <p><ReportSecret projectId={projectId} kind="feedback" id={f.id} label="this feedback note" /></p>
      <QuarantineNote text={f.quarantineLabel} />
      <p>{f.note}</p>
      {canReview && (
        <span className="actions">
          {statusActions(f.status, canReview).map((a) => (
            <Button key={a.to} type="button" onClick={() => { setActing({ kind: 'status', to: a.to, label: a.label }); setNote(''); setError(null); }}>{a.label}</Button>
          ))}
          {canEscalate(f, canReview) && <Button type="button" onClick={() => { setActing({ kind: 'escalate' }); setNote(''); setError(null); }}>Escalate to Administrator</Button>}
        </span>
      )}
      {acting && (
        <form className="stack change-form" onSubmit={submit} aria-label={acting.kind === 'escalate' ? 'Escalate to the Administrator' : acting.label}>
          <label>
            {acting.kind === 'escalate' ? 'Note for the Administrator (only this note, the project, category, model and run are sent)' : `Note for “${acting.label}”`}
            <textarea rows={2} maxLength={MAX_NOTE} value={note} onChange={(e) => setNote(e.target.value)} autoFocus />
          </label>
          {error && <Notice tone="error">{error}</Notice>}
          <span className="actions">
            <Button type="submit" variant="main" disabled={busy}>{acting.kind === 'escalate' ? 'Escalate' : acting.label}</Button>
            <Button type="button" onClick={() => setActing(null)}>Cancel</Button>
          </span>
        </form>
      )}
    </Box>
  );
}

/** Project → Feedback. The Project Manager and Deputy see the project's feedback and can move it along; others see their own. */
export function Feedback({ projectId }: { projectId: string }) {
  const [data, setData] = useState<{ feedback: FeedbackView[]; canReview: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    listFeedback(projectId).then(setData, (e) => setError(errText(e)));
  }, [projectId]);
  const changed = useCallback((f: FeedbackView) => setData((d) => (d ? { ...d, feedback: d.feedback.map((x) => (x.id === f.id ? f : x)) } : d)), []);

  if (!data) return error ? <Notice tone="error">{error}</Notice> : <p className="loading">Loading</p>;
  return (
    <section aria-label="Feedback" className="stack">
      <h2>Feedback on AI output</h2>
      <p className="meta">
        {data.canReview ? 'Everything reported on this project.' : 'What you have reported, and where it stands.'} Feedback never trains a model or changes a draft, a record or a setting.
      </p>
      {data.feedback.length === 0 && <Empty>No feedback yet.</Empty>}
      <ul className="plain">
        {data.feedback.map((f) => <Item key={f.id} projectId={projectId} f={f} canReview={data.canReview} onChanged={changed} />)}
      </ul>
    </section>
  );
}
