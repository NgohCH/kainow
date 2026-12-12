import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api } from '../api.ts';
import { dayLabel } from '../dashboard.ts';
import { EMAIL_CHOICES, type EmailChoice, type EmailPreferences } from '../notifications.ts';
import { Box } from '../ui/Box.tsx';
import { Button } from '../ui/Button.tsx';
import { DateField } from '../ui/DateField.tsx';
import { Empty } from '../ui/Empty.tsx';
import { Notice } from '../ui/Notice.tsx';

const message = (e: unknown): string => (e instanceof ApiError ? e.message : 'Something went wrong. Try again.');

/**
 * Email choices per project and away dates (spec 9). On My profile → Notifications since the usability review (U12):
 * the Notifications page is for the notices themselves and links here.
 */
export function EmailPreferencesSection() {
  const [prefs, setPrefs] = useState<EmailPreferences | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<Record<string, string>>({});
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [note, setNote] = useState('');
  const [awayError, setAwayError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [awayNote, setAwayNote] = useState('');
  const awayHeading = useRef<HTMLHeadingElement>(null);

  const load = useCallback(() => {
    setError(null);
    api.get<EmailPreferences>('/email-preferences').then(setPrefs, (e: unknown) => setError(message(e)));
  }, []);
  useEffect(load, [load]);

  // Quick changes to one project's choice (audit L18): one save at a time per project, the latest choice sent last, and a
  // failure goes back to what the server last kept, so the screen never shows a choice the server did not keep.
  const kept = useRef<Record<string, EmailChoice>>({});
  const wanted = useRef<Record<string, EmailChoice>>({});
  const sending = useRef<Record<string, boolean>>({});
  const show = (projectId: string, choice: EmailChoice) =>
    setPrefs((cur) => cur && { ...cur, projects: cur.projects.map((p) => (p.projectId === projectId ? { ...p, choice } : p)) });
  async function choose(projectId: string, choice: EmailChoice) {
    if (!prefs) return;
    if (!sending.current[projectId]) {
      const shown = prefs.projects.find((p) => p.projectId === projectId)?.choice;
      if (!shown) return;
      kept.current[projectId] = shown as EmailChoice;
    }
    wanted.current[projectId] = choice;
    show(projectId, choice);
    setStatus((s) => ({ ...s, [projectId]: 'Saving' }));
    // A save under way sends the latest choice when it ends.
    if (sending.current[projectId]) return;
    sending.current[projectId] = true;
    try {
      while (wanted.current[projectId] !== kept.current[projectId]) {
        const sent = wanted.current[projectId];
        try {
          await api.put(`/email-preferences/${projectId}`, { choice: sent });
          kept.current[projectId] = sent;
        } catch (e) {
          // A newer choice is still tried; otherwise the screen goes back to what the server kept.
          if (wanted.current[projectId] !== sent) continue;
          wanted.current[projectId] = kept.current[projectId];
          show(projectId, kept.current[projectId]);
          setStatus((s) => ({ ...s, [projectId]: `Not saved. ${message(e)}` }));
          return;
        }
      }
      setStatus((s) => ({ ...s, [projectId]: 'Saved' }));
    } finally {
      sending.current[projectId] = false;
    }
  }

  async function addAway(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setAwayError(null);
    setAwayNote('');
    try {
      await api.post('/away-periods', { startsOn: start, endsOn: end, ...(note.trim() ? { note: note.trim() } : {}) });
      setStart('');
      setEnd('');
      setNote('');
      setAwayNote('Away dates added.');
      load();
    } catch (err) {
      setAwayError(message(err));
    } finally {
      setBusy(false);
    }
  }

  async function removeAway(id: string) {
    setAwayError(null);
    setAwayNote('');
    try {
      await api.delete(`/away-periods/${id}`);
      setAwayNote('Away dates removed.');
      // The Remove button goes with its row, so focus moves to the heading above the list.
      awayHeading.current?.focus();
      load();
    } catch (err) {
      setAwayError(message(err));
    }
  }

  return (
    <>
    <Box labelledBy="email-prefs-heading" className="email-prefs">
      <h3 id="email-prefs-heading" className="box-title">Email preferences</h3>
      <p className="meta">Urgent notices are escalations, alerts about unavailable assignees and due dates set in the past.</p>
      {error && (
        <Notice tone="error">
          {error} <Button type="button" onClick={load}>Retry</Button>
        </Notice>
      )}
      {!prefs && !error && <p className="loading" role="status">Loading</p>}
      {prefs && (
        <>
          {prefs.projects.length === 0 && <p className="meta">You do not hold a role in any project, so there is nothing to set.</p>}
          {prefs.projects.map((p) => (
            <fieldset key={p.projectId} className="pref-project">
              <legend>{p.name}</legend>
              {EMAIL_CHOICES.map((c) => (
                <label key={c.value}>
                  <input type="radio" name={`pref-${p.projectId}`} value={c.value} checked={p.choice === c.value} onChange={() => void choose(p.projectId, c.value)} />
                  {c.label}
                </label>
              ))}
              <p className="pref-status meta" role="status" aria-live="polite">{status[p.projectId] ?? ''}</p>
            </fieldset>
          ))}
        </>
      )}
    </Box>
    {prefs && (
      <Box labelledBy="away-heading">
          <h3 id="away-heading" className="box-title" ref={awayHeading} tabIndex={-1}>Away dates</h3>
          <p className="meta" role="status" aria-live="polite">{awayNote}</p>
          <p className="meta">No notice emails or digests are sent to you on these dates (UTC+8, both days included). They are sent after you return.</p>
          {prefs.away.length === 0 ? (
            <Empty>No away dates set.</Empty>
          ) : (
            <ul className="plain">
              {prefs.away.map((a) => (
                <li key={a.id}>
                  {dayLabel(a.startsOn)} to {dayLabel(a.endsOn)}
                  {a.note ? `: ${a.note}` : ''}{' '}
                  <Button type="button" variant="danger" size="small" onClick={() => void removeAway(a.id)} aria-label={`Remove away dates ${dayLabel(a.startsOn)} to ${dayLabel(a.endsOn)}`}>
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <form onSubmit={addAway} className="stack away-form" aria-label="Add away dates">
            <DateField label="Start date" required value={start} onChange={(e) => setStart(e.target.value)} />
            <DateField label="End date" required value={end} onChange={(e) => setEnd(e.target.value)} aria-describedby={awayError ? 'away-error' : undefined} />
            <label>
              Note (optional)
              <input type="text" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
            {awayError && <p id="away-error" role="alert" className="field-error">{awayError}</p>}
            <Button type="submit" variant="main" disabled={busy}>Add away dates</Button>
          </form>
      </Box>
    )}
    </>
  );
}
