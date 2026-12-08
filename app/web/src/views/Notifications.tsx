import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api } from '../api.ts';
import { formatWhen } from '../format.ts';
import { NO_ACCESS_TEXT, type NotificationItem, type NotificationPage } from '../notifications.ts';
import { GROUP_SHOWN, type KindGroup, type ProjectGroup, groupNotifications, unreadIds } from '../notificationGroups.ts';
import { StatusLabel } from '../ui/StatusLabel.tsx';
import { notificationsPath, type NotificationFilter } from '../mentions.ts';
import { Box } from '../ui/Box.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';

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
            <Button type="button" variant="quiet" size="small" onClick={markRead} aria-label={`Mark read: ${text}`}>
              Mark read
            </Button>
          )}
          {failed && <span role="alert" className="field-error">Could not mark this read. Try again.</span>}
        </div>
      )}
    </li>
  );
}

/** One kind of notice in a project: the first five, then "Show all". */
function KindList({ k, onRead }: { k: KindGroup; onRead: (id: string) => void }) {
  const [all, setAll] = useState(false);
  const shown = all ? k.items : k.items.slice(0, GROUP_SHOWN);
  const more = k.items.length - GROUP_SHOWN;
  return (
    <section className="notif-kind">
      <h3>
        {k.label} <span className="meta">({k.items.length}{k.unread > 0 ? `, ${k.unread} unread` : ''})</span>
      </h3>
      <ul className="notif-list">
        {shown.map((n) => (
          <Entry key={n.id} n={n} onRead={onRead} />
        ))}
      </ul>
      {!all && more > 0 && (
        <Button type="button" variant="link" onClick={() => setAll(true)}>
          Show all {k.items.length}<span className="visually-hidden"> {k.label}</span> ({more} more)
        </Button>
      )}
    </section>
  );
}

/** How many reads run at once when a whole group is marked read (the server marks one notice per request). */
const AT_ONCE = 6;

/** One project's notices (U12), by kind, with "Mark this group read". */
function ProjectNotices({ g, onRead, onReadMany }: { g: ProjectGroup; onRead: (id: string) => void; onReadMany: (ids: string[]) => void }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const id = `notif-group-${g.key}`;
  async function markGroup() {
    const ids = unreadIds(g);
    setBusy(true);
    setFailed(false);
    const done: string[] = [];
    for (let i = 0; i < ids.length; i += AT_ONCE) {
      const batch = ids.slice(i, i + AT_ONCE);
      const results = await Promise.allSettled(batch.map((x) => api.post(`/notifications/${x}/read`)));
      results.forEach((r, j) => (r.status === 'fulfilled' ? done.push(batch[j]) : setFailed(true)));
    }
    onReadMany(done);
    setBusy(false);
  }
  return (
    <Box labelledBy={id} className="notif-group">
      <div className="box-head">
        <h2 id={id} className="box-title">{g.name}</h2>
        {g.unread > 0 && (
          <Button type="button" size="small" disabled={busy} onClick={() => void markGroup()}>
            Mark this group read<span className="visually-hidden">: {g.name}</span>
          </Button>
        )}
      </div>
      <p className="meta">
        {g.total} {g.total === 1 ? 'notice' : 'notices'}
        {g.unread > 0 ? `, ${g.unread} unread` : ''}
      </p>
      {failed && <p role="alert" className="field-error">Some notices could not be marked read. Try again.</p>}
      {g.kinds.map((k) => (
        <KindList key={k.kind} k={k} onRead={onRead} />
      ))}
    </Box>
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
  const markMany = (ids: string[]) => {
    if (ids.length === 0) return;
    changed();
    const read = new Set(ids);
    const now = new Date().toISOString();
    setItems((cur) => cur && cur.map((n) => (read.has(n.id) && !n.readAt ? { ...n, readAt: now } : n)));
  };
  const markOne = (id: string) => markMany([id]);
  const anyUnread = unreadCount > 0 || (!!items && items.some((n) => n.readAt === null));

  return (
    <main className="page narrow notifications-page">
      <header className="page-header">
        <div className="page-header-row">
          <div>
            <h1 ref={heading} tabIndex={-1}>Notifications</h1>
            <p className="page-intro">
              {unreadCount > 0 ? `${unreadCount} unread. ` : ''}By project, newest first. Your email choices and away dates are on{' '}
              <a href="#/me?section=notifications">My profile › Notifications</a>.
            </p>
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
        <div className="notif-groups">
          {groupNotifications(items).map((g) => (
            <ProjectNotices key={g.key} g={g} onRead={markOne} onReadMany={markMany} />
          ))}
        </div>
      )}
      {moreError && (
        <Notice tone="error">
          {moreError} <Button type="button" onClick={() => void showMore()}>Retry</Button>
        </Notice>
      )}
      {next && <Button type="button" disabled={loadingMore} onClick={() => void showMore()}>Show more</Button>}
    </main>
  );
}
