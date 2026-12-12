import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { useOnce } from '../ui/useOnce.ts';
import { ApiError, api } from '../api.ts';
import type { Preview } from '../settings.ts';
import { PreviewList } from './PreviewList.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { Box } from '../ui/Box.tsx';
import { dayLabel } from '../dashboard.ts';
import { Empty } from '../ui/Empty.tsx';
import { StatusRegion } from '../ui/StatusRegion.tsx';
import { DateField } from '../ui/DateField.tsx';

const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'That did not work. Try again.');

interface Holiday { id: string; date: string; name: string; removedAt: string | null }
interface Listing { holidays: Holiday[]; organisationHolidays?: Array<{ id: string; date: string; name: string }> }

type Pending = { kind: 'add'; date: string; name: string } | { kind: 'remove'; id: string; label: string };

/** Holidays for the organisation or one project: add or remove with a reason, after seeing what would move. `bare` leaves out the heading, for use inside a settings box that already names it. */
export function Holidays({ projectId, canEdit, notice: blockedNote, onChanged, bare = false }: { projectId?: string; canEdit: boolean; notice?: string | null; onChanged?: () => void; bare?: boolean }) {
  const base = projectId ? `/projects/${projectId}/holidays` : '/notification-settings/holidays';
  const [list, setList] = useState<Listing | null>(null);
  const [date, setDate] = useState('');
  const [name, setName] = useState('');
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState<Pending | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(() => {
    api.get<Listing>(base).then(setList, (e) => setError(errText(e)));
  }, [base]);
  useEffect(load, [load]);

  const cancel = () => {
    setPending(null);
    setPreview(null);
    setReason('');
  };

  // One request at a time: a second click while the first is on its way would send it twice (a 409 after a success).
  const { busy, once } = useOnce();

  const show = (p: Pending) =>
    once(async () => {
      setError(null);
      setNotice(null);
      try {
        setPreview(await api.post<Preview>(`${base}/preview`, p.kind === 'add' ? { add: { date: p.date } } : { removeId: p.id }));
        setPending(p);
      } catch (e) {
        setError(errText(e));
      }
    });

  function startAdd(e: FormEvent) {
    e.preventDefault();
    void show({ kind: 'add', date, name });
  }

  function confirm(e: FormEvent) {
    e.preventDefault();
    if (!pending) return;
    void once(async () => {
      setError(null);
      try {
        if (pending.kind === 'add') await api.post(base, { date: pending.date, name: pending.name, reason });
        else await api.delete(`${base}/${pending.id}`, { reason });
        setNotice(pending.kind === 'add' ? 'Holiday added.' : 'Holiday removed.');
        if (pending.kind === 'add') {
          setDate('');
          setName('');
        }
        cancel();
        load();
        onChanged?.();
      } catch (err) {
        setError(errText(err));
      }
    });
  }

  const own = (list?.holidays ?? []).filter((h) => !h.removedAt);
  const inherited = list?.organisationHolidays ?? [];
  const id = projectId ? 'proj-holidays' : 'org-holidays';
  return (
    <section aria-labelledby={bare ? undefined : id} aria-label={bare ? 'Holidays' : undefined}>
      {!bare && <h2 id={id}>Holidays</h2>}
      <p className="meta">A holiday is not a working day. It moves notices that have not been sent. It never changes a deadline.</p>
      {error && <Notice tone="error">{error}</Notice>}
      <StatusRegion>{notice && <Notice tone="success" live={false}>{notice}</Notice>}</StatusRegion>
      {list && own.length === 0 && inherited.length === 0 && <Empty>No holidays yet.</Empty>}
      {(own.length > 0 || inherited.length > 0) && (
        <ul className="plain">
          {inherited.map((h) => (
            <li key={h.id}>{dayLabel(h.date)} · {h.name} <span className="meta">From the organisation</span></li>
          ))}
          {own.map((h) => (
            <li key={h.id}>
              {dayLabel(h.date)} · {h.name} {projectId && <span className="meta">Set for this project </span>}
              {canEdit && !pending && (
                <Button variant="danger" type="button" disabled={busy} onClick={() => void show({ kind: 'remove', id: h.id, label: `${dayLabel(h.date)} ${h.name}` })}>
                  Remove<span className="visually-hidden"> {dayLabel(h.date)} {h.name}</span>
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {!canEdit && blockedNote && <p className="meta">{blockedNote}</p>}
      {canEdit && !pending && (
        <Box>
          <form className="stack" onSubmit={startAdd} aria-label="Add a holiday">
            <DateField label="Date" required value={date} onChange={(e) => setDate(e.target.value)} />
            <label>Name <input required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} /></label>
            <Button variant="main" type="submit" disabled={busy}>Preview adding this holiday</Button>
          </form>
        </Box>
      )}
      {pending && preview && (
        <form className="stack" onSubmit={confirm} aria-label={pending.kind === 'add' ? 'Confirm adding the holiday' : 'Confirm removing the holiday'}>
          <p>{pending.kind === 'add' ? `Add ${dayLabel(pending.date)} ${pending.name}` : `Remove ${pending.label}`}</p>
          <PreviewList preview={preview} />
          <label>Reason for the change <textarea required rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
          <div className="decision">
            <Button variant={pending.kind === 'add' ? 'main' : 'danger'} type="submit" disabled={busy}>{pending.kind === 'add' ? 'Add holiday' : 'Remove holiday'}</Button>
            <Button type="button" onClick={cancel}>Cancel</Button>
          </div>
        </form>
      )}
    </section>
  );
}
