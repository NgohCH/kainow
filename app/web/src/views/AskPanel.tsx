import { type FormEvent, type KeyboardEvent, useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../api.ts';
import {
  ANSWER_LABEL,
  ANSWER_POLL_MS,
  type AnswerView,
  askQuestion,
  isActive,
  listQuestions,
  mergeViews,
  MAX_QUESTION,
  questionCounter,
  questionProblem,
  reanswerQuestion,
  REANSWER_LABEL,
  shareQuestion,
  shareRefusal,
  statusText,
} from '../assist.ts';
import { type DiscussionItem, listDiscussion, threadPath } from '../discussion.ts';
import { formatWhen } from '../format.ts';
import { AnswerBody } from './AiAnswer.tsx';
import { AiSettingsLink } from './AiLink.tsx';
import { QuarantineNote, ReportSecret } from './ReportSecret.tsx';
import { FeedbackButton } from './Feedback.tsx';
import { SharingNotice } from '../ui/SharingNotice.tsx';
import { PersonName } from '../ui/PersonName.tsx';
import { Button } from '../ui/Button.tsx';
import { Empty } from '../ui/Empty.tsx';
import { Notice } from '../ui/Notice.tsx';

const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Try again.');

/** A question typed and not yet sent, per project, kept while the panel is closed (in memory only, never stored). */
const unsent = new Map<string, string>();

/** The Ask panel: a side panel on wide screens and a full page on narrow ones (see .ask-panel in styles.css). */
export function AskPanel({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const [items, setItems] = useState<AnswerView[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [text, setTextState] = useState(() => unsent.get(projectId) ?? '');
  const setText = useCallback(
    (t: string) => {
      setTextState(t);
      if (t) unsent.set(projectId, t);
      else unsent.delete(projectId);
    },
    [projectId],
  );
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [announce, setAnnounce] = useState('');
  const [tick, setTick] = useState(0);
  const aside = useRef<HTMLElement>(null);
  // Clear then set, so the same words said twice are read twice.
  const say = useCallback((msg: string) => {
    setAnnounce('');
    requestAnimationFrame(() => setAnnounce(msg));
  }, []);
  const [threads, setThreads] = useState<DiscussionItem[]>([]);
  const heading = useRef<HTMLHeadingElement>(null);
  const seen = useRef(new Map<string, AnswerView['status']>());

  const load = useCallback(async () => {
    try {
      const fresh = await listQuestions(projectId);
      for (const a of fresh) {
        const before = seen.current.get(a.id);
        if (before && (before === 'queued' || before === 'running') && !isActive(a)) {
          say(a.status === 'answered' || a.status === 'not_found' ? 'An AI answer is ready' : 'An AI question could not be answered');
        }
        seen.current.set(a.id, a.status);
      }
      setItems((cur) => mergeViews(cur, fresh));
      setError(null);
    } catch (e) {
      setError(errText(e));
    } finally {
      setLoaded(true);
    }
  }, [projectId, say]);

  useEffect(() => {
    void load();
    listDiscussion(projectId).then((all) => setThreads(all.filter((i) => (i.kind === 'discussion' || i.kind === 'meeting') && i.state !== 'ended')), () => undefined);
    heading.current?.focus();
  }, [load, projectId]);

  // Poll every 3 seconds while anything is queued or running; the next poll is armed whether this one worked or failed.
  const active = items.some(isActive);
  useEffect(() => {
    if (!active) return;
    let stopped = false;
    const timer = window.setTimeout(() => {
      void load().finally(() => {
        if (!stopped) setTick((n) => n + 1);
      });
    }, ANSWER_POLL_MS);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [active, tick, load]);

  // Escape closes the panel only when pressed inside it (not elsewhere on the project page); an unsent question is kept.
  const onPanelKey = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    if ((e.target as Element | null)?.closest?.('dialog, [role="dialog"], select')) return;
    onClose();
  };

  // On a narrow screen the panel is a full page: everything outside it (page, header, navigation, skip links) is inert
  // so Tab cannot reach it. Siblings are inerted at every level from the panel up to the body, including ones added later.
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 719px)');
    const marked = new Set<HTMLElement>();
    const release = () => {
      for (const el of marked) el.inert = false;
      marked.clear();
    };
    const apply = () => {
      release();
      if (!mq.matches) return;
      for (let node: HTMLElement | null = aside.current; node && node !== document.body; node = node.parentElement) {
        for (const sib of node.parentElement?.children ?? []) {
          if (sib !== node && sib instanceof HTMLElement && !sib.inert) {
            sib.inert = true;
            marked.add(sib);
          }
        }
      }
    };
    apply();
    mq.addEventListener('change', apply);
    // A sibling added while the panel is open (a notice, a toast) is made inert too; our own changes do not loop.
    const watcher = new MutationObserver(() => {
      if (mq.matches) apply();
    });
    watcher.observe(document.body, { childList: true, subtree: true });
    return () => {
      watcher.disconnect();
      mq.removeEventListener('change', apply);
      release();
    };
  }, []);

  async function send(e: FormEvent) {
    e.preventDefault();
    const p = questionProblem(text);
    setProblem(p);
    if (p) return;
    setSending(true);
    setError(null);
    try {
      const a = await askQuestion(projectId, text.trim());
      seen.current.set(a.id, a.status);
      setItems((cur) => [a, ...cur.filter((x) => x.id !== a.id)]);
      setText('');
      say('Question sent');
    } catch (err) {
      // The text stays in the box so nothing is lost.
      setError(errText(err));
    } finally {
      setSending(false);
    }
  }

  const add = (a: AnswerView) => {
    seen.current.set(a.id, a.status);
    setItems((cur) => [a, ...cur.filter((x) => x.id !== a.id)]);
  };
  const replace = (a: AnswerView) => setItems((cur) => cur.map((x) => (x.id === a.id ? a : x)));

  return (
    <aside ref={aside} className="ask-panel" aria-labelledby="ask-heading" onKeyDown={onPanelKey}>
      <div className="row">
        <h2 id="ask-heading" tabIndex={-1} ref={heading}>Ask about this project</h2>
        <Button type="button" onClick={onClose}>Close</Button>
      </div>
      <p className="meta">Answers use only what you can read in this project. Each one is AI output: check the sources.</p>
      <div className="visually-hidden" role="status" aria-live="polite" aria-atomic="true">{announce}</div>
      <form className="stack" onSubmit={send} noValidate>
        <label>
          Your question
          <textarea value={text} onChange={(e) => { setText(e.target.value); setProblem(null); }} rows={3} aria-describedby="ask-count" aria-invalid={problem ? true : undefined} />
        </label>
        <span id="ask-count" className="hint">{questionCounter(text)} (1 to {MAX_QUESTION} characters). Do not paste passwords or keys.</span>
        {problem && <Notice tone="error">{problem}</Notice>}
        {error && <Notice tone="error">{error}</Notice>}
        <Button type="submit" variant="main" disabled={sending}>{sending ? 'Sending' : 'Ask'}</Button>
      </form>
      <h3>Your questions</h3>
      {!loaded && <p className="loading">Loading</p>}
      {loaded && items.length === 0 && <Empty>You have not asked anything here yet.</Empty>}
      <ul className="ask-list">
        {items.map((a) => (
          <AskCard key={a.id} a={a} projectId={projectId} threads={threads} onNew={add} onChanged={replace} onReported={() => void load()} />
        ))}
      </ul>
    </aside>
  );
}

function AskCard({ a, projectId, threads, onNew, onChanged, onReported }: {
  a: AnswerView; projectId: string; threads: DiscussionItem[]; onNew: (a: AnswerView) => void; onChanged: (a: AnswerView) => void; onReported: () => void;
}) {
  const [threadId, setThreadId] = useState('');
  // Once a suspected secret in this answer was reported, its text is no longer shown here (the answer is held).
  const [secretReported, setSecretReported] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<{ message: string; canReanswer: boolean } | null>(null);
  const done = a.status === 'answered';
  const sharedTo = a.visibility === 'shared' && a.sharedThreadId ? a.sharedThreadId : null;

  async function share(e: FormEvent) {
    e.preventDefault();
    if (!threadId) return;
    setBusy(true);
    setRefusal(null);
    try {
      onChanged(await shareQuestion(a.id, threadId));
    } catch (err) {
      setRefusal(shareRefusal(err));
    } finally {
      setBusy(false);
    }
  }

  async function reanswer() {
    setBusy(true);
    try {
      onNew(await reanswerQuestion(a.id, threadId));
      setRefusal(null);
    } catch (err) {
      setRefusal({ message: errText(err), canReanswer: false });
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="ask-card ai-proposed">
      <p className="meta">
        {done && <span className="ai-label">AI answer</span>}
        Asked by <PersonName person={a.askedBy} /> · {formatWhen(a.askedAt)}
        {a.answeredAt ? ` · answered ${formatWhen(a.answeredAt)}` : ''}
        {a.model ? ` · ${a.model}` : ''}
      </p>
      {a.question !== null && <p className="answer-question"><strong>Question:</strong> {a.question}</p>}
      {a.status === 'failed' || a.status === 'blocked' ? (
        <Notice tone="warning" live={isActive(a)}>{done ? ANSWER_LABEL : statusText(a)}</Notice>
      ) : (
        <p className="meta" role={isActive(a) ? 'status' : undefined}>
          {done ? ANSWER_LABEL : statusText(a)}
        </p>
      )}
      <AiSettingsLink projectId={projectId} show={a.status === 'blocked'} />
      {a.status === 'not_found' && a.searchedWords.length > 0 && <p className="meta">Searched for: {a.searchedWords.join(', ')}</p>}
      <QuarantineNote text={a.quarantineLabel} />
      {a.notice && done && <Notice tone="info" live={false}>{a.notice}</Notice>}
      {secretReported && <p className="meta">The answer is hidden while the reported text is removed.</p>}
      {!secretReported && a.answerMarkdown !== null && <AnswerBody id={a.id} scope="panel" markdown={a.answerMarkdown} sources={a.sources} droppedCount={a.droppedCount} />}
      {!secretReported && a.answerMarkdown === null && (a.sources.length > 0 || a.droppedCount > 0) && <AnswerBody id={a.id} scope="panel" markdown={null} sources={a.sources} droppedCount={a.droppedCount} />}
      {done && <FeedbackButton projectId={projectId} targetKind="answer" targetId={a.id} label="Give feedback on this AI answer" />}
      {done && a.answerMarkdown !== null && <ReportSecret projectId={projectId} kind="answer" id={a.id} label="this AI answer" onReported={() => { setSecretReported(true); onReported(); }} />}
      {done && sharedTo && (
        <p className="meta">
          Shared in <a href={threadPath(projectId, sharedTo)}>{threads.find((t) => t.id === sharedTo)?.title ?? 'a thread'}</a>
          {a.hidden ? ' (hidden by a moderator)' : ''}
        </p>
      )}
      {done && !sharedTo && (
        <form className="inline-form" onSubmit={share}>
          <label>
            Share into
            <select value={threadId} onChange={(e) => { setThreadId(e.target.value); setRefusal(null); }}>
              <option value="">Choose a thread or meeting</option>
              {threads.map((t) => (
                <option key={t.id} value={t.id}>{t.kind === 'meeting' ? 'Meeting' : 'Discussion'}: {t.title}</option>
              ))}
            </select>
          </label>
          {threadId && <SharingNotice projectId={projectId} />}
          <Button type="submit" disabled={busy || !threadId}>Share</Button>
        </form>
      )}
      {refusal && (
        <Notice tone="error">
          <p>{refusal.message}</p>
          {refusal.canReanswer && <Button type="button" disabled={busy} onClick={() => void reanswer()}>{REANSWER_LABEL}</Button>}
        </Notice>
      )}
    </li>
  );
}
