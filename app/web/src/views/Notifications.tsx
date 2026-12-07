import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api } from '../api.ts';
import { formatWhen } from '../format.ts';
import { dayLabel } from '../dashboard.ts';
import {
  EMAIL_CHOICES,
  NO_ACCESS_TEXT,
  type EmailChoice,
  type EmailPreferences,
  type NotificationItem,
  type NotificationPage,
} from '../notifications.ts';
import { StatusLabel } from '../ui/StatusLabel.tsx';
import { notificationsPath, type NotificationFilter } from '../mentions.ts';
import { Box } from '../ui/Box.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { Empty } from '../ui/Empty.tsx';
import { DateField } from '../ui/DateField.tsx';

const message = (e: unknown): string => (e instanceof ApiError ? e.message : 'Something went wrong. Try again.');

function Entry({ n, onRead }: { n: NotificationItem; onRead: (id: string) => void }) {
  const unread = n.readAt === null;
  const [failed, setFailed] = useState(false);
  const item = useRef<HTMLLIElement>(null);

  function markRead() {
    setFailed(false);
    api.post(`/notifications/${n.id}/read`).then(
      () => {
        // The button is about to disappear, so focus moves to the entry itself.
        item.current?.focus();
        onRead(n.id);
      },
      () => setFailed(true),
    );
  }

  const text = n.noAccess ? NO_ACCESS_TEXT : (n.summary ?? 'A notice');
  return (
    <li ref={item} tabIndex={-1} className={unread ? 'notif unread' : 'notif'}>
      <div className="notif-head">
        {unread && <span className="visually-hidden">Unread. </span>}
        {n.urgent && <StatusLabel meaning="overdue" word="Urgent" />}
        {!n.noAccess && n.projectName && <strong>{n.projectName}</strong>}
        <span className="meta">{formatWhen(n.createdAt)}</span>
        {unread && <span className="notif-unread" aria-hidden="true">● Unread</span>}
      </div>
      <p>
        {n.noAccess || !n.link || !n.link.startsWith('#/') ? (
          text
        ) : (
          // Following the link marks the notice read; the request is not waited for.
          <a
            href={n.link}
            onClick={() => {
              if (unread) api.post(`/notifications/${n.id}/read`).then(() => onRead(n.id), () => undefined);
            }}
          >
            {text}
          </a>
        )}
      </p>
      {(unread || failed) && (
        <div className="notif-actions">
          {unread && (
            <Button type="button" onClick={markRead} aria-label={`Mark read: ${text}`}>
              Mark read
            </Button>
          )}
          {failed && <span role="alert" className="field-error">Could not mark this read. Try again.</span>}
        </div>
      )}
    </li>
  );
}

function EmailPreferencesSection() {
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

  async function choose(projectId: string, choice: EmailChoice) {
    if (!prefs) return;
    const before = prefs.projects.find((p) => p.projectId === projectId)?.choice;
    setPrefs({ ...prefs, projects: prefs.projects.map((p) => (p.projectId === projectId ? { ...p, choice } : p)) });
    setStatus((s) => ({ ...s, [projectId]: 'Saving' }));
    try {
      await api.put(`/email-preferences/${projectId}`, { choice });
      setStatus((s) => ({ ...s, [projectId]: 'Saved' }));
    } catch (e) {
      setPrefs((cur) => (cur && before ? { ...cur, projects: cur.projects.map((p) => (p.projectId === projectId ? { ...p, choice: before } : p)) } : cur));
      setStatus((s) => ({ ...s, [projectId]: `Not saved. ${message(e)}` }));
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
      <h2 id="email-prefs-heading" className="box-title">Email preferences</h2>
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
          <h2 id="away-heading" className="box-title" ref={awayHeading} tabIndex={-1}>Away dates</h2>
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

export function Notifications() {
  const [items, setItems] = useState<NotificationItem[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [marking, setMarking] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [done, setDone] = useState('');
  // "Mentions" shows only the notices that someone @mentioned you (D164).
  const [filter, setFilter] = useState<NotificationFilter>('all');
  const heading = useRef<HTMLHeadingElement>(null);

  const loadCount = useCallback(() => {
    api.get<{ count: number }>('/notifications/unread-count').then((r) => setUnreadCount(r.count), () => undefined);
  }, []);
  useEffect(() => {
    loadCount();
    window.addEventListener('notifications-changed', loadCount);
    return () => window.removeEventListener('notifications-changed', loadCount);
  }, [loadCount]);

  const load = useCallback(() => {
    setError(null);
    setItems(null);
    api.get<NotificationPage>(notificationsPath(filter)).then(
      (r) => {
        setItems(r.items);
        setNext(r.more ? r.next : null);
      },
      (e: unknown) => setError(message(e)),
    );
  }, [filter]);
  useEffect(load, [load]);

  async function showMore() {
    if (!next) return;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const r = await api.get<NotificationPage>(notificationsPath(filter, next));
      setItems((cur) => [...(cur ?? []), ...r.items]);
      setNext(r.more ? r.next : null);
    } catch (e) {
      setMoreError(message(e));
    } finally {
      setLoadingMore(false);
    }
  }

  async function markAll() {
    setMarking(true);
    try {
      await api.post('/notifications/read-all');
      window.dispatchEvent(new Event('notifications-changed'));
      setUnreadCount(0);
      setDone('All notices marked read.');
      // The button is disabled once nothing is unread, so focus moves to the heading.
      heading.current?.focus();
      const now = new Date().toISOString();
      setItems((cur) => cur && cur.map((n) => (n.readAt ? n : { ...n, readAt: now })));
    } catch (e) {
      setError(message(e));
    } finally {
      setMarking(false);
    }
  }

  const changed = () => window.dispatchEvent(new Event('notifications-changed'));
  const markOne = (id: string) => {
    changed();
    setItems((cur) => cur && cur.map((n) => (n.id === id && !n.readAt ? { ...n, readAt: new Date().toISOString() } : n)));
  };
  const anyUnread = unreadCount > 0 || (!!items && items.some((n) => n.readAt === null));

  return (
    <main className="page narrow notifications-page">
      <header className="page-header">
        <div className="page-header-row">
          <div>
            <h1 ref={heading} tabIndex={-1}>Notifications</h1>
            <p className="page-intro">{unreadCount > 0 ? `${unreadCount} unread. ` : ''}Newest first. Your email choices and away dates are below the list.</p>
          </div>
          <div className="page-action notif-toolbar">
            <Button type="button" onClick={() => void markAll()} disabled={marking || !anyUnread}>Mark all read</Button>
          </div>
        </div>
      </header>
      <p className="visually-hidden" role="status" aria-live="polite">{done}</p>
      {error && (
        <Notice tone="error">
          {error} <Button type="button" onClick={load}>Retry</Button>
        </Notice>
      )}
      <div className="actions notif-filter" role="group" aria-label="Show">
        <Button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>All</Button>
        <Button type="button" aria-pressed={filter === 'mentions'} onClick={() => setFilter('mentions')}>Mentions</Button>
      </div>
      {!items && !error && <p className="loading" role="status">Loading</p>}
      {items && items.length === 0 && <p className="meta">{filter === 'mentions' ? 'No mentions yet.' : 'No notifications yet.'}</p>}
      {items && items.length > 0 && (
        <ul className="notif-list" aria-label={filter === 'mentions' ? 'Mentions, newest first' : 'Notifications, newest first'}>
          {items.map((n) => (
            <Entry key={n.id} n={n} onRead={markOne} />
          ))}
        </ul>
      )}
      {moreError && (
        <Notice tone="error">
          {moreError} <Button type="button" onClick={() => void showMore()}>Retry</Button>
        </Notice>
      )}
      {next && <Button type="button" disabled={loadingMore} onClick={() => void showMore()}>Show more</Button>}
      <EmailPreferencesSection />
    </main>
  );
}
