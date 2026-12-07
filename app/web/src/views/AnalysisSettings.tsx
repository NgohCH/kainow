import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../api.ts';
import {
  explanationSentence,
  getOrganisationAnalysis,
  getProjectAnalysis,
  historyLine,
  inheritanceLines,
  organisationChange,
  orgDraftFrom,
  type OrgAnalysisView,
  clearBody,
  type ProjectAnalysisView,
  projectChange,
  projectDraftFrom,
  projectReadOnlyMessage,
  putOrganisationAnalysis,
  putProjectAnalysis,
  quietError,
  type SettingsHistoryRow,
} from '../analysisSettings.ts';
import { formatWhen } from '../format.ts';
import { Box } from '../ui/Box.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { Empty } from '../ui/Empty.tsx';

const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'That did not work. Try again.');

function History({ rows }: { rows: SettingsHistoryRow[] }) {
  if (rows.length === 0) return <Empty>No changes yet.</Empty>;
  return (
    <details>
      <summary>Change history ({rows.length})</summary>
      <ul className="plain">
        {rows.map((h) => {
          const l = historyLine(h);
          return <li key={h.id}>{formatWhen(h.at)}: {l.who} {l.what} — {l.reason}</li>;
        })}
      </ul>
    </details>
  );
}

/** Shared by both forms: the saved message gets focus, so a screen reader reads it where the person was working. */
function useSavedNotice() {
  const [notice, setNotice] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (notice) ref.current?.focus();
  }, [notice]);
  return { notice, setNotice, ref };
}

/** What the Automatic analysis setting shows now: the sentence for the organisation's values and who may change them. Reloads when `version` changes. */
export function OrganisationAnalysisCurrent({ version = 0 }: { version?: number }) {
  const [view, setView] = useState<OrgAnalysisView | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    getOrganisationAnalysis().then(setView, (e) => setError(errText(e)));
  }, [version]);
  if (!view) return error ? <Notice tone="error">{error}</Notice> : <p className="loading">Loading</p>;
  return (
    <>
      <p className="meta">{explanationSentence(view)} Projects use this unless you let them set their own. Changes never reprocess past messages.</p>
    </>
  );
}

/** Administration → Organisation: the organisation's values and the delegation switch. Enterprise Administrator only. `bare` leaves the heading to the settings box around it. */
export function OrganisationAnalysisSettings({ bare = false, onSaved }: { bare?: boolean; onSaved?: () => void } = {}) {
  const [view, setView] = useState<OrgAnalysisView | null>(null);
  const [draft, setDraft] = useState(orgDraftFrom({ automatic: true, quietMinutes: 5, projectsMayChange: false, history: [] }));
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const saved = useSavedNotice();

  const show = useCallback((v: OrgAnalysisView) => {
    setView(v);
    setDraft(orgDraftFrom(v));
  }, []);
  useEffect(() => {
    getOrganisationAnalysis().then(show, (e) => setError(errText(e)));
  }, [show]);

  if (!view) return error ? <Notice tone="error">{error}</Notice> : <p className="loading">Loading</p>;
  const quiet = quietError(draft.quietText);
  const body = organisationChange(view, draft, reason);

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    saved.setNotice(null);
    if (quiet) return setError(quiet);
    if (!body || !view) return;
    if (reason.trim() === '') return setError('Give a reason for the change.');
    try {
      show(await putOrganisationAnalysis(body));
      setReason('');
      saved.setNotice('Saved. The change applies from the next check.');
      onSaved?.();
    } catch (err) {
      setError(errText(err));
    }
  }

  return (
    <form className="stack" onSubmit={save} aria-label="Automatic analysis for the organisation">
      {!bare && <h2>Automatic analysis</h2>}
      {!bare && <p className="meta">{explanationSentence(view)} Projects use this unless you let them set their own. Changes never reprocess past messages.</p>}
      <fieldset className="stack settings-group">
        <legend>Organisation values</legend>
        <label className="check">
          <input type="checkbox" checked={draft.automatic} onChange={(e) => setDraft({ ...draft, automatic: e.target.checked })} /> Analyse discussions automatically
        </label>
        <label>
          Quiet period in minutes
          <input inputMode="numeric" value={draft.quietText} aria-invalid={quiet ? true : undefined} aria-describedby={quiet ? 'quiet-error quiet-hint' : 'quiet-hint'} onChange={(e) => setDraft({ ...draft, quietText: e.target.value })} />
          <span id="quiet-hint" className="hint">A whole number of minutes from 5 to 30. Analysis starts after this long without new messages.</span>
          {quiet && <span id="quiet-error" role="alert" className="field-error">{quiet}</span>}
        </label>
        <p className="meta">Fixed in this version: at most 2 automatic analyses per thread in any rolling 20 minutes.</p>
      </fieldset>
      <fieldset className="stack settings-group">
        <legend>What projects may change for themselves</legend>
        <label className="check">
          <input type="checkbox" checked={draft.projectsMayChange} onChange={(e) => setDraft({ ...draft, projectsMayChange: e.target.checked })} /> Projects may change automatic analysis
        </label>
      </fieldset>
      <Box as="div" className="stack">
        <label>
          Reason for the change
          <textarea required rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
        {error && <Notice tone="error">{error}</Notice>}
        {!body && <p className="meta">Change a setting to save it.</p>}
        <Button type="submit" variant="main" disabled={!body || !!quiet}>Save changes</Button>
      </Box>
      <div ref={saved.ref} role="status" tabIndex={-1}>{saved.notice && <Notice tone="success" live={false}>{saved.notice}</Notice>}</div>
      <History rows={view.history} />
    </form>
  );
}

/**
 * Project → Settings. Everyone who can read the project sees the values; editing follows `canEdit`. `bare` leaves the
 * heading to the settings box around it; `onSaved` tells the page that the values in force changed.
 */
export function ProjectAnalysisSettings({ projectId, bare = false, onSaved }: { projectId: string; bare?: boolean; onSaved?: () => void }) {
  const [view, setView] = useState<ProjectAnalysisView | null>(null);
  const [draft, setDraft] = useState(projectDraftFrom({ automatic: true, quietMinutes: 5, projectsMayChange: false, source: { automatic: 'organisation', quietMinutes: 'organisation' }, own: { automatic: null, quietMinutes: null }, canEdit: false, history: [] }));
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const saved = useSavedNotice();

  const show = useCallback((v: ProjectAnalysisView) => {
    setView(v);
    setDraft(projectDraftFrom(v));
  }, []);
  useEffect(() => {
    getProjectAnalysis(projectId).then(show, (e) => setError(errText(e)));
  }, [projectId, show]);

  if (!view) return error ? <Notice tone="error">{error}</Notice> : <p className="loading">Loading</p>;
  const from = inheritanceLines(view);
  const why = projectReadOnlyMessage(view);
  const quiet = draft.quietBack ? null : quietError(draft.quietText);
  const body = projectChange(view, draft, reason);

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    saved.setNotice(null);
    if (quiet) return setError(quiet);
    if (!body) return;
    if (reason.trim() === '') return setError('Give a reason for the change.');
    try {
      show(await putProjectAnalysis(projectId, body));
      setReason('');
      saved.setNotice('Saved. The change applies from the next check.');
      onSaved?.();
    } catch (err) {
      setError(errText(err));
    }
  }

  return (
    <section aria-label="Automatic analysis for this project" className="stack">
      {!bare && <h2>Automatic analysis</h2>}
      <p className="meta">{explanationSentence(view)}</p>
      {why !== null ? (
        <>
          <dl className="facts">
            <div><dt>Automatic analysis</dt><dd>{view.automatic ? 'On' : 'Off'}<span className="meta"> · {from.automatic}</span></dd></div>
            <div><dt>Quiet period</dt><dd>{view.quietMinutes} minutes<span className="meta"> · {from.quietMinutes}</span></dd></div>
          </dl>
          <p className="meta">{why}</p>
          {view.canClear && clearBody(view, reason) && (
            <Box><form
              className="stack"
              onSubmit={async (e) => {
                e.preventDefault();
                setError(null);
                saved.setNotice(null);
                const clear = clearBody(view, reason);
                if (!clear || reason.trim() === '') return setError('Give a reason for the change.');
                try {
                  show(await putProjectAnalysis(projectId, clear));
                  setReason('');
                  saved.setNotice('Saved. This project now uses the organisation’s values.');
                  onSaved?.();
                } catch (err) {
                  setError(errText(err));
                }
              }}
            >
              <label>
                Reason for the change
                <textarea required rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
              </label>
              <Button type="submit" variant="main">Use the organisation&apos;s value</Button>
            </form></Box>
          )}
        </>
      ) : (
        <form className="stack" onSubmit={save}>
          <fieldset className="stack settings-group">
            <legend>This project</legend>
            <div className="setting">
              <label className="check">
                <input type="checkbox" checked={draft.automatic} disabled={draft.automaticBack} onChange={(e) => setDraft({ ...draft, automatic: e.target.checked })} /> Analyse discussions automatically
              </label>
              <span className="hint">{from.automatic}</span>
              {view.source.automatic === 'project' && (
                <Button type="button" variant="quiet" aria-pressed={draft.automaticBack} onClick={() => setDraft({ ...draft, automaticBack: !draft.automaticBack })}>
                  {draft.automaticBack ? 'Keep the value set for this project' : "Use the organisation's value"}
                </Button>
              )}
            </div>
            <div className="setting">
              <label>
                Quiet period in minutes
                <input inputMode="numeric" value={draft.quietText} disabled={draft.quietBack} aria-invalid={quiet ? true : undefined} aria-describedby={quiet ? 'project-quiet-error project-quiet-hint' : 'project-quiet-hint'} onChange={(e) => setDraft({ ...draft, quietText: e.target.value })} />
                <span id="project-quiet-hint" className="hint">A whole number of minutes from 5 to 30.</span>
                {quiet && <span id="project-quiet-error" role="alert" className="field-error">{quiet}</span>}
              </label>
              <span className="hint">{from.quietMinutes}</span>
              {view.source.quietMinutes === 'project' && (
                <Button type="button" variant="quiet" aria-pressed={draft.quietBack} onClick={() => setDraft({ ...draft, quietBack: !draft.quietBack })}>
                  {draft.quietBack ? 'Keep the value set for this project' : "Use the organisation's value"}
                </Button>
              )}
            </div>
          </fieldset>
          <Box as="div" className="stack">
            <label>
              Reason for the change
              <textarea required rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
            </label>
            {error && <Notice tone="error">{error}</Notice>}
            {!body && <p className="meta">Change a setting to save it.</p>}
            <Button type="submit" variant="main" disabled={!body || !!quiet}>Save changes</Button>
          </Box>
        </form>
      )}
      {why !== null && error && <Notice tone="error">{error}</Notice>}
      <div ref={saved.ref} role="status" tabIndex={-1}>{saved.notice && <Notice tone="success" live={false}>{saved.notice}</Notice>}</div>
      <History rows={view.history} />
    </section>
  );
}
