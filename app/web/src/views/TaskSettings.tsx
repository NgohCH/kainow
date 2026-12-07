import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { ApiError, api } from '../api.ts';
import { formatWhen } from '../format.ts';
import { reasonProblem } from '../leadership.ts';
import { DataTable, type Column } from '../ui/DataTable.tsx';
import { PageHeader } from '../ui/PageHeader.tsx';
import { SettingsPage } from '../ui/SettingsPage.tsx';
import { StatTile } from '../ui/StatTile.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { StatusRegion } from '../ui/StatusRegion.tsx';

const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'That did not work. Try again.');

interface Values {
  hoursPerDay: number;
  importMaxRows: number;
}
interface Change {
  id: string;
  at: string;
  reason: string;
  actor: string | null;
  previous: Values;
  next: Values;
}
interface Loaded {
  settings: Values;
  defaults: Values;
  bounds: Record<keyof Values, { min: number; max: number }>;
  changes: Change[];
}

const ROWS: Array<{ key: keyof Values; label: string; unit: string; step: number; hint: string }> = [
  { key: 'hoursPerDay', label: 'Hours in a working day', unit: 'hours', step: 0.25, hint: 'Used to turn an estimate written in days into hours. Estimates already saved stay as they are.' },
  { key: 'importMaxRows', label: 'Most rows in one import', unit: 'rows', step: 1, hint: 'A spreadsheet with more rows than this is refused.' },
];

function changedText(c: Change): string {
  return ROWS.filter((r) => c.previous[r.key] !== c.next[r.key]).map((r) => `${r.label}: ${c.previous[r.key]} to ${c.next[r.key]} ${r.unit}`).join('; ');
}

function problemWith(form: Values, bounds: Loaded['bounds']): string | null {
  const h = bounds.hoursPerDay;
  if (!Number.isFinite(form.hoursPerDay) || form.hoursPerDay < h.min || form.hoursPerDay > h.max || Math.round(form.hoursPerDay * 100) / 100 !== form.hoursPerDay) {
    return `Hours in a working day must be ${h.min}–${h.max}, with at most two decimals.`;
  }
  const r = bounds.importMaxRows;
  if (!Number.isInteger(form.importMaxRows) || form.importMaxRows < r.min || form.importMaxRows > r.max) {
    return `Most rows in one import must be a whole number, ${r.min}–${r.max}.`;
  }
  return null;
}

function TaskSettingsForm({ data, onSaved }: { data: Loaded; onSaved: () => void }) {
  const [form, setForm] = useState<Values>(data.settings);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const problem = problemWith(form, data.bounds);
  const unchanged = ROWS.every((r) => form[r.key] === data.settings[r.key]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const r = reasonProblem(reason);
    if (r) return setError(r);
    setBusy(true);
    try {
      await api.put('/admin/task-settings', { ...form, reason: reason.trim() });
      onSaved();
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="stack" onSubmit={save} aria-label="Task settings">
      {ROWS.map((r) => {
        const b = data.bounds[r.key];
        const id = `task-${r.key}`;
        return (
          <div key={r.key} className="stack">
            <label htmlFor={id}>{r.label}</label>
            <div className="inline-form">
              <input id={id} type="number" inputMode="decimal" step={r.step} min={b.min} max={b.max} required value={Number.isNaN(form[r.key]) ? '' : form[r.key]} aria-describedby={`${id}-info`} onChange={(e) => setForm((f) => ({ ...f, [r.key]: e.target.value === '' ? NaN : Number(e.target.value) }))} />
              <span>{r.unit}</span>
            </div>
            <p id={`${id}-info`} className="hint">
              In force: {data.settings[r.key]} · Default: {data.defaults[r.key]} · Allowed: {b.min}–{b.max}. {r.hint}
            </p>
          </div>
        );
      })}
      {problem && <Notice tone="error">{problem}</Notice>}
      {error && <Notice tone="error">{error}</Notice>}
      <label>
        Reason for the change
        <textarea required rows={2} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <Button variant="main" type="submit" disabled={busy || unchanged || problem !== null}>Save</Button>
    </form>
  );
}

const HISTORY_COLUMNS: Column<Change>[] = [
  { key: 'when', header: 'When', sortValue: (c) => c.at, cell: (c) => formatWhen(c.at) },
  { key: 'who', header: 'Who', sortValue: (c) => (c.actor ?? '').toLowerCase(), cell: (c) => c.actor ?? '' },
  { key: 'what', header: 'What changed', cell: (c) => changedText(c) || 'the settings' },
  { key: 'reason', header: 'Reason', cell: (c) => c.reason },
];

/** Settings › Task settings (C129, C130): the working day behind estimates in days, and the import size limit. */
export function TaskSettings() {
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const load = useCallback(() => {
    api.get<Loaded>('/admin/task-settings').then(setData, (e) => setError(errText(e)));
  }, []);
  useEffect(load, [load]);

  const header = {
    crumbs: [{ text: 'Settings', href: '#/settings' }],
    title: 'Task settings',
    intro: 'Changes apply from the moment they are saved. Estimates already saved stay in hours.',
  };
  if (!data) {
    return (
      <main className="page">
        <PageHeader {...header} />
        {error ? <Notice tone="error">{error}</Notice> : <p className="loading">Loading</p>}
      </main>
    );
  }
  const s = data.settings;
  const glance = (
    <>
      {error && <Notice tone="error">{error}</Notice>}
      {/* Always mounted, so a screen reader announces the text when it appears. */}
      <StatusRegion>{notice && <Notice tone="success" live={false}>{notice}</Notice>}</StatusRegion>
      <div className="stat-grid">
        {ROWS.map((r) => (
          <StatTile key={r.key} label={r.label} value={`${s[r.key]} ${r.unit}`} note={`Default ${data.defaults[r.key]}`} />
        ))}
      </div>
      <DataTable caption="Change history" columns={HISTORY_COLUMNS} rows={data.changes} rowKey={(c) => c.id} empty="No changes yet." />
    </>
  );
  return (
    <main className="page">
      <SettingsPage
        header={header}
        glance={glance}
        settings={[
          {
            key: 'tasks',
            title: 'Estimates and imports',
            current: (
              <ul className="plain">
                {ROWS.map((r) => (
                  <li key={r.key}>{r.label}: {s[r.key]} {r.unit}</li>
                ))}
              </ul>
            ),
            form: (close) => (
              <TaskSettingsForm
                data={data}
                onSaved={() => {
                  setNotice('Saved.');
                  setError(null);
                  load();
                  close();
                }}
              />
            ),
          },
        ]}
      />
    </main>
  );
}
