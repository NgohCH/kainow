import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { QuarantineNote, ReportSecret } from './ReportSecret.tsx';
import { ApiError, api, type Item, type Kind, type Project, type Run } from '../api.ts';
import { FeedbackButton } from './Feedback.tsx';
import { AuthoriseForm, type Person } from './AuthoriseForm.tsx';
import { ProjectCalendarProvider } from './ProjectCalendar.tsx';
import { ChangeRequestPanel, pendingAuthorisation, useRequests } from './ChangeRequest.tsx';
import { waitingLine, type RequestView } from '../changes.ts';
import { type AlreadyAuthorised, alreadyAuthorisedLine } from '../authoriseMany.ts';
import { plural } from '../format.ts';
import { KINDS, correctionLine, kindWord, needsReason, originalLine, setAsideWarning } from '../ui/corrections.ts';
import { REVIEW_STATUS_LABEL } from '../records.ts';
import { canMarkByOffset, evidenceView, occurrenceChoiceText } from '../discussion.ts';
import { cardForKey, keysHint, mayAct, mayTakeFocus, openingSelection, reviewOwnsKey, stepCard } from '../reviewKeys.ts';
import { buildSegments, contextAround, markedSpan } from '../segments.ts';
import { placeLink, recordHref } from '../proposalLinks.ts';
import { useFocusItem } from './useFocusItem.ts';
import { type EditFields, blocksApproval, dueLine, editFormFrom, formatDay } from '../due.ts';
import { Button } from '../ui/Button.tsx';
import { Empty } from '../ui/Empty.tsx';
import { Notice } from '../ui/Notice.tsx';
import { StatusLabel } from '../ui/StatusLabel.tsx';
import type { Meaning } from '../ui/meanings.ts';
import { StatusRegion } from '../ui/StatusRegion.tsx';
import { DateField } from '../ui/DateField.tsx';

interface RunView {
  projectId: string;
  run: Run;
  source: { sourceId: string; title: string; versionNo: number; sourceKind: string; threadId: string | null; opens?: boolean };
  items: Item[];
  /** What this viewer may do here; note says why approving is not open to them, when it is not. */
  permissions: { approve: boolean; reject: boolean; edit: boolean; note: string | null };
}

const STATUS_LABEL = REVIEW_STATUS_LABEL;
/** The review state of a proposal as a status label: Approve and Reject are plain buttons, so the state shows here (spec §6). */
const REVIEW_MEANING: Record<keyof typeof REVIEW_STATUS_LABEL, Meaning> = { pending: 'review', approved: 'ok', rejected: 'failing' };

/** `focusId`: the proposal its address names, selected, scrolled to and focused once everything has loaded. */
export function Review({ runId, focusId, meId }: { runId: string; focusId?: string; meId: string }) {
  const [view, setView] = useState<RunView | null>(null);
  const [text, setText] = useState<string | null>(null);
  // The source text was read, or could not be.
  const [textTried, setTextTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  // For a quote that repeats: the place the reviewer has picked (an index into the item's occurrences).
  const [pick, setPick] = useState<Record<string, number>>({});
  const [saving, setSaving] = useState<Set<string>>(new Set());
  // The proposal being corrected, and what has been typed so far (type and reason as well as the wording, D130).
  const [editing, setEditing] = useState<(EditFields & { id: string; focusDue: boolean; kind: Kind; reason: string }) | null>(null);
  // Below 900 px the notes open in their own view: the proposal whose passage is being shown there.
  const [sourceFor, setSourceFor] = useState<string | null>(null);
  // The meeting date being typed, while the banner's input is open.
  const [meetingInput, setMeetingInput] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // The proposal whose Authorise form is open, and the project's people to choose from.
  const [authorising, setAuthorising] = useState<string | null>(null);
  // The proposal whose reject form is open, and the reason typed so far.
  const [rejecting, setRejecting] = useState<{ id: string; reason: string } | null>(null);
  const reasonBox = useRef<HTMLTextAreaElement | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  // The organisation's hours in a working day, for estimates written in days; 8 until it is read (C129).
  const [hoursPerDay, setHoursPerDay] = useState(8);
  // Authorisations already waiting for more approvers (a second Owner sees the request, not a fresh form).
  const { requests, reload: reloadRequests } = useRequests(view?.projectId);
  useEffect(() => {
    if (!view?.projectId) return;
    api.get<{ hoursPerDay?: number }>(`/projects/${view.projectId}/records`).then((r) => setHoursPerDay(r.hoursPerDay ?? 8), () => undefined);
    api.get<{ project: Project }>(`/projects/${view.projectId}`).then(
      (r) => {
        const live = r.project.memberships.filter((m) => m.state === 'active' || m.state === 'scheduled');
        setPeople([...new Map(live.map((m) => [m.userId, { userId: m.userId, displayName: m.displayName, email: m.email }])).values()]);
      },
      () => setPeople([]),
    );
  }, [view?.projectId]);

  // A refusal or a "someone else got there first" that belongs to one proposal, shown at its card (M10, H1).
  const [cardNote, setCardNote] = useState<{ id: string; tone: 'error' | 'warning'; text: string } | null>(null);
  /**
   * A 409 means the proposal changed under this reviewer (another reviewer acted first): the run is read again so the
   * card shows where it now stands, and the refusal is shown at the card rather than at the top of the page (M10).
   */
  const refusedAtCard = useCallback(
    async (id: string, e: unknown, fallback: string) => {
      if (e instanceof ApiError && e.status === 409) {
        setCardNote({ id, tone: 'error', text: e.message });
        reloadRequests();
        try {
          setView(await api.get<RunView>(`/extractions/${runId}`));
        } catch {
          // The card keeps what it showed; the refusal is still beside it.
        }
        return;
      }
      setError(e instanceof ApiError ? e.message : fallback);
    },
    [runId, reloadRequests],
  );

  /** Authorise one proposal into its record; on success reload the run so the card shows it. */
  const authorise = useCallback(
    async (item: Item, body: Record<string, unknown>) => {
      if (!view) return false;
      setError(null);
      setCardNote(null);
      try {
        const r = await api.post<{ record?: { kind: string }; request?: RequestView; delivered?: boolean; alreadyAuthorised?: AlreadyAuthorised }>(`/extractions/${runId}/items/${item.id}/authorise`, {
          sourceVersionId: view.run.sourceVersionId,
          occurrence: item.quoteMatches > 1 ? pick[item.id] : undefined,
          ...body,
        });
        setView(await api.get<RunView>(`/extractions/${runId}`));
        setAuthorising(null);
        reloadRequests();
        if (r.request) setNotice(`${waitingLine(r.request)}. Another Owner or Sponsor can approve it from this proposal.`);
        else if (r.alreadyAuthorised) {
          // Someone else got there first (H1): say who, and that these choices were not applied. The card links to it.
          const line = alreadyAuthorisedLine(r.alreadyAuthorised, meId);
          setNotice(line);
          setCardNote({ id: item.id, tone: 'warning', text: line });
        } else setNotice(r.delivered === false ? 'Authorised. The invitation email was not sent; send it again from People.' : `Authorised: a ${r.record?.kind ?? 'record'} is now on the Work tab.`);
        return true;
      } catch (e) {
        await refusedAtCard(item.id, e, 'It was not authorised. Try again.');
        return false;
      }
    },
    [view, runId, pick, reloadRequests, meId, refusedAtCard],
  );
  const root = useRef<HTMLDivElement>(null);
  const marks = useRef(new Map<string, HTMLElement>());
  const cards = useRef(new Map<string, HTMLElement>());
  const sourceBox = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api.get<RunView>(`/extractions/${runId}`).then(
      async (v) => {
        setView(v);
        // The page of a Deleted or held source does not answer: the proposals are shown without its text.
        if (v.source.opens === false) return;
        const t = await api.get<{ version: { text: string } }>(`/notes/${v.source.sourceId}/versions/${v.source.versionNo}`);
        setText(t.version.text);
      },
    ).catch((e: Error) => setError(e.message)).finally(() => setTextTried(true));
  }, [runId]);

  const saveMeeting = useCallback(async () => {
    if (!view || meetingInput === null) return;
    setError(null);
    try {
      await api.post(`/notes/${view.source.sourceId}/versions/${view.source.versionNo}/meeting-date`, { meetingDate: meetingInput });
      setView(await api.get<RunView>(`/extractions/${runId}`));
      setMeetingInput(null);
      setNotice('Saved. The due dates were worked out again from this meeting date.');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'The meeting date was not saved. Try again.');
    }
  }, [view, meetingInput, runId]);

  const items = view?.items ?? [];
  // A discussion transcript is shown with hidden and deleted messages masked, so its quote offsets no longer fit the text: no passage is marked there.
  const offsetsFit = canMarkByOffset(view?.source.sourceKind);
  const segments = useMemo(
    () => (text === null ? [] : buildSegments(text, offsetsFit ? items.map((i) => ({ id: i.id, ...markedSpan(i, pick[i.id]) })) : [])),
    [text, items, pick, offsetsFit],
  );
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  // The address is followed once, when the run is there or the address changes; whatever the reader does after that stands.
  const moved = useRef(false);
  const loaded = view !== null;
  const missing = loaded && openingSelection(items.map((i) => i.id), focusId, null).missing;
  useEffect(() => {
    if (!loaded) return;
    moved.current = false;
    setSelected((cur) => openingSelection(items.map((i) => i.id), focusId, cur).selected);
    // Only opening the address moves the reader; later refreshes of the run do not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusId, loaded]);
  /** Brings a proposal's passage into the notes pane without moving the page, which stays at the proposal. */
  const showPassage = useCallback((id: string) => {
    const mark = marks.current.get(id);
    const box = sourceBox.current;
    if (mark && box) box.scrollTop += mark.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientHeight / 2;
  }, []);
  // Focus waits for the text, which changes the cards' heights (and may fail to load).
  const ready = loaded && textTried;
  useEffect(() => {
    if (focusId && ready && !moved.current) showPassage(focusId);
  }, [focusId, ready, showPassage]);
  useFocusItem(focusId, ready, () => mayTakeFocus(document.activeElement, moved.current));

  const select = useCallback((id: string, scrollSource: boolean) => {
    moved.current = true;
    setSelected(id);
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const behavior = reduce ? 'auto' : 'smooth';
    if (scrollSource) marks.current.get(id)?.scrollIntoView({ block: 'center', behavior });
    else cards.current.get(id)?.scrollIntoView({ block: 'nearest', behavior });
  }, []);

  const decide = useCallback(
    async (item: Item, decision: 'approved' | 'rejected', reason?: string) => {
      if (!view || saving.has(item.id)) return;
      setSaving((s) => new Set(s).add(item.id));
      setError(null);
      setCardNote(null);
      try {
        const r = await api.post<{ item: Item }>(`/extractions/${runId}/items/${item.id}/review`, {
          decision,
          sourceVersionId: view.run.sourceVersionId,
          occurrence: decision === 'approved' && item.quoteMatches > 1 ? pick[item.id] : undefined,
          reason: decision === 'rejected' && reason?.trim() ? reason.trim() : undefined,
        });
        setView((v) => (v ? { ...v, items: v.items.map((i) => (i.id === item.id ? r.item : i)) } : v));
        if (decision === 'rejected') {
          setRejecting(null);
          cards.current.get(item.id)?.focus({ preventScroll: true });
        }
      } catch (e) {
        await refusedAtCard(item.id, e, 'The decision was not saved. Try again.');
      } finally {
        setSaving((s) => {
          const next = new Set(s);
          next.delete(item.id);
          return next;
        });
      }
    },
    [view, saving, runId, pick, refusedAtCard],
  );

  const saveEdit = useCallback(async () => {
    if (!view || !editing || saving.has(editing.id)) return;
    const id = editing.id;
    const before = view.items.find((i) => i.id === id);
    setSaving((s) => new Set(s).add(id));
    setError(null);
    setCardNote(null);
    try {
      const r = await api.post<{ item: Item }>(`/extractions/${runId}/items/${id}/edit`, {
        sourceVersionId: view.run.sourceVersionId,
        text: editing.text,
        owner: editing.owner,
        due: editing.due,
        dueEarliest: editing.dueEarliest,
        dueLatest: editing.dueLatest,
        dueEvent: editing.dueEvent,
        ignoreModelEvent: editing.ignoreModelEvent,
        kind: editing.kind,
        reason: editing.reason,
      });
      setView((v) => (v ? { ...v, items: v.items.map((i) => (i.id === id ? r.item : i)) } : v));
      setPick((p) => {
        const { [id]: _gone, ...rest } = p;
        return rest;
      });
      setEditing(null);
      // A waiting authorisation was set aside by the correction.
      reloadRequests();
      setNotice(before && before.reviewStatus !== 'pending' ? 'Saved. The earlier decision was withdrawn, so this proposal needs review again.' : 'Saved.');
    } catch (e) {
      await refusedAtCard(id, e, 'The change was not saved. Try again.');
    } finally {
      setSaving((s) => {
        const next = new Set(s);
        next.delete(id);
        return next;
      });
    }
  }, [view, editing, saving, runId, reloadRequests, refusedAtCard]);

  /** j and k: the card moved to has the focus as well as the selection. */
  const moveTo = useCallback(
    (id: string) => {
      moved.current = true;
      setSelected(id);
      const card = cards.current.get(id);
      card?.focus({ preventScroll: true });
      card?.scrollIntoView({ block: 'nearest', behavior: 'auto' });
      showPassage(id);
    },
    [showPassage],
  );

  /** r and the Reject button: open the reject form for one proposal, with the focus in its Reason box. */
  const openReject = useCallback((id: string) => {
    setAuthorising(null);
    setRejecting((r) => (r?.id === id ? r : { id, reason: '' }));
    reasonBox.current?.focus();
  }, []);
  useEffect(() => {
    if (rejecting) reasonBox.current?.focus();
  }, [rejecting?.id]);
  const closeReject = useCallback((id: string) => {
    setRejecting(null);
    cards.current.get(id)?.focus({ preventScroll: true });
  }, []);

  // j and k move between proposals, a opens Authorise and r opens the reject form for the selected one, which follows the focus.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      // Inside the project shell the Ask panel can sit over the review: its keys, and any outside the review, are not shortcuts.
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (!reviewOwnsKey(e.target as HTMLElement | null, root.current, document.body, document.querySelector('.ask-panel') !== null)) return;
      const focused = [...cards.current].find(([, card]) => card.contains(e.target as Node))?.[0] ?? null;
      if (e.key === 'j' || e.key === 'k') {
        const to = stepCard(e.key, items.map((i) => i.id), focused, selected);
        if (to) moveTo(to);
        return;
      }
      const id = cardForKey(focused, selected);
      const current = id ? byId.get(id) : undefined;
      if (!current || !view) return;
      const its = { hasRecord: current.record !== null && current.record !== undefined, waiting: pendingAuthorisation(requests, current.id) !== undefined, saving: saving.has(current.id) };
      if (e.key === 'a' && mayAct({ ...its, allowed: view.permissions.approve, ready: canApprove(current, pick) })) { setRejecting(null); setAuthorising(current.id); }
      else if (e.key === 'r' && mayAct({ ...its, allowed: view.permissions.reject, ready: current.reviewStatus !== 'rejected' })) openReject(current.id);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [items, byId, selected, moveTo, openReject, pick, view, requests, saving]);

  if (error && !view) return <Notice tone="error">{error}</Notice>;
  if (!view) return <p className="loading">Loading</p>;

  const counts = { pending: 0, approved: 0, rejected: 0 };
  for (const i of items) counts[i.reviewStatus]++;
  const status = (id: string) => byId.get(id)?.reviewStatus ?? 'pending';

  return (
    <div className={`review${sourceFor ? ' showing-source' : ''}`} ref={root}>
      <p>
        {view.source.opens === false
          ? <a href={`#/projects/${view.projectId}/proposals`}>Back to Proposals</a>
          : <a href={`#/notes/${view.source.sourceId}/v/${view.source.versionNo}`}>Back to {view.source.title}</a>}
      </p>
      <div className="row">
        <h2>Review proposals</h2>
        <p className="tally" aria-live="polite">
          {counts.pending} to review, {counts.approved} approved, {counts.rejected} rejected
        </p>
      </div>
      <p className="meta">
        From {view.source.title}, version {view.source.versionNo}. Approving a proposal confirms the quoted passage in this version says it.{' '}
        {keysHint(view.permissions)}
      </p>
      {view.permissions.note && <Notice tone="warning" live={false}>{view.permissions.note}</Notice>}
      {missing && <Notice tone="warning">That proposal is not in this run.</Notice>}
      {error && <Notice tone="error">{error}</Notice>}
      <StatusRegion>{notice && <Notice tone="success" live={false}>{notice}</Notice>}</StatusRegion>
      {items.length > 0 && (
      <div className={`meeting-date${view.run.meetingDateSource === 'none' ? ' needs-date' : ''}`}>
        {meetingInput !== null || (view.run.meetingDateSource === 'none' && view.permissions.edit) ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void saveMeeting();
            }}
          >
            <DateField
              label={view.run.meetingDateSource === 'none' ? 'The notes do not give a meeting date. Enter it to work out the due dates:' : 'Meeting date:'}
              required
              value={meetingInput ?? ''}
              onChange={(e) => setMeetingInput(e.target.value)}
            />{' '}
            <Button type="submit" disabled={!meetingInput}>Save</Button>
            {view.run.meetingDateSource !== 'none' && (
              <Button type="button" onClick={() => setMeetingInput(null)}>Cancel</Button>
            )}
          </form>
        ) : (
          <p>
            Meeting date: {formatDay(view.run.meetingDate as string)} ({view.run.meetingDateSource === 'reviewer' ? 'you entered it' : 'from the notes'}){' '}
            {view.permissions.edit && (
              <Button type="button" variant="quiet" size="small" onClick={() => setMeetingInput(view.run.meetingDate ?? '')}>Change</Button>
            )}
          </p>
        )}
      </div>
      )}
      {items.length === 0 && <Empty>The model found nothing to propose in this version.</Empty>}

      <div className="split review-split">
        <section aria-label="Proposals" className="proposals">
          {items.map((item, n) => (
            <article
              key={item.id}
              id={`item-${item.id}`}
              tabIndex={-1}
              onFocus={() => {
                // Whatever brings focus into a card (a click, Tab, a form opening) selects it, so a key never acts on another one.
                moved.current = true;
                setSelected(item.id);
              }}
              ref={(el) => void (el ? cards.current.set(item.id, el) : cards.current.delete(item.id))}
              className={`proposal ai-proposed kind-${item.kind} status-${item.reviewStatus}${item.id === selected ? ' is-selected' : ''}`}
              aria-current={item.id === selected ? 'true' : undefined}
            >
              <p className="proposal-head">
                <span className="ai-label">AI proposed</span>
                {(item.corrections?.length ?? 0) > 0 && (
                  <span className="changed-label">
                    <span aria-hidden="true">✎ </span>Changed by a person
                  </span>
                )}
                <span className="meta proposal-place">{n + 1} of {items.length}</span>
              </p>
              <button className="proposal-main" onClick={() => select(item.id, true)}>
                <span className="kind">{kindWord(item.kind)}</span>
                <span className="proposal-text">{item.text}</span>
                {item.owner && <span className="meta">Owner: {item.owner}</span>}
              </button>
              <Button
                type="button"
                variant="quiet" size="small" className="narrow-only"
                onClick={() => {
                  setSelected(item.id);
                  setSourceFor(item.id);
                  requestAnimationFrame(() => {
                    const mark = marks.current.get(item.id);
                    sourceBox.current?.focus({ preventScroll: true });
                    (mark ?? sourceBox.current)?.scrollIntoView({ block: 'center', behavior: 'auto' });
                  });
                }}
              >
                Show in the notes<span className="visually-hidden">: proposal {n + 1} of {items.length}</span>
              </Button>
              <QuarantineNote text={item.quarantineLabel} />
              {(() => {
                const line = dueLine(item, view.run);
                return line && (line.tone === 'warn'
                  ? <p id={`due-${item.id}`} role="note" className="due-line"><StatusLabel meaning="attention" word={line.text} /></p>
                  : <p id={`due-${item.id}`} role="note" className="meta due-line">{line.text}</p>);
              })()}
              {view.permissions.edit && !item.record && blocksApproval(item) && editing?.id !== item.id && (
                <Button
                  type="button"
                  variant="quiet" size="small"
                  onClick={() => {
                    setNotice(null);
                    setEditing({ id: item.id, ...editFormFrom(item), focusDue: true, kind: item.kind, reason: '' });
                  }}
                >
                  Add a date
                </Button>
              )}
              {/* A question's model-given answers are kept, but shown only while the proposal is a question (spec §9). */}
              {item.kind === 'question' && item.alternatives.length > 0 && (
                <div className="alternatives">
                  <span className="meta">Possible answers:</span>
                  <ul>
                    {item.alternatives.map((a) => (
                      <li key={a}>{a}</li>
                    ))}
                  </ul>
                </div>
              )}
              {(item.corrections?.length ?? 0) > 0 && item.original && (
                <div className="change-history">
                  <h3>Change history</h3>
                  <ol>
                    {(item.corrections ?? []).map((c, k) => (
                      <li key={`${c.at}-${k}`}>
                        {correctionLine(c)}
                        {c.reason && <span className="meta correction-reason">Reason: {c.reason}</span>}
                      </li>
                    ))}
                    <li>{originalLine(item.original, view.run.finishedAt ?? view.run.createdAt)}</li>
                  </ol>
                </div>
              )}
              {editing?.id === item.id ? (
                <form
                  className="edit-form correction-panel"
                  aria-label={`Correct proposal ${n + 1} of ${items.length}`}
                  onSubmit={(e) => {
                    e.preventDefault();
                    void saveEdit();
                  }}
                >
                  <label>
                    Type
                    <select value={editing.kind} onChange={(e) => setEditing({ ...editing, kind: e.target.value as Kind })}>
                      {KINDS.map((k) => (
                        <option key={k} value={k}>{kindWord(k)}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Wording
                    <textarea required rows={3} maxLength={2000} value={editing.text} onChange={(e) => setEditing({ ...editing, text: e.target.value })} />
                  </label>
                  <label>
                    Owner
                    <input maxLength={200} value={editing.owner} onChange={(e) => setEditing({ ...editing, owner: e.target.value })} />
                  </label>
                  <label>
                    Due, as worded
                    <input maxLength={200} value={editing.due} onChange={(e) => setEditing({ ...editing, due: e.target.value })} />
                  </label>
                  <fieldset className="due-dates">
                    <legend>Due dates (a range is fine; the latest day is the deadline)</legend>
                    <DateField
                      label="Earliest date"
                      autoFocus={editing.focusDue}
                      value={editing.dueEarliest}
                      onChange={(e) => setEditing({ ...editing, dueEarliest: e.target.value, dueEvent: '' })}
                    />
                    <DateField label="Latest date (leave blank for one day)" value={editing.dueLatest} onChange={(e) => setEditing({ ...editing, dueLatest: e.target.value, dueEvent: '' })} />
                    <label>
                      Or waits on an event
                      <input
                        maxLength={200}
                        value={editing.dueEvent}
                        onChange={(e) => setEditing({ ...editing, dueEvent: e.target.value, dueEarliest: '', dueLatest: '' })}
                      />
                    </label>
                    {item.dueEvent && (
                      <label className="check">
                        <input
                          type="checkbox"
                          checked={editing.ignoreModelEvent}
                          onChange={(e) => setEditing({ ...editing, ignoreModelEvent: e.target.checked })}
                        />{' '}
                        The event the AI named (“{item.dueEvent}”) does not apply
                      </label>
                    )}
                  </fieldset>
                  <label>
                    {needsReason(item.kind, editing.kind) ? 'Reason (needed because the type changes)' : 'Reason (optional)'}
                    <textarea
                      rows={2}
                      maxLength={500}
                      required={needsReason(item.kind, editing.kind)}
                      value={editing.reason}
                      onChange={(e) => setEditing({ ...editing, reason: e.target.value })}
                    />
                  </label>
                  {(() => {
                    const warning = setAsideWarning(item.reviewStatus, pendingAuthorisation(requests, item.id)?.approvals.length ?? 0);
                    return warning ? (
                      <>
                        <Notice tone="warning" live={false}>{warning}</Notice>
                        <p className="meta">The quoted passage does not change, and the AI's original is kept.</p>
                      </>
                    ) : (
                      <p className="meta">Saving sends this proposal back to review. The quoted passage does not change, and the AI's original is kept.</p>
                    );
                  })()}
                  <div className="decision">
                    <Button
                      type="submit"
                      variant="main"
                      disabled={saving.has(item.id) || editing.text.trim() === '' || (needsReason(item.kind, editing.kind) && editing.reason.trim() === '')}
                    >
                      Save
                    </Button>
                    <Button type="button" onClick={() => setEditing(null)}>Cancel</Button>
                  </div>
                </form>
              ) : view.permissions.edit && !item.record && (
                // An authorised proposal is a record now: it is changed from the Work tab, not corrected here.
                <Button
                  type="button"
                  variant="quiet" size="small"
                  onClick={() => {
                    setNotice(null);
                    setEditing({ id: item.id, ...editFormFrom(item), focusDue: false, kind: item.kind, reason: '' });
                  }}
                >
                  Correct…<span className="visually-hidden"> proposal {n + 1} of {items.length}</span>
                </Button>
              )}
              {(() => {
                const ev = evidenceView({ quote: item.quote, quoteMasked: item.quoteMasked, sourceFlag: item.sourceFlag, discussionEvidence: item.discussionEvidence }, view.source.opens === false ? undefined : view.projectId);
                const place = placeLink(view.projectId, view.source, item, pick[item.id]);
                return (
                  ev.kind === 'quote' && (
                    <>
                      <blockquote>{ev.quote}</blockquote>
                      {ev.flag && <Notice tone="warning" live={false}>{ev.flag}</Notice>}
                      {item.quoteChanged && <Notice tone="warning" live={false}>{item.quoteChanged}</Notice>}
                      {ev.from && <p className="meta">{ev.href ? <a href={ev.href}>{ev.from}</a> : ev.from}</p>}
                      {!ev.from && place && (
                        <p className="meta">
                          <a href={place.href}>
                            {place.exact ? 'Open this passage in its source' : 'Open the source'}
                            <span className="visually-hidden">: proposal {n + 1} of {items.length}</span>
                          </a>
                        </p>
                      )}
                    </>
                  )
                );
              })()}
              <ReportSecret projectId={view.projectId} kind="proposal" id={item.id} label="this proposal" />
              {item.quoteMatches === 0 && (
                <Notice tone="warning" live={false}>This quote is not in the notes. The model may have made it up, so it cannot be approved.</Notice>
              )}
              {item.quoteMatches > 1 && text !== null && (
                <fieldset className={`chooser${(item.chosenOccurrence ?? pick[item.id]) === undefined ? ' needs-choice' : ''}`}>
                  <legend>
                    The quote appears {plural(item.quoteMatches, 'time')} in the notes. Choose the passage meant.
                  </legend>
                  {(item.occurrences ?? []).map((o, n) => {
                    const ctx = offsetsFit ? contextAround(text, o.start, o.end) : { before: '', match: '', after: '' };
                    const checked = (item.chosenOccurrence ?? pick[item.id]) === n;
                    return (
                      <label key={n} className="occurrence">
                        <input
                          type="radio"
                          name={`place-${item.id}`}
                          checked={checked}
                          onChange={() => {
                            setPick((p) => ({ ...p, [item.id]: n }));
                            setSelected(item.id);
                            requestAnimationFrame(() => marks.current.get(item.id)?.scrollIntoView({ block: 'center', behavior: 'auto' }));
                          }}
                        />
                        <span>
                          <span className="meta">Place {n + 1}: </span>
                          {offsetsFit ? (
                            <>
                              {ctx.before}
                              <strong>{ctx.match}</strong>
                              {ctx.after}
                            </>
                          ) : (
                            occurrenceChoiceText(o.label)
                          )}
                        </span>
                      </label>
                    );
                  })}
                  {item.occurrences && item.quoteMatches > item.occurrences.length && (
                    <span className="meta">Only the first {item.occurrences.length} places are listed.</span>
                  )}
                </fieldset>
              )}
              <div className="decision">
                {item.record ? (
                  item.recordOpens ? (
                    <>
                    <StatusLabel meaning="ok" word={STATUS_LABEL.approved} />{' '}
                    <a href={recordHref(view.projectId, item.record)}>
                      Authorised: open the {item.record.kind}<span className="visually-hidden"> from proposal {n + 1} of {items.length}</span>
                    </a>
                    </>
                  ) : (
                    <>
                    <StatusLabel meaning="ok" word={STATUS_LABEL.approved} />{' '}
                    <a href={`#/projects/${view.projectId}/work`}>
                      Authorised: see the Work tab
                    </a>
                    </>
                  )
                ) : item.approvedWithoutRecord ? (
                  <StatusLabel meaning="ok" word="Approved before records existed" />
                ) : (
                  <StatusLabel meaning={REVIEW_MEANING[item.reviewStatus]} word={STATUS_LABEL[item.reviewStatus]} />
                )}
                {item.reviewStatus === 'rejected' && item.rejectReason && <span className="meta reject-reason">Rejected: {item.rejectReason}</span>}
                <FeedbackButton projectId={view.projectId} targetKind="proposal" targetId={item.id} label="Flag this proposal" />
                {view.permissions.approve && !item.record && !pendingAuthorisation(requests, item.id) && (
                <Button
                  variant="main"
                  disabled={saving.has(item.id) || !canApprove(item, pick)}
                  title={blocksApproval(item) ? 'Add a due date, a date range or the event it waits on first' : undefined}
                  aria-describedby={blocksApproval(item) ? `due-${item.id}` : undefined}
                  aria-expanded={authorising === item.id}
                  onClick={() => { setRejecting(null); setAuthorising(authorising === item.id ? null : item.id); }}
                >
                  Authorise
                </Button>
                )}
                {view.permissions.reject && !item.record && !pendingAuthorisation(requests, item.id) && (
                <Button disabled={saving.has(item.id) || item.reviewStatus === 'rejected'} aria-expanded={rejecting?.id === item.id} onClick={() => (rejecting?.id === item.id ? closeReject(item.id) : openReject(item.id))}>
                  Reject
                </Button>
                )}
              </div>
              {cardNote?.id === item.id && <Notice tone={cardNote.tone} role="alert">{cardNote.text}</Notice>}
              {!item.record && pendingAuthorisation(requests, item.id) && (
                <ChangeRequestPanel
                  request={pendingAuthorisation(requests, item.id) as RequestView}
                  onChanged={(m) => {
                    setNotice(m);
                    reloadRequests();
                    api.get<RunView>(`/extractions/${runId}`).then(setView, () => undefined);
                  }}
                />
              )}
              {rejecting?.id === item.id && !item.record && !pendingAuthorisation(requests, item.id) && (
                <form
                  aria-label="Reject this proposal"
                  className="reject-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void decide(item, 'rejected', rejecting.reason);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.stopPropagation();
                      closeReject(item.id);
                    }
                  }}
                >
                  <label>
                    Reason (optional)
                    <textarea
                      ref={reasonBox}
                      rows={2}
                      maxLength={500}
                      value={rejecting.reason}
                      onChange={(e) => setRejecting({ id: item.id, reason: e.target.value })}
                    />
                  </label>
                  <div className="row">
                    <Button type="submit" disabled={saving.has(item.id)}>Reject</Button>
                    <Button type="button" onClick={() => closeReject(item.id)}>Cancel</Button>
                  </div>
                </form>
              )}
              {authorising === item.id && !pendingAuthorisation(requests, item.id) && (
                <ProjectCalendarProvider projectId={view.projectId}>
                <AuthoriseForm
                  kind={item.kind}
                  text={item.text}
                  owner={item.owner}
                  due={item.dueReading}
                  people={people}
                  meId={meId}
                  projectId={view.projectId}
                  hoursPerDay={hoursPerDay}
                  onSubmit={(body) => authorise(item, body)}
                  onCancel={() => setAuthorising(null)}
                />
                </ProjectCalendarProvider>
              )}
            </article>
          ))}
        </section>

        <section aria-label="Source text" className="source-pane">
          <div className="source" tabIndex={0} ref={sourceBox}>
            {segments.map((s) =>
              s.ids.length === 0 ? (
                <span key={s.start}>{s.text}</span>
              ) : (
                <mark
                  key={s.start}
                  ref={(el) => {
                    for (const id of s.ids) {
                      if (!el) marks.current.delete(id);
                      else if (!marks.current.has(id)) marks.current.set(id, el);
                    }
                  }}
                  className={`passage passage-${status(s.ids.includes(selected ?? '') ? (selected as string) : s.ids[0])}${s.ids.includes(selected ?? '') ? ' is-selected' : ''}`}
                  onClick={() => select(s.ids.includes(selected ?? '') ? (selected as string) : s.ids[0], false)}
                >
                  {s.text}
                </mark>
              ),
            )}
          </div>
          {sourceFor && (
            <p className="narrow-only source-return">
              <Button
                type="button"
                variant="quiet" size="small"
                onClick={() => {
                  const id = sourceFor;
                  setSourceFor(null);
                  requestAnimationFrame(() => {
                    const card = cards.current.get(id);
                    card?.scrollIntoView({ block: 'nearest', behavior: 'auto' });
                    card?.querySelector<HTMLElement>('.proposal-main')?.focus();
                  });
                }}
              >
                Back to proposal {items.findIndex((i) => i.id === sourceFor) + 1} of {items.length}
              </Button>
            </p>
          )}
        </section>
      </div>
    </div>
  );
}

function canApprove(item: Item, pick: Record<string, number>): boolean {
  if (blocksApproval(item)) return false;
  return item.quoteMatches === 1 || (item.quoteMatches > 1 && pick[item.id] !== undefined);
}

/** Approved already, and nothing new has been chosen: pressing Approve again would change nothing. */
function isCurrentApproval(item: Item, pick: Record<string, number>): boolean {
  return item.reviewStatus === 'approved' && (item.quoteMatches <= 1 || pick[item.id] === undefined || pick[item.id] === item.chosenOccurrence);
}
