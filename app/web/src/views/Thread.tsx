import { type FormEvent, useEffect, useReducer, useRef, useState } from 'react';
import { ApiError, api, type ChildMemberParent, type Project, type ProjectSummary } from '../api.ts';
import {
  accessChangedLabel,
  audienceTag,
  editMessage,
  getThread,
  initialThread,
  isAccessLost,
  isAnnouncements,
  type MessageActionName,
  formatMeetingDate,
  messageActions,
  messageLines,
  type MessageVersion,
  messageVersions,
  type MessageView,
  moderate,
  type AnalysisView,
  type ModerationAction,
  NOT_AVAILABLE,
  pollDelay,
  postMessage,
  restrictedLabel,
  threadReducer,
  type ThreadView,
} from '../discussion.ts';
import { mayDraftSummary, mergeTimeline } from '../assist.ts';
import { formatWhen } from '../format.ts';
import { deletedLabel } from '../history.ts';
import { ThreadAnswerItem } from './AiAnswer.tsx';
import { ReportSecret } from './ReportSecret.tsx';
import { AnalysisStatus, readAnalysis } from './AnalysisStatus.tsx';
import { MeetingControls } from './Meeting.tsx';
import { MinutesPanel, useMinutes } from './MinutesPanel.tsx';
import { SummaryRequest } from './SummaryView.tsx';
import { useFocusItem } from './useFocusItem.ts';
import { PageHeader } from '../ui/PageHeader.tsx';
import { personLabel } from '../person.ts';
import { PersonName } from '../ui/PersonName.tsx';
import { MentionBox, MessageText } from './MentionBox.tsx';
import { Box } from '../ui/Box.tsx';
import { Button } from '../ui/Button.tsx';
import { Empty } from '../ui/Empty.tsx';
import { Notice } from '../ui/Notice.tsx';
import { StatusLabel } from '../ui/StatusLabel.tsx';

/** The crumbs above a thread or meeting: Projects, the project, its Discussion tab (a parent's Announcements). */
const threadCrumbs = (projectId: string, projectName: string | undefined, announcements = false) => [
  { text: 'Projects', href: '#/projects' },
  { text: projectName ?? 'Project', href: `#/projects/${projectId}${announcements ? '/announcements' : ''}` },
  announcements ? { text: 'Announcements', href: `#/projects/${projectId}/announcements` } : { text: 'Discussion', href: `#/projects/${projectId}/discussion` },
];

/** The announcements space's audience, in words: who reads the leadership's posts, and who reads a reply (D144, spec §10). */
const ANNOUNCEMENTS_LINE =
  "Announcements: the parent project's leadership and the people of every open sub-project read the leadership's posts. A reply is read only by the leadership and the people of the replier's own sub-project.";

/** The open sub-projects of this parent the person works in, for choosing which one a reply is for. */
function useMySubProjects(parentId: string, enabled: boolean): Array<{ id: string; name: string }> {
  const [subs, setSubs] = useState<Array<{ id: string; name: string }>>([]);
  useEffect(() => {
    if (!enabled) return setSubs([]);
    let stale = false;
    api.get<{ projects: ProjectSummary[] }>('/projects').then(
      (r) => {
        if (stale) return;
        setSubs(
          r.projects
            .filter((p) => p.parent?.id === parentId && ['draft', 'planned', 'active'].includes(p.status) && p.myRoles.length > 0 && !p.archived)
            .map((p) => ({ id: p.id, name: p.name }))
            .sort((a, b) => a.name.localeCompare(b.name)),
        );
      },
      () => !stale && setSubs([]),
    );
    return () => {
      stale = true;
    };
  }, [parentId, enabled]);
  return subs;
}

const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Try again.');

/** One discussion thread or meeting: the messages, the composer and the analysis status. */
export function Thread({ projectId, threadId, meId, messageNo, answerId = null }: { projectId: string; threadId: string; meId: string; messageNo: number | null; answerId?: string | null }) {
  // The thread, its analysis status box and the project (the person's roles decide some lines above the Post button) are
  // read together and drawn at once: content arriving later above the composer moved the Post button under a press.
  const [first, setFirst] = useState<{ thread: ThreadView; analysis: AnalysisView; project: Project | ChildMemberParent | null } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const project = api.get<{ project: Project | ChildMemberParent }>(`/projects/${projectId}`).then(
      (r) => r.project,
      () => null,
    );
    Promise.all([getThread(threadId), readAnalysis(threadId, projectId), project]).then(
      ([thread, analysis, p]) => setFirst({ thread, analysis, project: p }),
      (e) => setError(e instanceof ApiError && e.status === 404 ? NOT_AVAILABLE : errText(e)),
    );
  }, [threadId, projectId]);

  if (!first) {
    return (
      <main className="page narrow">
        {error ? <Notice tone="error">{error}</Notice> : <p className="loading">Loading</p>}
        <a href={`#/projects/${projectId}/discussion`}>Back to Discussion</a>
      </main>
    );
  }
  return <ThreadBody key={threadId} first={first.thread} analysis={first.analysis} projectId={projectId} meId={meId} messageNo={messageNo} answerId={answerId} project={first.project} />;
}

function ThreadBody({ first, analysis, projectId, meId, messageNo, answerId, project }: { first: ThreadView; analysis: AnalysisView; projectId: string; meId: string; messageNo: number | null; answerId: string | null; project: Project | ChildMemberParent | null }) {
  // Someone who reaches a parent only through a sub-project reads its name and state, never its people.
  const full = project && 'myRoles' in project ? project : null;
  const roles: string[] = full?.myRoles ?? [];
  const memberships = full?.memberships ?? [];
  const canRestore = roles.some((r) => r === 'pm' || r === 'deputy_pm');
  const open = project ? ['draft', 'planned', 'active'].includes(project.status) : false;
  const [s, dispatch] = useReducer(threadReducer, undefined, () => initialThread(first, meId));
  const [tick, setTick] = useState(0);
  const [pollError, setPollError] = useState<string | null>(null);
  // Set when a poll finds the thread is no longer readable: the content is dropped and polling stops.
  const [gone, setGone] = useState(false);
  const [postError, setPostError] = useState<string | null>(null);
  const [posting, setPosting] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const composer = useRef<HTMLTextAreaElement>(null);
  const t = s.thread;
  const announcements = isAnnouncements(t.audience);
  // In a parent's announcements space a reply is for one sub-project: someone in several says which.
  const mySubs = useMySubProjects(projectId, announcements && roles.length === 0);
  const [replyFor, setReplyFor] = useState('');

  // Poll: every 5 seconds while the tab is visible, every 30 seconds otherwise; coming back to the tab polls at once.
  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    // One chain only: a request in flight re-arms the timer when it completes, so coming back to the tab cannot start a second chain.
    let inFlight = false;
    const schedule = () => {
      timer = window.setTimeout(run, pollDelay(!document.hidden));
    };
    const run = () => {
      window.clearTimeout(timer);
      if (inFlight) return;
      inFlight = true;
      getThread(t.id).then(
        (fresh) => {
          inFlight = false;
          if (stopped) return;
          dispatch({ type: 'polled', thread: fresh });
          setTick((n) => n + 1);
          setPollError(null);
          schedule();
        },
        (e) => {
          inFlight = false;
          if (stopped) return;
          if (isAccessLost(e)) {
            // Access was lost or the audience narrowed: show nothing of the thread and stop asking.
            stopped = true;
            setGone(true);
            return;
          }
          setPollError(errText(e));
          schedule();
        },
      );
    };
    const onVisible = () => {
      if (!document.hidden) run();
    };
    schedule();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [t.id]);

  // A link from search (`?m=<no>`) scrolls to the message and focuses it.
  useFocusItem(messageNo === null ? undefined : String(messageNo), true);
  // A link from the review list (`?answer=<id>`) scrolls to the shared answer and focuses it, once it is in the thread.
  const answerThere = answerId !== null && (t.aiAnswers ?? []).some((a) => a.id === answerId);
  useEffect(() => {
    if (!answerId || !answerThere) return;
    const el = document.getElementById(`answer-${answerId}`);
    if (!el) return;
    el.scrollIntoView({ block: 'center' });
    el.focus({ preventScroll: true });
    el.classList.add('found');
    const timer = window.setTimeout(() => el.classList.remove('found'), 3000);
    return () => {
      window.clearTimeout(timer);
      el.classList.remove('found');
    };
  }, [answerId, answerThere]);

  async function post(e: FormEvent) {
    e.preventDefault();
    setPosting(true);
    setPostError(null);
    try {
      const sent = s.draft;
      const message = await postMessage(t.id, sent, s.replyToId ?? undefined, mySubs.length > 1 && replyFor ? replyFor : undefined);
      // Only the words that were sent leave the box: anything typed while it was posting stays.
      dispatch({ type: 'posted', message, sent });
      composer.current?.focus();
    } catch (err) {
      // The text stays in the box, so nothing is lost when the post is refused.
      setPostError(errText(err));
    } finally {
      setPosting(false);
    }
  }

  const replyTarget = s.replyToId ? t.messages.find((m) => m.id === s.replyToId) : undefined;
  const toggle = (id: string) => setSelected((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  const visibleIds = new Set(t.messages.filter((m) => m.state === 'visible').map((m) => m.id));
  const chosen = selected.filter((id) => visibleIds.has(id));
  const audienceLine = announcements
    ? ANNOUNCEMENTS_LINE
    : t.audience.mode === 'project'
      ? audienceTag('project')
      : `${audienceTag('restricted')}: ${t.audience.namedUsers.map(personLabel).join(', ') || 'no one named'}, plus the Project Manager, Deputies, Owner and Sponsors`;
  const meeting = t.kind === 'meeting';
  const { minutes, reload } = useMinutes(t.id, meeting && !gone, tick);
  const changed = accessChangedLabel(t.audience.changedAt);
  const restricted = restrictedLabel(t.audience.mode);

  if (gone) {
    return (
      <main className="page narrow">
        <Notice tone="error">{NOT_AVAILABLE}</Notice>
        <a href={`#/projects/${projectId}/${announcements ? 'announcements' : 'discussion'}`}>{announcements ? 'Back to Announcements' : 'Back to Discussion'}</a>
      </main>
    );
  }

  const reloadThread = () =>
    getThread(t.id).then(
      (fresh) => dispatch({ type: 'polled', thread: fresh }),
      () => undefined,
    );

  return (
    <main className={meeting ? 'page thread' : 'page narrow thread'}>
      <PageHeader crumbs={threadCrumbs(projectId, project?.name, announcements)} title={t.title} />
      <p className="meta thread-facts">
        {meeting ? 'Meeting' : announcements ? 'Announcement' : 'Discussion'}
        {t.meetingDate ? ` · ${formatMeetingDate(t.meetingDate)}` : ''}
        {t.state === 'ended' ? ' · Ended' : ''}
        {' · '}
        {audienceLine}
        {restricted && <>{' '}<StatusLabel meaning="review" word={restricted} /></>}
        {changed && <span className="tag">{changed}</span>}
      </p>
      <p className="meta kind-key">
        How to tell them apart: a message from a person has a solid outline and their name; an AI answer has a dashed outline and the ✦ AI answer label{meeting ? '; draft minutes have a thicker dashed outline and a ▤ draft label' : ''}.
      </p>
      {meeting && (
        <MeetingControls
          thread={t}
          memberships={memberships}
          canEnd={!!minutes?.canEdit}
          canChangeAudience={open && roles.some((r) => r === 'pm' || r === 'owner' || r === 'sponsor')}
          onThread={(fresh) => dispatch({ type: 'polled', thread: fresh })}
          onAudienceChanged={() => void reloadThread()}
        />
      )}
      {meeting && t.audience.mode === 'restricted' && mayDraftSummary(roles, open) && <SummaryRequest target={{ kind: 'thread', id: t.id }} memberships={memberships} />}
      {t.state === 'ended' && <p className="meta">This meeting has ended, so no more messages can be posted.</p>}
      {!t.canPost && t.state !== 'ended' && <p className="meta">You can read this thread but not write in it.</p>}
      {pollError && <Notice tone="warning">Could not refresh just now: {pollError}. Trying again.</Notice>}
      <div className="visually-hidden" role="status" aria-live="polite" aria-atomic="true">{s.announce}</div>

      <AnalysisStatus threadId={t.id} projectId={projectId} first={analysis} refresh={tick} canRequest={t.kind === 'discussion' && t.canPost} selected={chosen} onRequested={() => undefined} />

      <div className={meeting ? 'meeting-split' : undefined}>
      <div>
      <section aria-labelledby="messages-heading">
        <h2 id="messages-heading" className="visually-hidden">Messages</h2>
        {t.messages.length === 0 && (t.aiAnswers ?? []).length === 0 && <Empty>No messages yet.</Empty>}
        <ol className="messages">
          {mergeTimeline(t.messages, t.aiAnswers ?? []).map((item) =>
            item.kind === 'answer' ? (
              <ThreadAnswerItem key={`a-${item.answer.id}`} answer={item.answer} projectId={projectId} canModerate={t.canModerate} onChanged={() => void reloadThread()} />
            ) : (
              <MessageItem
                directory={memberships}
                key={item.message.id}
                projectId={projectId}
                threadId={t.id}
                onReported={() => void reloadThread()}
                m={item.message}
                s={s}
                canPost={t.canPost}
                canModerate={t.canModerate}
                canRestore={canRestore}
                meId={meId}
                selectable={t.kind === 'discussion' && t.canPost && item.message.state === 'visible'}
                checked={chosen.includes(item.message.id)}
                onToggle={() => toggle(item.message.id)}
                dispatch={dispatch}
                onReply={() => {
                  dispatch({ type: 'replyTo', id: item.message.id });
                  composer.current?.focus();
                }}
              />
            ),
          )}
        </ol>
      </section>

      {t.canPost && (
        <Box className="composer"><form className="stack" onSubmit={post}>
          {replyTarget && (
            <p className="meta">
              Replying to #{replyTarget.no} by <PersonName person={replyTarget.author} />{' '}
              <Button type="button" variant="quiet" onClick={() => dispatch({ type: 'replyTo', id: null })}>Cancel reply</Button>
            </p>
          )}
          {announcements && mySubs.length > 1 && (
            <label>
              Reply for
              <select value={replyFor} onChange={(e) => setReplyFor(e.target.value)} required={!replyTarget}>
                <option value="">Choose your sub-project</option>
                {mySubs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <span className="hint">Your reply is read by the leadership and the people of that sub-project only. A reply to a reply stays with that reply's sub-project.</span>
            </label>
          )}
          {announcements && mySubs.length <= 1 && roles.length === 0 && (
            <p className="hint">Your reply is read by the leadership and the people of your own sub-project only.</p>
          )}
          <MentionBox
            threadId={t.id}
            label="Write a message"
            value={s.draft}
            onChange={(text) => dispatch({ type: 'draft', text })}
            inputRef={composer}
            directory={memberships}
            replyToId={s.replyToId}
            subProjectId={mySubs.length > 1 && replyFor ? replyFor : null}
            hint="Plain text, up to 10,000 characters. Do not paste passwords or keys."
          />
          {postError && <Notice tone="error">{postError}</Notice>}
          <Button type="submit" variant="main" disabled={posting || s.draft.trim() === ''}>{posting ? 'Posting' : 'Post'}</Button>
        </form></Box>
      )}
      </div>
      {meeting && <MinutesPanel threadId={t.id} projectId={projectId} title={t.title} minutes={minutes} reload={reload} audience={t.audience} memberships={memberships} />}
      </div>
    </main>
  );
}

const ACTION_LABEL: Record<MessageActionName, string> = {
  reply: 'Reply',
  edit: 'Edit',
  hide: 'Hide',
  unhide: 'Unhide',
  delete: 'Delete',
  restore: 'Restore',
};

function MessageItem({
  directory,
  projectId,
  threadId,
  onReported,
  m,
  s,
  canPost,
  canModerate,
  canRestore,
  meId,
  selectable,
  checked,
  onToggle,
  dispatch,
  onReply,
}: {
  projectId: string;
  threadId: string;
  onReported: () => void;
  m: MessageView;
  s: ReturnType<typeof initialThread>;
  canPost: boolean;
  canModerate: boolean;
  canRestore: boolean;
  meId: string;
  selectable: boolean;
  checked: boolean;
  onToggle: () => void;
  dispatch: (a: Parameters<typeof threadReducer>[1]) => void;
  onReply: () => void;
  directory: ReadonlyArray<{ userId: string; email: string }>;
}) {
  const lines = messageLines(m);
  const actions = messageActions(m, { meId, canPost, canModerate, canRestore });
  const [reasonFor, setReasonFor] = useState<ModerationAction | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [versions, setVersions] = useState<MessageVersion[] | null>(null);
  const editing = s.editing?.id === m.id ? s.editing : null;
  const item = useRef<HTMLLIElement>(null);
  // After an edit is saved or a moderation action finishes, the form is gone: focus goes back to the message, not the page top.
  const refocus = () => requestAnimationFrame(() => item.current?.focus());

  async function runModeration(e: FormEvent) {
    e.preventDefault();
    if (!reasonFor) return;
    setBusy(true);
    setError(null);
    try {
      dispatch({ type: 'merged', message: await moderate(m.id, reasonFor, reason) });
      setReasonFor(null);
      setReason('');
      refocus();
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  }

  async function saveEdit(e: FormEvent) {
    e.preventDefault();
    if (!editing) return;
    setBusy(true);
    setError(null);
    try {
      dispatch({ type: 'merged', message: await editMessage(m.id, editing.text, editing.basedOn) });
      dispatch({ type: 'cancelEdit' });
      refocus();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        // Someone else changed it: show their copy and keep this person's text, now based on the newer version.
        const current = (err.data as { current?: MessageView } | undefined)?.current;
        if (current) {
          dispatch({ type: 'merged', message: current });
          dispatch({ type: 'startEdit', id: m.id, text: editing.text, basedOn: current.version });
          setError(`${err.message}. The message now reads as shown above; your text is kept. Save again to replace it, or cancel.`);
        } else setError(err.message);
      } else setError(errText(err));
    } finally {
      setBusy(false);
    }
  }

  async function toggleVersions() {
    if (versions) return setVersions(null);
    try {
      setVersions(await messageVersions(m.id));
    } catch (err) {
      setError(errText(err));
    }
  }

  function act(a: MessageActionName) {
    if (a === 'reply') return onReply();
    if (a === 'edit') return dispatch({ type: 'startEdit', id: m.id, text: m.text ?? '', basedOn: m.version });
    setReasonFor(a);
    setReason('');
    setError(null);
  }

  return (
    <li ref={item} id={`item-${m.no}`} tabIndex={-1} className={`message human-message message-${m.state}`}>
      <p className="meta byline">
        {selectable && (
          <label className="check inline-check">
            <input type="checkbox" checked={checked} onChange={onToggle} />
            <span className="visually-hidden">Select message {m.no} for analysis</span>
          </label>
        )}
        {lines.byline}
        {m.subProject && <> {' · '}<span className="tag">For {m.subProject.name}</span></>}
        {lines.edited && (
          <>
            {' · '}
            <Button type="button" variant="quiet" aria-expanded={versions !== null} onClick={toggleVersions}>edited</Button>
          </>
        )}
      </p>
      {lines.replyLine && <p className="reply-quote">{lines.replyLine}</p>}
      {m.deletedBy !== undefined && m.deletedAt !== undefined ? (
        <Notice tone="warning" live={false}>{deletedLabel(m.deletedBy, m.deletedAt, m.deleteReason ?? '')}</Notice>
      ) : (
        lines.notice && <p className="message-note">{lines.notice}</p>
      )}
      {m.quarantineLabel && <Notice tone="warning" live={false}>{m.quarantineLabel}</Notice>}
      {editing ? (
        <form className="stack" onSubmit={saveEdit}>
          <MentionBox
            threadId={threadId}
            label={`Edit message ${m.no}`}
            value={editing.text}
            onChange={(text) => dispatch({ type: 'editText', text })}
            directory={directory}
            replyToId={m.replyTo?.id ?? null}
            autoFocus
          />
          {error && <Notice tone="error">{error}</Notice>}
          <span className="actions">
            <Button type="submit" variant="main" disabled={busy}>Save</Button>
            <Button type="button" onClick={() => { dispatch({ type: 'cancelEdit' }); setError(null); }}>Cancel</Button>
          </span>
        </form>
      ) : (
        lines.text !== null && <p className="message-text"><MessageText text={lines.text} people={m.mentions ?? []} /></p>
      )}
      {versions && (
        <ol className="meta versions-list" aria-label={`Earlier versions of message ${m.no}`}>
          {versions.map((v) => (
            <li key={v.versionNo}>
              Version {v.versionNo}, {formatWhen(v.createdAt)}: <span className="message-text"><MessageText text={v.text} people={m.mentions ?? []} /></span>
            </li>
          ))}
        </ol>
      )}
      {!editing && actions.length > 0 && (
        <div className="actions">
          {actions.map((a) => (
            <Button key={a} type="button" variant={a === 'delete' ? 'danger' : 'quiet'} onClick={() => act(a)} aria-label={`${ACTION_LABEL[a]} message ${m.no}`}>
              {ACTION_LABEL[a]}
            </Button>
          ))}
        </div>
      )}
      {m.state === 'visible' && !editing && <ReportSecret projectId={projectId} kind="message" id={m.id} label={`message ${m.no}`} onReported={onReported} />}
      {reasonFor && (
        <form className="inline-form" onSubmit={runModeration}>
          <label>
            Reason to {reasonFor} message {m.no}
            <input value={reason} onChange={(e) => setReason(e.target.value)} required maxLength={500} autoFocus />
          </label>
          <Button type="submit" variant={reasonFor === 'delete' ? 'danger' : 'main'} disabled={busy || reason.trim() === ''}>{ACTION_LABEL[reasonFor]}</Button>
          <Button type="button" onClick={() => { setReasonFor(null); setError(null); }}>Cancel</Button>
        </form>
      )}
      {!editing && error && <Notice tone="error">{error}</Notice>}
    </li>
  );
}
