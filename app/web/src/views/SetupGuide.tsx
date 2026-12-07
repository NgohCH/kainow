import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api } from '../api.ts';
import { dayText, installText } from '../golive.ts';
import { firstBackupDueText } from '../operations.ts';
import { STAGES, confirmedText, lineState, progressText, withFrom, type GuideLine, type GuideView } from '../setupGuide.ts';
import { Box } from '../ui/Box.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { PageHeader } from '../ui/PageHeader.tsx';
import { StatTile } from '../ui/StatTile.tsx';
import { StatusLabel } from '../ui/StatusLabel.tsx';

const message = (e: unknown): string => (e instanceof ApiError ? e.message : 'Something went wrong. Try again.');

type Action = 'confirm' | 'withdraw';

/** Runs an action; resolves to null when it worked, or to the message to show when it did not. */
type OnAction = (key: string, action: Action, note: string) => Promise<string | null>;

function Line({ l, busy, onAction }: { l: GuideLine; busy: boolean; onAction: OnAction }) {
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const item = useRef<HTMLLIElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const errorId = `note-error-${l.key}`;
  const state = lineState(l);
  const confirmed = confirmedText(l);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const failed = await onAction(l.key, 'confirm', note.trim());
    if (failed === null) {
      setAsking(false);
      setNote('');
      setFormError(null);
      return;
    }
    // Refused (a note that looks like a secret, too long, or the checklist closed): keep what was typed, say why beside it.
    setFormError(failed);
    requestAnimationFrame(() => field.current?.focus());
  }

  return (
    <li ref={item} tabIndex={-1} id={`line-${l.key}`} className="golive-step">
      <Box meaning={state.meaning}>
        <h3 className="box-title golive-step-text">{l.text}</h3>
        <p><StatusLabel meaning={state.meaning} word={state.word} /></p>
        <p>{l.explanation}</p>
        {l.missing && l.missing.length > 0 && <p>Still needed: {l.missing.join(', ')}.</p>}
        {l.waiting && <p className="meta">{l.waiting}</p>}
        {confirmed && <p className="meta">{confirmed}</p>}
        {l.note && <p className="meta">Note: {l.note}</p>}
        <p>
          {l.link.startsWith('#/') ? (
            <a href={withFrom(l.link)}>
              {l.linkText}<span className="visually-hidden">, for: {l.text}</span>
            </a>
          ) : (
            <span className="meta">{installText(l.link)}</span>
          )}
        </p>
        {l.kind === 'guide_confirm' && !asking && (
          <div className="golive-actions">
            {l.done ? (
              <Button disabled={busy} onClick={() => void onAction(l.key, 'withdraw', '')} aria-label={`Withdraw: ${l.text}`}>Withdraw</Button>
            ) : (
              <Button disabled={busy} onClick={() => setAsking(true)} aria-label={`Confirm: ${l.text}`}>Confirm</Button>
            )}
          </div>
        )}
        {asking && (
          <form className="stack golive-form" onSubmit={(e) => void submit(e)} aria-label={`Confirm: ${l.text}`}>
            <label>
              Note (optional, up to 200 characters)
              <input ref={field} type="text" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} autoFocus
                aria-invalid={formError ? true : undefined} aria-describedby={formError ? errorId : undefined} />
            </label>
            {formError && <Notice tone="error" id={errorId} role="alert">{formError}</Notice>}
            <div className="golive-actions">
              <Button type="submit" variant="main" disabled={busy}>Confirm</Button>
              <Button variant="quiet" onClick={() => { setAsking(false); setNote(''); setFormError(null); item.current?.focus(); }}>Cancel</Button>
            </div>
          </form>
        )}
      </Box>
    </li>
  );
}

/** The Administrator's setup guide (D173): from Finish setup to go-live, from live data. */
export function SetupGuide() {
  const [data, setData] = useState<GuideView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [announce, setAnnounce] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setError(null);
    api.get<GuideView>('/setup-guide').then(setData, (e: unknown) => setError(message(e)));
  }, []);
  useEffect(load, [load]);

  async function act(key: string, action: Action, note: string): Promise<string | null> {
    setBusy(true);
    setActionError(null);
    try {
      const path = action === 'confirm' ? `/setup-guide/confirmations/${key}` : `/setup-guide/confirmations/${key}/withdraw`;
      const next = await api.post<GuideView>(path, action === 'confirm' ? (note ? { note } : {}) : undefined);
      setData(next);
      window.dispatchEvent(new Event('golive-changed'));
      setAnnounce(action === 'confirm' ? 'Confirmed.' : 'Withdrawn.');
      // The button pressed is gone; focus moves to the line itself.
      requestAnimationFrame(() => document.getElementById(`line-${key}`)?.focus());
      return null;
    } catch (e) {
      const text = message(e);
      // A refused note is said beside its form; anything else at the top of the page.
      if (action === 'withdraw' || (e instanceof ApiError && e.status === 409)) setActionError(text);
      // The checklist may have closed meanwhile; show what is true now.
      if (e instanceof ApiError && e.status === 409) load();
      return text;
    } finally {
      setBusy(false);
    }
  }

  const due = data?.firstBackup ? firstBackupDueText('none', data.firstBackup) : null;

  return (
    <main className="page golive-page">
      <PageHeader
        crumbs={[{ text: 'Settings', href: '#/settings' }]}
        title="Setup guide"
        intro="From Finish setup to go-live. Kainow checks most lines itself from what it can see; the server lines are for whoever installed Kainow. The go-live checklist stays the formal record."
      />
      <p className="visually-hidden" role="status" aria-live="polite">{announce}</p>
      {error && (
        <Notice tone="error" role="alert">
          {error} <Button onClick={load}>Retry</Button>
        </Notice>
      )}
      {actionError && <Notice tone="error" role="alert">{actionError}</Notice>}
      {!data && !error && <p className="loading" role="status">Loading</p>}
      {data && data.closedAt && (
        <Box title="Kainow is live" meaning="closed">
          <p>The go-live checklist closed on {dayText(data.closedAt)}. This guide is finished.</p>
          <p><a href="#/go-live">Open the go-live checklist</a> for the record, and <a href="#/admin/operations">Operations</a> for backups, disks and updates now.</p>
        </Box>
      )}
      {data && !data.closedAt && (
        <>
          {due && (
            <Box title="Backups" meaning={data.firstBackup?.phase === 'overdue' ? 'failing' : 'attention'}>
              <p>{due}</p>
            </Box>
          )}
          <div className="stat-grid">
            <StatTile label="Progress" value={`${data.done} of ${data.total}`} meter={{ value: data.done, max: data.total, text: progressText(data.done, data.total) }} />
          </div>
          {STAGES.map((s) => {
            const lines = data.lines.filter((l) => l.stage === s.stage);
            if (lines.length === 0) return null;
            return (
              <section key={s.stage} aria-labelledby={`stage-${s.stage}`}>
                <h2 id={`stage-${s.stage}`}>{s.heading}</h2>
                <p className="meta">{s.intro}</p>
                {/* role="list" keeps the list announced as one where list-style is removed (Safari). */}
                <ol className="golive-list" role="list">
                  {lines.map((l) => <Line key={l.key} l={l} busy={busy} onAction={act} />)}
                </ol>
              </section>
            );
          })}
        </>
      )}
    </main>
  );
}
