import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { QuarantineNote, ReportSecret } from './ReportSecret.tsx';
import { ApiError, type Membership } from '../api.ts';
import {
  AI_DRAFT_LABEL,
  type AudienceView,
  type DraftView,
  diffLines,
  draftBanner,
  draftMinutesWarning,
  getMinutes,
  getMinutesVersion,
  type MinutesView,
  publishConfirmation,
  publishDraft,
  requestMinutesDraft,
  saveMinutes,
  submitDraft,
} from '../discussion.ts';
import { canFlagDraft } from '../feedback.ts';
import { formatWhen } from '../format.ts';
import { FeedbackButton } from './Feedback.tsx';
import { PersonName } from '../ui/PersonName.tsx';
import { SharingNotice } from '../ui/SharingNotice.tsx';
import { Button } from '../ui/Button.tsx';
import { Empty } from '../ui/Empty.tsx';
import { Notice } from '../ui/Notice.tsx';
import { Box } from '../ui/Box.tsx';

const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Try again.');

/** The meeting's draft minutes, loaded again whenever `tick` changes (the thread poll) or `reload` is called. */
export function useMinutes(threadId: string, enabled: boolean, tick: number): { minutes: MinutesView | null; reload: () => void } {
  const [minutes, setMinutes] = useState<MinutesView | null>(null);
  const [bump, setBump] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let stale = false;
    getMinutes(threadId).then(
      (m) => !stale && setMinutes(m),
      () => undefined,
    );
    return () => {
      stale = true;
    };
  }, [threadId, enabled, tick, bump]);
  return { minutes, reload: useCallback(() => setBump((b) => b + 1), []) };
}

type Mode = 'view' | 'edit' | 'compare';

/** The Draft minutes panel: current draft, version list, compare, Edit, Draft minutes, Publish and Submit for publication. */
export function MinutesPanel({
  threadId,
  projectId,
  title,
  minutes,
  reload,
  audience,
  memberships,
}: {
  threadId: string;
  projectId: string;
  title: string;
  minutes: MinutesView | null;
  reload: () => void;
  audience: AudienceView;
  memberships: Membership[];
}) {
  const [picked, setPicked] = useState<number | null>(null); // a version other than the newest, being looked at
  const [pickedDraft, setPickedDraft] = useState<DraftView | null>(null);
  const [mode, setMode] = useState<Mode>('view');
  const [editText, setEditText] = useState('');
  const [editBase, setEditBase] = useState(0);
  const [compare, setCompare] = useState<{ a: number; b: number; aText: string; bText: string } | null>(null);
  // The version the person chose to publish or submit is kept here, so a newer AI draft arriving by polling
  // does not silently change what the confirmation sends.
  const [confirming, setConfirming] = useState<{ kind: 'publish' | 'submit'; versionNo: number } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [link, setLink] = useState<{ href: string; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const cache = useRef(new Map<number, DraftView>());

  const newest = minutes?.current ?? null;
  const shown = picked !== null && picked !== newest?.versionNo ? pickedDraft : newest;

  useEffect(() => {
    if (picked === null || picked === newest?.versionNo) {
      setPickedDraft(null);
      return;
    }
    let stale = false;
    getMinutesVersion(threadId, picked).then(
      (d) => !stale && setPickedDraft(d),
      (e) => !stale && setError(errText(e)),
    );
    return () => {
      stale = true;
    };
  }, [threadId, picked, newest?.versionNo]);

  async function bodyOf(versionNo: number): Promise<string> {
    if (newest && versionNo === newest.versionNo) return newest.body;
    const hit = cache.current.get(versionNo);
    if (hit) return hit.body;
    const d = await getMinutesVersion(threadId, versionNo);
    cache.current.set(versionNo, d);
    return d.body;
  }

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    setLink(null);
    try {
      await work();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  }

  const askForDraft = () =>
    run(async () => {
      await requestMinutesDraft(threadId);
      setNotice('A new AI draft was requested. It appears here when it is ready.');
    });

  async function save(e: FormEvent) {
    e.preventDefault();
    await run(async () => {
      try {
        await saveMinutes(threadId, editText, editBase);
        setMode('view');
        setPicked(null);
        reload();
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) {
          // Someone saved a newer version: show it, keep this person's text, now based on the newer version.
          const current = (err.data as { current?: DraftView | null } | undefined)?.current;
          setEditBase(current?.versionNo ?? editBase);
          reload();
          throw new ApiError(`${err.message}. The newest version is now shown; your text is kept. Save again to replace it, or cancel.`, 409);
        }
        throw err;
      }
    });
  }

  const publish = () =>
    run(async () => {
      if (!confirming) return;
      const r = await publishDraft(threadId, confirming.versionNo);
      setConfirming(null);
      setNotice(r.notice ?? 'Published.');
      setLink({ href: `#/notes/${r.sourceId}`, text: 'Open the published minutes' });
    });

  const submit = () =>
    run(async () => {
      if (!confirming) return;
      const r = await submitDraft(threadId, confirming.versionNo);
      setConfirming(null);
      setNotice('Submitted for publication. A reviewer will publish it or return it with a reason.');
      setLink({ href: `#/notes/${r.id}`, text: 'Open the submission' });
    });

  async function startCompare(other: number, base: number) {
    await run(async () => {
      setCompare({ a: other, b: base, aText: await bodyOf(other), bText: await bodyOf(base) });
      setMode('compare');
    });
  }

  const warning = draftMinutesWarning(minutes?.hasHumanVersion ?? false);
  const banner = shown ? draftBanner(shown) : null;
  const canSubmit = !!minutes && minutes.canEdit && !minutes.canPublish;
  const versions = minutes?.versions ?? [];

  return (
    <Box as="aside" className="minutes" labelledBy={`minutes-heading-${threadId}`}>
      <h2 id={`minutes-heading-${threadId}`} className="box-title">Draft minutes</h2>
      {!minutes && <p className="loading">Loading</p>}
      {minutes && !shown && (
        <Empty>
          There is no draft yet. Press Draft minutes to have the AI write one from the messages{minutes.canEdit ? ', or write the minutes yourself' : ''}.
        </Empty>
      )}
      {shown && banner && mode === 'view' && (
        <div className={banner.className} tabIndex={0} aria-label={`Version ${shown.versionNo} of the draft minutes`}>
          <p className="ai-label draft-label">{banner.label}</p>
          <QuarantineNote text={shown.quarantineLabel} />
          <p className="meta">
            Version {shown.versionNo}, {formatWhen(shown.createdAt)}, covers messages up to #{shown.coversThroughNo}
            {banner.fromLine ? ` · ${banner.fromLine}` : ''}
          </p>
          <pre className="minutes-text">{shown.body}</pre>
        </div>
      )}
      {mode === 'edit' && (
        <form className="stack" onSubmit={save}>
          <label>
            Edit the minutes (plain Markdown, up to 100,000 characters)
            <textarea value={editText} onChange={(e) => setEditText(e.target.value)} rows={16} maxLength={100000} required autoFocus />
          </label>
          <span className="actions">
            <Button type="submit" variant="main" disabled={busy || editText.trim() === ''}>Save as a new version</Button>
            <Button type="button" onClick={() => { setMode('view'); setError(null); }}>Cancel</Button>
          </span>
        </form>
      )}
      {mode === 'compare' && compare && (
        <section aria-label="Compare versions">
          <h3>Version {compare.a} compared with version {compare.b}</h3>
          <p className="meta">Lines marked + were added and lines marked − were removed.</p>
          <div className="diff" role="group" aria-label="Differences">
            {diffLines(compare.aText, compare.bText).map((l, i) => (
              <div key={i} className={`diff-${l.kind}`}>
                <span className="diff-mark">{l.kind === 'added' ? '+' : l.kind === 'removed' ? '−' : ' '}</span>
                <span className="visually-hidden">{l.kind === 'added' ? 'Added: ' : l.kind === 'removed' ? 'Removed: ' : 'Unchanged: '}</span>
                {l.text || ' '}
              </div>
            ))}
          </div>
          <Button type="button" variant="quiet" onClick={() => { setMode('view'); setCompare(null); }}>Close the comparison</Button>
        </section>
      )}

      {versions.length > 0 && (
        <nav aria-label="Draft versions">
          <p className="meta">Versions</p>
          <ul className="versions-list">
            {versions.map((v) => (
              <li key={v.versionNo}>
                <Button
                  type="button"
                  variant="quiet"
                  aria-current={(shown?.versionNo ?? 0) === v.versionNo ? 'true' : undefined}
                  onClick={() => { setPicked(v.versionNo); setMode('view'); setCompare(null); }}
                >
                  Version {v.versionNo}
                </Button>{' '}
                <span className="meta">
                  {v.origin === 'ai' ? AI_DRAFT_LABEL : <>Edited by {v.author ? <PersonName person={v.author} /> : 'a person'}</>}{v.origin === 'ai' && v.label ? ` (${v.label})` : ''}, {formatWhen(v.createdAt)}
                </span>
              </li>
            ))}
          </ul>
          {versions.length > 1 && shown && (
            <label>
              Compare version {shown.versionNo} with
              <select
                value=""
                onChange={(e) => {
                  if (e.target.value) void startCompare(Number(e.target.value), shown.versionNo);
                }}
              >
                <option value="">Choose a version</option>
                {versions.filter((v) => v.versionNo !== shown.versionNo).map((v) => (
                  <option key={v.versionNo} value={v.versionNo}>Version {v.versionNo}</option>
                ))}
              </select>
            </label>
          )}
        </nav>
      )}

      <div className="actions">
        <Button type="button" disabled={busy} onClick={askForDraft}>Draft minutes</Button>
        {minutes?.canEdit && mode !== 'edit' && newest && (
          <Button
            type="button"
            disabled={busy || shown?.versionNo !== newest.versionNo}
            onClick={() => { setEditText(newest.body); setEditBase(newest.versionNo); setMode('edit'); setError(null); }}
          >
            Edit
          </Button>
        )}
        {minutes?.canEdit && mode !== 'edit' && !newest && (
          <Button type="button" disabled={busy} onClick={() => { setEditText(''); setEditBase(0); setMode('edit'); setError(null); }}>Write minutes</Button>
        )}
        {minutes?.canPublish && shown && <Button type="button" variant="main" disabled={busy} onClick={() => setConfirming({ kind: 'publish', versionNo: shown.versionNo })}>Publish</Button>}
        {canSubmit && shown && <Button type="button" variant={minutes?.canPublish ? 'plain' : 'main'} disabled={busy} onClick={() => setConfirming({ kind: 'submit', versionNo: shown.versionNo })}>Submit for publication</Button>}
        {shown && mode === 'view' && shown.id && <ReportSecret projectId={projectId} kind="minutes_draft" id={shown.id} label={`version ${shown.versionNo} of the draft minutes`} />}
        {shown && mode === 'view' && canFlagDraft(shown) && shown.id && (
          <FeedbackButton projectId={projectId} targetKind="minutes_draft" targetId={shown.id} label={`Give feedback on version ${shown.versionNo}`} />
        )}
      </div>
      {warning && <Notice tone="warning" live={false}>{warning}</Notice>}
      {confirming && (
        <Box as="div" className="confirm-panel" role="group" label={confirming.kind === 'publish' ? 'Confirm publishing' : 'Confirm submitting'}>
          <p>
            {confirming.kind === 'publish'
              ? publishConfirmation(title, confirming.versionNo, audience, memberships)
              : `Submit version ${confirming.versionNo} of ${title} for a reviewer to publish. Only you and the reviewers can see it until then.`}
          </p>
          {newest && newest.versionNo !== confirming.versionNo && (
            <Notice tone="warning">
              A newer version (version {newest.versionNo}) arrived after you pressed {confirming.kind === 'publish' ? 'Publish' : 'Submit for publication'}. This
              still {confirming.kind === 'publish' ? 'publishes' : 'submits'} version {confirming.versionNo}. To use the newer version, cancel and read it first.
            </Notice>
          )}
          {confirming.kind === 'publish' && <SharingNotice projectId={projectId} />}
          <span className="actions">
            <Button type="button" variant="main" disabled={busy} onClick={confirming.kind === 'publish' ? publish : submit}>
              {confirming.kind === 'publish' ? `Publish version ${confirming.versionNo}` : `Submit version ${confirming.versionNo}`}
            </Button>
            <Button type="button" onClick={() => setConfirming(null)}>Cancel</Button>
          </span>
        </Box>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {notice && (
        <p role="status" className="meta">
          {notice} {link && <a href={link.href}>{link.text}</a>}
        </p>
      )}
    </Box>
  );
}
