import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from 'react';
import { ApiError, api } from '../api.ts';
import { seriesWaitingKey } from '../bulkChange.ts';
import type { RequestView } from '../changes.ts';
import { dayLabel } from '../dashboard.ts';
import { estimateText, formatEstimate, readEstimateBox } from '../estimate.ts';
import { formatWhen } from '../format.ts';
import type { PersonMark } from '../person.ts';
import {
  type Recurrence, type RecurrenceForm, type SeriesEnd, type SeriesRule, WEEKDAY_CHOICES, describeRule, readRecurrenceForm, recurrenceForm, sameRecurrence, untilWarning,
} from '../series.ts';
import { PersonName } from '../ui/PersonName.tsx';
import { Assignee, DescriptionField, type Person, who } from './AuthoriseForm.tsx';
import { ChangeRequestPanel } from './ChangeRequest.tsx';
import { EstimateField } from './EstimateField.tsx';
import { useFocusItem } from './useFocusItem.ts';
import { Box } from '../ui/Box.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { StatusRegion } from '../ui/StatusRegion.tsx';
import { Empty } from '../ui/Empty.tsx';
import { DateField } from '../ui/DateField.tsx';

/** One series as `GET /projects/:id/series` lists it. */
interface SeriesView {
  id: string;
  title: string;
  description: string | null;
  assignee: { id: string; displayName: string } & PersonMark;
  effortHours: number | null;
  rule: SeriesRule;
  end: SeriesEnd;
  leadDays: number;
  firstDue: string;
  status: 'active' | 'stopped' | 'finished';
  describe: string;
  nextDue: string | null;
  copies: number;
  stopReason: string | null;
  history: Array<{ id: string; kind: string; note: string | null; at: string }>;
  changeWaiting: boolean;
  mayChange: boolean;
}

const STATUS_WORD: Record<SeriesView['status'], string> = { active: 'Active', stopped: 'Stopped', finished: 'Finished' };

/**
 * The Repeats fields (D163): the rule, the end and the lead time, with the rule in words as it is typed. `start` is the
 * first due date the copies count from (today when it is not known yet), for the warning over 104 copies.
 */
export function RepeatsFields({ value, onChange, start }: { value: RecurrenceForm; onChange: (v: RecurrenceForm) => void; start: string }) {
  const id = useId();
  const set = (over: Partial<RecurrenceForm>) => onChange({ ...value, ...over });
  const read = readRecurrenceForm(value);
  const warning = untilWarning(value, start);
  return (
    <div className="stack">
      <label>
        How often
        <select value={value.every} onChange={(e) => set({ every: e.target.value as RecurrenceForm['every'] })}>
          <option value="week">Weekly</option>
          <option value="month">Monthly</option>
          <option value="working_days">Every N working days</option>
        </select>
      </label>
      {value.every === 'week' && (
        <fieldset>
          <legend>Repeats on</legend>
          {WEEKDAY_CHOICES.map((d) => (
            <label key={d.day} className="choice">
              <input
                type="checkbox"
                checked={value.weekdays.includes(d.day)}
                onChange={(e) => set({ weekdays: e.target.checked ? [...value.weekdays, d.day] : value.weekdays.filter((x) => x !== d.day) })}
              />{' '}
              {d.name}
            </label>
          ))}
        </fieldset>
      )}
      {value.every === 'month' && (
        <label>
          Day of the month
          <select value={value.monthDay} onChange={(e) => set({ monthDay: e.target.value })}>
            {Array.from({ length: 28 }, (_, i) => String(i + 1)).map((d) => (
              <option key={d} value={d}>{d}</option>
            ))}
            <option value="last">Last working day</option>
          </select>
        </label>
      )}
      {value.every === 'working_days' && (
        <label>
          Every how many working days (1 to 60)
          <input type="number" min={1} max={60} value={value.n} onChange={(e) => set({ n: e.target.value })} />
        </label>
      )}
      <fieldset>
        <legend>End</legend>
        <label className="choice">
          <input type="radio" name={`${id}-end`} checked={value.endKind === 'until'} onChange={() => set({ endKind: 'until' })} /> Until a date
        </label>
        {value.endKind === 'until' && (
          <DateField label="Last due date" value={value.until} aria-describedby={`${id}-warn`} onChange={(e) => set({ until: e.target.value })} />
        )}
        <label className="choice">
          <input type="radio" name={`${id}-end`} checked={value.endKind === 'count'} onChange={() => set({ endKind: 'count' })} /> For a number of times
        </label>
        {value.endKind === 'count' && (
          <label>
            How many times (at most 104)
            <input type="number" min={1} max={104} value={value.count} onChange={(e) => set({ count: e.target.value })} />
          </label>
        )}
      </fieldset>
      <label>
        Create each copy N working days before it&apos;s due (0 to 30)
        <input type="number" min={0} max={30} value={value.leadDays} onChange={(e) => set({ leadDays: e.target.value })} />
      </label>
      <p className="meta" aria-live="polite">
        {read.recurrence ? `Repeats ${describeRule(read.recurrence.rule, read.recurrence.end)}.` : read.error}
      </p>
      <p id={`${id}-warn`} className="field-error" aria-live="polite">{warning ?? ''}</p>
    </div>
  );
}

/** The Work tab's Repeating tasks (D163): each series, its history, and (PM, Deputy, Owner, Sponsor) Change and Stop. */
/**
 * `requests` and `reloadRequests` are the Work tab's own pending changes, passed down so the tab reads them once (U11):
 * this box used to read them again as soon as the board had loaded.
 */
export function RepeatingTasks({ projectId, people, hoursPerDay, focusId, requests, reloadRequests }: {
  projectId: string; people: Person[]; hoursPerDay: number; focusId?: string; requests: RequestView[]; reloadRequests: () => void;
}) {
  const [series, setSeries] = useState<SeriesView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [open, setOpen] = useState<{ id: string; mode: 'change' | 'stop' } | null>(null);
  const loadSeries = useCallback(() => {
    api.get<{ series: SeriesView[] }>(`/projects/${projectId}/series`).then(
      (r) => setSeries(r.series),
      (e: Error) => setError(e.message),
    );
  }, [projectId]);
  // After a change, both the series and the pending changes are read again.
  const load = useCallback(() => {
    loadSeries();
    reloadRequests();
  }, [loadSeries, reloadRequests]);
  useEffect(loadSeries, [loadSeries]);
  // A change to a series approved, rejected or withdrawn anywhere (another box, another person) changes the series: read it
  // again whenever the set of waiting changes to series moves (audit M7), not only after this box's own buttons.
  const waitingKey = seriesWaitingKey(requests);
  const seenKey = useRef<string | null>(null);
  useEffect(() => {
    if (seenKey.current !== null && seenKey.current !== waitingKey) loadSeries();
    seenKey.current = waitingKey;
  }, [waitingKey, loadSeries]);
  useFocusItem(focusId, (series?.length ?? 0) > 0);

  async function propose(id: string, kind: 'amend_series' | 'stop_series', terms: Record<string, unknown>): Promise<boolean> {
    setError(null);
    setNotice(null);
    try {
      await api.post(`/projects/${projectId}/changes`, { kind, targetKind: 'task_series', targetId: id, terms, reason: String(terms.reason ?? '') });
      setNotice('Proposed. It now waits for authorisation.');
      setOpen(null);
      load();
      return true;
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'That did not work. Try again.');
      return false;
    }
  }

  const changed = (message: string) => {
    setNotice(message);
    load();
  };

  return (
    <Box labelledBy="repeating-heading">
      <h2 id="repeating-heading" className="box-title">Repeating tasks</h2>
      {error && <Notice tone="error">{error}</Notice>}
      <StatusRegion>{notice && <Notice tone="success" live={false}>{notice}</Notice>}</StatusRegion>
      {series === null ? (
        <p className="meta">{error ? '' : 'Loading'}</p>
      ) : series.length === 0 ? (
        <Empty>No repeating tasks. Propose one on the Proposals tab with Repeats turned on.</Empty>
      ) : (
        <ul className="plain work-list">
          {series.map((s) => {
            const waiting = requests.filter((r) => r.target.kind === 'task_series' && r.target.id === s.id && r.status === 'pending');
            return (
              <li key={s.id} id={`item-${s.id}`} tabIndex={-1} className="work-item">
                <div>
                  <strong>{s.title}</strong> <span className="tag">{STATUS_WORD[s.status]}</span>
                </div>
                <p className="meta">
                  Repeats {s.describe} · assignee: <PersonName person={s.assignee} />
                  {s.effortHours ? ` · estimate: ${formatEstimate(s.effortHours, hoursPerDay)}` : ''}
                  {` · each copy ${s.leadDays} working ${s.leadDays === 1 ? 'day' : 'days'} before it's due`}
                  {s.nextDue ? ` · next due ${dayLabel(s.nextDue)}` : ''}
                  {` · ${s.copies} ${s.copies === 1 ? 'copy' : 'copies'} made`}
                  {s.status === 'stopped' && s.stopReason ? ` · stopped: ${s.stopReason}` : ''}
                </p>
                {s.description && <p className="task-description">{s.description}</p>}
                <details>
                  <summary>History of {s.title}</summary>
                  <ol className="task-history">
                    {s.history.map((h) => (
                      <li key={h.id}>{formatWhen(h.at)}: {h.note}</li>
                    ))}
                  </ol>
                </details>
                {waiting.map((r: RequestView) => (
                  <ChangeRequestPanel
                    key={`${r.id}:${r.version}`}
                    request={r}
                    current={{ title: s.title, description: s.description, assigneeId: s.assignee.id, names: Object.fromEntries([...people.map((p) => [p.userId, p.displayName]), [s.assignee.id, s.assignee.displayName]]) }}
                    onChanged={changed}
                    projectId={projectId}
                  />
                ))}
                {s.mayChange && open?.id !== s.id && (
                  <div className="decision">
                    <Button type="button" onClick={() => setOpen({ id: s.id, mode: 'change' })}>Change<span className="visually-hidden"> {s.title}</span></Button>
                    <Button type="button" variant="danger" onClick={() => setOpen({ id: s.id, mode: 'stop' })}>Stop<span className="visually-hidden"> {s.title}</span></Button>
                  </div>
                )}
                {open?.id === s.id && open.mode === 'change' && (
                  <ChangeSeriesForm series={s} people={people} hoursPerDay={hoursPerDay} projectId={projectId} onSubmit={(terms) => propose(s.id, 'amend_series', terms)} onCancel={() => setOpen(null)} />
                )}
                {open?.id === s.id && open.mode === 'stop' && <StopSeriesForm title={s.title} onSubmit={(reason) => propose(s.id, 'stop_series', { reason })} onCancel={() => setOpen(null)} />}
              </li>
            );
          })}
        </ul>
      )}
    </Box>
  );
}

/** amend_series: only the parts changed are sent; copies already made are untouched. */
function ChangeSeriesForm({
  series, people, hoursPerDay, projectId, onSubmit, onCancel,
}: {
  series: SeriesView; people: Person[]; hoursPerDay: number; projectId: string; onSubmit: (terms: Record<string, unknown>) => Promise<boolean>; onCancel: () => void;
}) {
  const before: Recurrence = { rule: series.rule, end: series.end, leadDays: series.leadDays };
  const [assignee, setAssignee] = useState(series.assignee.id);
  const [email, setEmail] = useState('');
  const [estimate, setEstimate] = useState(estimateText(series.effortHours));
  const [title, setTitle] = useState(series.title);
  const [description, setDescription] = useState(series.description ?? '');
  const [recurrence, setRecurrence] = useState<RecurrenceForm>(recurrenceForm(before));
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const read = readRecurrenceForm(recurrence);
    if (read.error || !read.recurrence) return setError(read.error);
    const hours = readEstimateBox(estimate, hoursPerDay);
    if (hours.error) return setError(hours.error);
    const terms: Record<string, unknown> = { reason };
    if (assignee !== series.assignee.id) Object.assign(terms, who(assignee, email));
    if (hours.hours !== series.effortHours) terms.effortHours = hours.hours;
    if (title.trim() !== series.title) terms.title = title.trim();
    if ((description.trim() || null) !== series.description) terms.description = description;
    if (!sameRecurrence(read.recurrence, before)) terms.recurrence = read.recurrence;
    await onSubmit(terms);
  }

  return (
    <Box><form className="stack" onSubmit={submit} aria-label={`Change the repeating task ${series.title}`}>
      <p className="meta">The change applies to the copies not yet made; copies already made stay as they are.</p>
      {error && <Notice tone="error">{error}</Notice>}
      <label>
        Wording
        <input required maxLength={2000} value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <DescriptionField value={description} onChange={setDescription} />
      <Assignee label="Assignee" people={people} value={assignee} onChange={setAssignee} email={email} onEmail={setEmail} projectId={projectId} />
      <EstimateField value={estimate} onChange={setEstimate} hoursPerDay={hoursPerDay} />
      <RepeatsFields value={recurrence} onChange={setRecurrence} start={series.firstDue} />
      <label>
        Reason
        <input required value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <div className="row">
        <Button type="submit" variant="main">Propose the change</Button>
        <Button type="button" onClick={onCancel}>Cancel</Button>
      </div>
    </form></Box>
  );
}

/** stop_series: a reason is needed; no more copies are made, those made stay. */
function StopSeriesForm({ title, onSubmit, onCancel }: { title: string; onSubmit: (reason: string) => Promise<boolean>; onCancel: () => void }) {
  const [reason, setReason] = useState('');
  return (
    <form
      className="inline-form"
      aria-label={`Stop the repeating task ${title}`}
      onSubmit={(e) => {
        e.preventDefault();
        void onSubmit(reason);
      }}
    >
      <label>
        Reason for stopping <input required value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <Button type="submit" variant="danger">Propose stopping</Button>
      <Button type="button" onClick={onCancel}>Cancel</Button>
    </form>
  );
}
