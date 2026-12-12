import { type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api } from '../api.ts';
import { formatWhen, noticesStartLine, plural } from '../format.ts';
import { DataTable, type Column } from '../ui/DataTable.tsx';
import { SettingsPage } from '../ui/SettingsPage.tsx';
import { StatTile } from '../ui/StatTile.tsx';
import {
  type Current, type Draft, type Preview, FIELD_LABEL, WEEKDAY_NAMES, afterSave, buildChanges, changeErrors, draftFrom, leadDaysText,
} from '../settings.ts';
import { Holidays } from './Holidays.tsx';
import { useRefreshCalendar } from './ProjectCalendar.tsx';
import { PreviewList } from './PreviewList.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { dayLabel } from '../dashboard.ts';
import { todayUtc8 } from '../changes.ts';
import { Box } from '../ui/Box.tsx';
import { Empty } from '../ui/Empty.tsx';

const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'That did not work. Try again.');
export const NOT_ALLOWED = 'The Administrator has not allowed projects to change this setting.';
export const NOT_EDITOR = 'Only a Project Manager, Owner or Sponsor can change this.';
export type Group = 'calendar' | 'timings' | 'digest';
export type Source = 'organisation' | 'project';
export type SourceKey = 'dayCounting' | 'weekdays' | 'leadDays' | 'escalationDays';

interface HistoryRow { id: string; field: string; oldValue: string | null; newValue: string | null; reason: string; actor: string; at: string }
interface OrgView extends Current {
  projectsMayChangeCalendar: boolean;
  projectsMayChangeTimings: boolean;
  projectsMayChangeDigest: boolean;
  sweepMinutes: number;
  noticesFrom: string | null;
  history: HistoryRow[];
}
export interface ProjectView extends Current {
  sources: Record<SourceKey, Source>;
  delegation: Record<Group, boolean>;
  digest: { frequency: 'daily' | 'weekly'; weekday: number | null; time: string } | null;
  canEdit: Record<Group, boolean>;
  own: NonNullable<Current['own']>;
  history: HistoryRow[];
}

export const SOURCE_TEXT: Record<Source, string> = { organisation: 'From the organisation', project: 'Set for this project' };
const GROUP_OF: Record<SourceKey, Group> = { dayCounting: 'calendar', weekdays: 'calendar', leadDays: 'timings', escalationDays: 'timings' };
export const dayList = (days: number[]) => [...days].sort((a, b) => a - b).map((d) => WEEKDAY_NAMES[d]).join(', ');
export const digestText = (d: ProjectView['digest']) =>
  d ? `${d.frequency === 'weekly' ? `Every ${WEEKDAY_NAMES[d.weekday ?? 1]}` : 'Every day'} at ${d.time} (UTC+8)` : 'Not scheduled';

function History({ rows }: { rows: HistoryRow[] }) {
  if (rows.length === 0) return <Empty>No changes yet.</Empty>;
  return (
    <details>
      <summary>Change history ({rows.length})</summary>
      <ul className="plain">
        {rows.map((h) => (
          <li key={h.id}>
            {formatWhen(h.at)}: {h.actor} changed {FIELD_LABEL[h.field] ?? h.field} from {h.oldValue ?? 'not set'} to {h.newValue ?? 'not set'} — {h.reason}
          </li>
        ))}
      </ul>
    </details>
  );
}

/** One setting: the control, where its value comes from, and (for a project's own value) the way back to the organisation's. */
function Setting({ source, children, back }: { source?: Source; children: ReactNode; back?: ReactNode }) {
  return (
    <div className="setting">
      {children}
      {source && <span className="hint">{SOURCE_TEXT[source]}</span>}
      {back}
    </div>
  );
}

/** The form for the organisation's settings (Administrator) or one project's (Project Manager, Owner, Sponsor). */
export function NotificationSettingsForm({ projectId, onSaved }: { projectId?: string; onSaved?: () => void }) {
  const scope = projectId ? 'project' : 'organisation';
  const base = projectId ? `/projects/${projectId}/notification-settings` : '/notification-settings';
  const [view, setView] = useState<(OrgView | ProjectView) | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [cleared, setCleared] = useState<Set<string>>(new Set());
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const previewBox = useRef<HTMLDivElement>(null);
  const status = useRef<HTMLDivElement>(null);
  const refreshCalendar = useRefreshCalendar();

  const load = useCallback(() => {
    api.get<OrgView | ProjectView>(base).then(
      (v) => {
        setView(v);
        setDraft(draftFrom(v));
        setCleared(new Set());
      },
      (e) => setError(errText(e)),
    );
  }, [base]);
  useEffect(load, [load]);
  useEffect(() => {
    if (preview) previewBox.current?.focus();
  }, [preview]);
  // The Save button disappears with the preview; focus moves to the outcome, beside where the person was working.
  useEffect(() => {
    if (notice) status.current?.focus();
  }, [notice]);

  if (!view || !draft) return error ? <Notice tone="error">{error}</Notice> : <p className="loading">Loading</p>;
  const proj = scope === 'project' ? (view as ProjectView) : null;
  const can = (g: Group) => (proj ? proj.canEdit[g] : true);
  const why = (g: Group) => (proj && !proj.delegation[g] ? NOT_ALLOWED : NOT_EDITOR);
  const changes = buildChanges(scope, view, draft, cleared);
  const anyChange = Object.keys(changes).length > 0;
  const edit = (patch: Partial<Draft>) => {
    setDraft({ ...draft, ...patch });
    setPreview(null);
  };
  const toggleBack = (field: string) => {
    const next = new Set(cleared);
    if (next.has(field)) next.delete(field);
    else next.add(field);
    setCleared(next);
    setPreview(null);
  };
  const source = (f: SourceKey) => proj?.sources[f];
  const backButton = (f: SourceKey) =>
    proj && proj.sources[f] === 'project' && can(GROUP_OF[f]) ? (
      <Button variant="quiet" type="button" onClick={() => toggleBack(f)} aria-pressed={cleared.has(f)}>
        {cleared.has(f) ? 'Keep the value set for this project' : "Use the organisation's value"}
      </Button>
    ) : null;
  const off = (f: string) => cleared.has(f);

  async function showPreview(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const problems = changeErrors(scope, draft!, cleared);
    if (problems.length > 0) {
      setError(problems.join(' '));
      return;
    }
    try {
      setPreview(await api.post<Preview>(`${base}/preview`, { changes }));
    } catch (err) {
      setError(errText(err));
    }
  }

  async function save() {
    setError(null);
    setNotice(null);
    try {
      // The PUT answers with the saved view (values and history); it is shown as it is, with no second request.
      const next = afterSave(await api.put<OrgView | ProjectView>(base, { changes, reason }));
      setView(next.view);
      setDraft(next.draft);
      setCleared(next.cleared);
      setPreview(next.preview);
      setReason(next.reason);
      setNotice(next.notice);
      refreshCalendar();
      onSaved?.();
    } catch (err) {
      setError(errText(err));
    }
  }

  const readOnly = (g: Group, rows: Array<[string, string, Source | undefined]>) => (
    <>
      <dl className="facts">
        {rows.map(([k, v, s]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}{s && <span className="meta"> · {SOURCE_TEXT[s]}</span>}</dd>
          </div>
        ))}
      </dl>
      <p className="meta">{why(g)}</p>
    </>
  );

  const calendar = can('calendar') ? (
    <>
      <Setting source={source('dayCounting')} back={backButton('dayCounting')}>
        <label>
          Day counting
          <select value={draft.dayCounting} disabled={off('dayCounting')} onChange={(e) => edit({ dayCounting: e.target.value as Draft['dayCounting'] })}>
            <option value="working">Working Days</option>
            <option value="calendar">Calendar Days</option>
          </select>
        </label>
      </Setting>
      <Setting source={source('weekdays')} back={backButton('weekdays')}>
        <fieldset disabled={off('weekdays')}>
          <legend>Working weekdays</legend>
          <div className="weekdays">
            {[1, 2, 3, 4, 5, 6, 7].map((d) => (
              <label key={d} className="check">
                <input
                  type="checkbox"
                  checked={draft.weekdays.includes(d)}
                  onChange={(e) => edit({ weekdays: e.target.checked ? [...draft.weekdays, d].sort((a, b) => a - b) : draft.weekdays.filter((x) => x !== d) })}
                />{' '}
                {WEEKDAY_NAMES[d]}
              </label>
            ))}
          </div>
        </fieldset>
      </Setting>
    </>
  ) : (
    readOnly('calendar', [
      ['Day counting', view.dayCounting === 'working' ? 'Working Days' : 'Calendar Days', source('dayCounting')],
      ['Working weekdays', dayList(view.weekdays), source('weekdays')],
    ])
  );

  const timings = can('timings') ? (
    <>
      <Setting source={source('leadDays')} back={backButton('leadDays')}>
        <label>
          Reminder days before the due date
          <input value={draft.leadText} disabled={off('leadDays')} aria-describedby="lead-hint" onChange={(e) => edit({ leadText: e.target.value })} />
          <span id="lead-hint" className="hint">One to three whole numbers, 1–30, separated by commas. For example: 7, 1</span>
        </label>
      </Setting>
      <Setting source={source('escalationDays')} back={backButton('escalationDays')}>
        <label>
          Escalation delay in days after the due date
          <input type="number" min={1} max={10} value={draft.escalation} disabled={off('escalationDays')} onChange={(e) => edit({ escalation: e.target.value })} />
        </label>
      </Setting>
    </>
  ) : (
    readOnly('timings', [
      ['Reminder days before the due date', leadDaysText(view.leadDays), source('leadDays')],
      ['Escalation delay after the due date', `${view.escalationDays} ${view.escalationDays === 1 ? 'day' : 'days'}`, source('escalationDays')],
    ])
  );

  return (
    <form className="stack" onSubmit={showPreview} aria-label={proj ? 'Notification settings for this project' : 'Notification settings for the organisation'}>
      {error && <Notice tone="error">{error}</Notice>}
      <Box className="settings-fieldset-box">
        <fieldset className="stack">
          <legend>Calendar</legend>
          {calendar}
        </fieldset>
      </Box>
      <Box className="settings-fieldset-box">
        <fieldset className="stack">
          <legend>Reminders and escalation</legend>
          {timings}
        </fieldset>
      </Box>
      {!proj && (
        <>
          <Box className="settings-fieldset-box">
            <fieldset className="stack">
              <legend>Checking for due dates</legend>
              {'noticesFrom' in view && view.noticesFrom && <p className="meta">{noticesStartLine(view.noticesFrom)}</p>}
              <label>
                Sweep interval in minutes
                <input type="number" min={5} max={60} value={draft.sweep} onChange={(e) => edit({ sweep: e.target.value })} />
                <span className="hint">How often Kainow looks for notices to send, 5–60 minutes.</span>
              </label>
            </fieldset>
          </Box>
          <Box className="settings-fieldset-box">
            <fieldset className="stack">
              <legend>What projects may change for themselves</legend>
              <label className="check"><input type="checkbox" checked={draft.mayCalendar} onChange={(e) => edit({ mayCalendar: e.target.checked })} /> The calendar (day counting, weekdays and holidays)</label>
              <label className="check"><input type="checkbox" checked={draft.mayTimings} onChange={(e) => edit({ mayTimings: e.target.checked })} /> Reminder days and the escalation delay</label>
              <label className="check"><input type="checkbox" checked={draft.mayDigest} onChange={(e) => edit({ mayDigest: e.target.checked })} /> The action-item email schedule</label>
            </fieldset>
          </Box>
        </>
      )}
      {proj && (
        <Box className="settings-fieldset-box">
          <fieldset className="stack">
            <legend>Action-item email schedule</legend>
            {can('digest') ? (
              <>
                <label className="check"><input type="checkbox" checked={draft.digestEnabled} onChange={(e) => edit({ digestEnabled: e.target.checked })} /> Send the action-item email on a schedule</label>
                {draft.digestEnabled && (
                  <>
                    <label>
                      How often
                      <select value={draft.digestFrequency} onChange={(e) => edit({ digestFrequency: e.target.value as Draft['digestFrequency'] })}>
                        <option value="daily">Every day</option>
                        <option value="weekly">Every week</option>
                      </select>
                    </label>
                    {draft.digestFrequency === 'weekly' && (
                      <label>
                        Weekday
                        <select value={draft.digestWeekday} onChange={(e) => edit({ digestWeekday: Number(e.target.value) })}>
                          {[1, 2, 3, 4, 5, 6, 7].map((d) => <option key={d} value={d}>{WEEKDAY_NAMES[d]}</option>)}
                        </select>
                      </label>
                    )}
                    <label>
                      Time (UTC+8)
                      <input type="time" required value={draft.digestTime} onChange={(e) => edit({ digestTime: e.target.value })} />
                    </label>
                  </>
                )}
              </>
            ) : (
              readOnly('digest', [['Action-item email schedule', digestText(proj.digest), undefined]])
            )}
          </fieldset>
        </Box>
      )}
      {(can('calendar') || can('timings') || can('digest')) && (
        <Box>
          <div className="stack">
            <label>
              Reason for the change
              <textarea required rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
            </label>
            {!anyChange && <p className="meta">Change a setting to see what it would do.</p>}
            <Button variant="main" type="submit" disabled={!anyChange}>Preview changes</Button>
          </div>
        </Box>
      )}
      {/* Always in the page, so a screen reader announces the text when it appears; shown next to the Save step. */}
      {notice && <Notice tone="success" focusRef={status}>{notice}</Notice>}
      <div ref={previewBox} tabIndex={-1} className="preview-box">
        {preview && (
          <>
            <PreviewList preview={preview} />
            <div className="decision">
              <Button variant="main" type="button" onClick={() => void save()}>Save changes</Button>
              <Button type="button" onClick={() => setPreview(null)}>Back to editing</Button>
            </div>
          </>
        )}
      </div>
      <History rows={view.history} />
    </form>
  );
}

interface HolidayRow { id: string; date: string; name: string; removedAt: string | null }

const HOLIDAY_COLUMNS: Column<HolidayRow>[] = [
  { key: 'date', header: 'Date', sortValue: (h) => h.date, cell: (h) => dayLabel(h.date) },
  { key: 'name', header: 'Name', sortValue: (h) => h.name.toLowerCase(), cell: (h) => h.name },
];

/** Settings › Reminders and email. */
export function NotificationsSettings() {
  const [view, setView] = useState<OrgView | null>(null);
  const [holidays, setHolidays] = useState<HolidayRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api.get<OrgView>('/notification-settings').then(setView, (e) => setError(errText(e)));
    api.get<{ holidays: HolidayRow[] }>('/notification-settings/holidays').then((r) => setHolidays(r.holidays.filter((h) => !h.removedAt)), (e) => setError(errText(e)));
  }, []);
  useEffect(load, [load]);

  // This year in UTC+8, as every date here is (audit L19): not the browser's own year.
  const year = todayUtc8().slice(0, 4);
  const thisYear = (holidays ?? []).filter((h) => h.date.startsWith(year));
  const header = {
    crumbs: [{ text: 'Settings', href: '#/settings' }],
    title: 'Reminders and email',
    intro: 'When reminders go out and how days are counted. Projects use these unless you let them set their own.',
    action: <a href="#/deliveries">See email delivery</a>,
  };
  const glance = (
    <>
      {error && <Notice tone="error">{error}</Notice>}
      {!view && !error && <p className="loading">Loading</p>}
      {view && (
        <div className="stat-grid">
          <StatTile label="Day counting" value={view.dayCounting === 'working' ? 'Working Days' : 'Calendar Days'} note={dayList(view.weekdays)} />
          <StatTile label="Reminder days before the due date" value={leadDaysText(view.leadDays)} />
          <StatTile label="Escalation delay after the due date" value={`${view.escalationDays} ${view.escalationDays === 1 ? 'day' : 'days'}`} />
          <StatTile label="Checking for due dates" value={`Every ${view.sweepMinutes} minutes`} />
        </div>
      )}
      <DataTable caption={`Holidays in ${year}`} columns={HOLIDAY_COLUMNS} rows={thisYear} rowKey={(h) => h.id} loading={holidays === null && !error} empty={`No holidays in ${year}.`} initialSort={{ key: 'date', dir: 'asc' }} />
    </>
  );
  return (
    <main className="page">
      <SettingsPage
        header={header}
        glance={glance}
        settings={[
          {
            key: 'rules',
            title: 'Calendar, reminders and what projects may change',
            current: view ? (
              <p>
                {view.dayCounting === 'working' ? 'Working Days' : 'Calendar Days'}; reminders {leadDaysText(view.leadDays)} before the due date; escalation after {view.escalationDays} {view.escalationDays === 1 ? 'day' : 'days'}.
              </p>
            ) : <p className="loading">Loading</p>,
            form: () => <NotificationSettingsForm onSaved={load} />,
          },
          {
            key: 'holidays',
            title: 'Holidays',
            current: <p>{holidays === null ? 'Loading' : `${plural(thisYear.length, 'holiday')} in ${year}.`}</p>,
            form: () => <Holidays bare canEdit onChanged={load} />,
          },
        ]}
      />
    </main>
  );
}
