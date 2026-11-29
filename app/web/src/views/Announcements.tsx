import { type FormEvent, useEffect, useState } from 'react';
import { ApiError } from '../api.ts';
import { go } from '../App.tsx';
import { type DiscussionItem, listDiscussion, pollDelay, startThread, threadPath } from '../discussion.ts';
import { formatWhen, plural } from '../format.ts';
import { QuarantineNote } from './ReportSecret.tsx';

/**
 * A parent project's announcements space (D144, spec §10): the leadership starts threads; everyone in every open
 * sub-project reads them and may reply. A reply is read only by the leadership and the replier's own sub-project, so a
 * sub-project's people never meet another's replies or its name. The list refreshes every 30 seconds.
 */
export function Announcements({ projectId, canStart }: { projectId: string; canStart: boolean }) {
  const [items, setItems] = useState<DiscussionItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [title, setTitle] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    const load = () => {
      listDiscussion(projectId).then(
        (r) => {
          if (stopped) return;
          setItems(r.filter((i) => i.kind === 'discussion'));
          setError(null);
          timer = window.setTimeout(load, pollDelay(false));
        },
        (e: Error) => {
          if (stopped) return;
          setError(e.message);
          timer = window.setTimeout(load, pollDelay(false));
        },
      );
    };
    load();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [projectId]);

  async function start(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      const t = await startThread(projectId, title);
      go(threadPath(projectId, t.id));
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Something went wrong. Try again.');
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="announcements-heading">
      <div className="row">
        <h2 id="announcements-heading">Announcements</h2>
        {canStart && (
          <button className="primary" onClick={() => setStarting((s) => !s)} aria-expanded={starting}>
            {starting ? 'Close' : 'New announcement'}
          </button>
        )}
      </div>
      <p className="meta">
        The leadership&apos;s announcements are read by everyone in every open sub-project. A reply is read only by the leadership and the people of the replier&apos;s own sub-project.
      </p>
      {starting && (
        <section className="panel" aria-label="New announcement">
          <form className="stack" onSubmit={start}>
            <label>
              Title
              <input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={200} autoFocus />
              <span className="hint">You write the first message on the next page.</span>
            </label>
            {formError && <p role="alert" className="error">{formError}</p>}
            <button className="primary" disabled={busy}>Start announcement</button>
          </form>
        </section>
      )}
      {error && <p role="alert" className="error">{error}</p>}
      {items === null && !error && <p className="loading">Loading</p>}
      {items?.length === 0 && !starting && (
        <p className="empty">No announcements yet.{canStart ? ' Start one to tell every sub-project something at once.' : ' They appear here when the leadership posts one.'}</p>
      )}
      {items && items.length > 0 && (
        <ul className="list">
          {items.map((i) => (
            <li key={i.id}>
              <a href={threadPath(projectId, i.id)}>
                <strong>{i.title}</strong>
                <span className="meta">
                  {i.messageCount !== null ? plural(i.messageCount, 'message') : ''}
                  {i.messageCount !== null ? ' · ' : ''}
                  {formatWhen(i.lastActivityAt)}
                </span>
              </a>
              <QuarantineNote text={i.quarantineLabel} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
