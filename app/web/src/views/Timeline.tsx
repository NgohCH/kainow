import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api } from '../api.ts';
import {
  type ProjectTimeline,
  type ScheduleReply,
  type TimelineLine,
  TIMELINE_KIND_LABELS,
  dayLabel,
  updatedLabel,
} from '../dashboard.ts';
import { setHidden, shownViews, type Prefs, type TimelineKind, type Views } from '../prefs.ts';
import { taskHref } from '../taskPage.ts';
import { DataTable, type Column } from '../ui/DataTable.tsx';
import { MILESTONE_PREFIX } from '../milestones.ts';
import { TimelineBars } from '../ui/TimelineBars.tsx';
import { barsLayout } from '../ui/timelineBars.ts';
import { timelineListRows, timelineMonth, type TimelineListRow } from '../ui/timelineList.ts';
import { leaveGuard } from '../ui/leaveGuard.ts';
import { Gantt } from './Gantt.tsx';
import { ParentGantt } from './ParentGantt.tsx';
import { Reschedule } from './Reschedule.tsx';
import { ScheduleList } from './ScheduleList.tsx';
import { PANEL_UNSAVED, TaskPanel } from './TaskPanel.tsx';
import type { TaskDetailProps } from './TaskDetailParts.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';

const KINDS = Object.keys(TIMELINE_KIND_LABELS) as TimelineKind[];

type TaskDetail = { done: number; tasks: { id: string; title: string; status: string; isMilestone?: boolean }[] };
type RiskDetail = { risks: { id: string; description: string; severity: string }[] };

/** What one dated line records. A due-date or risk-review line opens to list its items. */
function LineWhat({ line, projectId }: { line: TimelineLine; projectId: string }) {
  const [open, setOpen] = useState(false);
  const detail = line.detail as (Partial<TaskDetail> & Partial<RiskDetail> & { durationDays?: number }) | undefined;
  const items =
    line.kind === 'tasks_due'
      ? (detail?.tasks ?? []).map((t) => ({ id: t.id, text: `${t.isMilestone ? `${MILESTONE_PREFIX} · ` : ''}${t.title} (${t.status.replace(/_/g, ' ')})`, href: taskHref(projectId, t.id) }))
      : line.kind === 'risk_review'
        ? (detail?.risks ?? []).map((r) => ({ id: r.id, text: `${r.severity}: ${r.description}`, href: null as string | null }))
        : [];
  const done = line.kind === 'tasks_due' && typeof detail?.done === 'number' && detail.done > 0 ? `${detail.done} done` : null;
  return (
    <>
      {items.length > 0 ? (
        <Button type="button" variant="quiet" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {line.label}
        </Button>
      ) : line.kind === 'resource_needed_by' ? (
        <a href={`#/projects/${projectId}/resources`}>{line.label}</a>
      ) : (
        line.label
      )}
      {typeof detail?.durationDays === 'number' && <span className="meta"> ({detail.durationDays} {detail.durationDays === 1 ? 'day' : 'days'})</span>}
      {done && <span className="meta"> ({done})</span>}
      {open && (
        <ul className="plain">
          {items.map((i) => (
            <li key={i.id}>{i.href ? <a href={i.href}>{i.text}</a> : i.text}</li>
          ))}
        </ul>
      )}
    </>
  );
}

type TimelineView = Views['timeline'];
const TIMELINE_VIEWS: readonly TimelineView[] = ['gantt', 'bars', 'list'];
const VIEW_LABELS: Record<TimelineView, string> = { gantt: 'Gantt', bars: 'Bars', list: 'List' };

/**
 * The Timeline tab: Gantt (the chart, 11a.4), Bars (the D132 bars and the month-by-month list) or List (the chart's full
 * table), the choice saved per person (C116). On a parent project, Gantt and List show one summary row per sub-project.
 */
export function Timeline({
  projectId, prefs, ready, failed = false, onChange, isParent = false, mayReschedule = false, panel,
}: {
  projectId: string; prefs: Prefs; ready: boolean; failed?: boolean; onChange: (next: Prefs) => Promise<void>;
  isParent?: boolean;
  /** On a parent, whether Reschedule may be offered (its PM, Deputy, Owner or Sponsor on an Active parent); the server decides. */
  mayReschedule?: boolean;
  /** What the side panel needs; without it, a task's name opens its page. */
  panel?: Omit<TaskDetailProps, 'projectId'>;
}) {
  // When preferences failed to load, this visit's own choice (not saved), so every view stays reachable.
  const [localViews, setLocalViews] = useState<Partial<Views>>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [panelTyped, setPanelTyped] = useState(false);
  const views = shownViews(prefs, ready, localViews);
  const view: TimelineView = views.timeline;
  const mayDropPanel = () => !panelTyped || leaveGuard.mayDiscard(PANEL_UNSAVED);
  const choose = (next: TimelineView) => {
    if (selected && !mayDropPanel()) return;
    setSelected(null);
    setPanelTyped(false);
    setSaveError(null);
    if (!ready) {
      setLocalViews((v) => ({ ...v, timeline: next }));
      return;
    }
    void onChange({ ...prefs, views: { ...views, timeline: next } }).catch(() => setSaveError('Your choice of view could not be saved. Try again.'));
  };
  return (
    <section aria-labelledby="timeline-heading" className="timeline">
      <h2 id="timeline-heading">Timeline</h2>
      <div className="table-filters work-view">
        <label>
          View
          <select value={view} disabled={!ready && !failed} onChange={(e) => choose(TIMELINE_VIEWS.find((v) => v === e.target.value) ?? 'gantt')}>
            {TIMELINE_VIEWS.map((v) => <option key={v} value={v}>{VIEW_LABELS[v]}</option>)}
          </select>
        </label>
      </div>
      {saveError && <Notice tone="error">{saveError}</Notice>}
      {view === 'bars' ? (
        <TimelineDates projectId={projectId} prefs={prefs} ready={ready} onChange={onChange} />
      ) : isParent ? (
        <ParentGantt projectId={projectId} view={view} mayReschedule={mayReschedule} />
      ) : (
        <Schedule
          projectId={projectId}
          view={view}
          panel={panel}
          selected={selected}
          setSelected={setSelected}
          mayDropPanel={mayDropPanel}
          setPanelTyped={setPanelTyped}
        />
      )}
    </section>
  );
}

/** The Gantt or List view: the schedule, with the side panel beside it (below it on narrow screens), as on the Work board. */
function Schedule({
  projectId, view, panel, selected, setSelected, mayDropPanel, setPanelTyped,
}: {
  projectId: string; view: 'gantt' | 'list'; panel?: Omit<TaskDetailProps, 'projectId'>;
  selected: string | null; setSelected: (id: string | null) => void; mayDropPanel: () => boolean; setPanelTyped: (typed: boolean) => void;
}) {
  const [reply, setReply] = useState<ScheduleReply | null>(null);
  const [error, setError] = useState<string | null>(null);
  // How many hours a day is, for the estimate in a row's label; 8 until it is read.
  const [hoursPerDay, setHoursPerDay] = useState(8);
  useEffect(() => {
    let stale = false;
    api.get<{ hoursPerDay: number }>(`/projects/${projectId}/task-summary`).then((r) => !stale && setHoursPerDay(r.hoursPerDay), () => undefined);
    return () => {
      stale = true;
    };
  }, [projectId]);
  // Replies in the order their reads were made: a read overtaken by a newer one is dropped.
  const read = useRef(0);
  const load = useCallback(() => {
    const mine = ++read.current;
    api.get<ScheduleReply>(`/projects/${projectId}/schedule`).then(
      (r) => {
        if (mine !== read.current) return;
        setReply(r);
        setError(null);
      },
      (e: Error) => {
        if (mine === read.current) setError(e.message);
      },
    );
  }, [projectId]);
  useEffect(() => {
    setReply(null);
    load();
    return () => {
      read.current += 1;
    };
  }, [load]);
  // Focus goes back to the task's name when its panel closes.
  const returnTo = useRef<string | null>(null);
  useEffect(() => {
    if (selected !== null || returnTo.current === null) return;
    const id = returnTo.current;
    returnTo.current = null;
    document.querySelector<HTMLElement>(`[data-schedule-task="${CSS.escape(id)}"]`)?.focus();
  }, [selected]);
  // One reload for the whole screen (M8): a change in the panel reads the schedule and the Reschedule box's waiting
  // changes again; a change in the Reschedule box reads the schedule and the open task again.
  const [rescheduleKey, setRescheduleKey] = useState(0);
  const [panelKey, setPanelKey] = useState(0);
  const changed = useCallback(() => {
    load();
    setRescheduleKey((k) => k + 1);
  }, [load]);
  const rescheduled = useCallback(() => {
    load();
    setPanelKey((k) => k + 1);
  }, [load]);

  if (error) return <Notice tone="error">{error}</Notice>;
  if (!reply) return <p className="loading">Loading the schedule</p>;
  // A reply of another shape (a parent's summary rows): nothing to draw here.
  if (!Array.isArray(reply.rows) || typeof reply.criticalShown !== 'boolean') return <p className="meta">The schedule is not available here.</p>;

  const close = () => {
    returnTo.current = selected;
    setPanelTyped(false);
    setSelected(null);
  };
  const open = (id: string) => {
    if (!panel) {
      location.hash = taskHref(projectId, id);
      return;
    }
    if (selected === id) {
      if (mayDropPanel()) close();
      return;
    }
    if (!mayDropPanel()) return;
    setPanelTyped(false);
    setSelected(id);
  };
  return (
    <div className={`work-board${selected ? ' has-panel' : ''}`}>
      <div className="work-board-main">
        <Reschedule
          projectId={projectId}
          parent={false}
          mayReschedule={reply.mayReschedule}
          count={reply.rescheduleCount}
          titles={new Map(reply.rows.map((r) => [r.id, r.title]))}
          onChanged={rescheduled}
          reloadKey={rescheduleKey}
        />
        {view === 'gantt' ? <Gantt reply={reply} openId={selected} onOpen={open} hoursPerDay={hoursPerDay} /> : <ScheduleList reply={reply} openId={selected} onOpen={open} />}
      </div>
      {selected && panel && (
        <TaskPanel key={selected} projectId={projectId} taskId={selected} {...panel} onClose={close} onChanged={changed} onTyped={setPanelTyped} reloadKey={panelKey} />
      )}
    </div>
  );
}

/** Bars (D132, spec 5.2): recorded dates grouped by month, a Today marker, and kind toggles saved as a preference. */
function TimelineDates({ projectId, prefs, ready, onChange }: { projectId: string; prefs: Prefs; ready: boolean; onChange: (next: Prefs) => Promise<void> }) {
  const [t, setT] = useState<ProjectTimeline | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  useEffect(() => {
    let stale = false;
    setT(null);
    setError(null);
    api.get<ProjectTimeline>(`/projects/${projectId}/timeline`).then(
      (r) => !stale && setT(r),
      (e: Error) => !stale && setError(e.message),
    );
    return () => {
      stale = true;
    };
  }, [projectId]);

  const hidden = prefs.timeline.hiddenKinds;
  async function toggle(kind: TimelineKind, show: boolean) {
    setSaveError(null);
    try {
      await onChange({ ...prefs, timeline: { hiddenKinds: setHidden(hidden, kind, !show, []) } });
    } catch (e) {
      setSaveError(e instanceof ApiError ? e.message : 'Could not save that choice. Try again.');
    }
  }

  if (error) return <Notice tone="error">{error}</Notice>;
  if (!t) return <p className="loading">Loading timeline</p>;
  const rows = timelineListRows(t.months, hidden, t.today);
  const keys = new Map(rows.map((r, n) => [r, r.item.today ? `today-${n}` : `${r.item.line.day}-${r.item.line.kind}-${r.item.line.label}-${n}`]));

  const columns: Column<TimelineListRow>[] = [
    {
      key: 'day',
      header: 'Date',
      width: '9rem',
      cell: ({ item: i }) => (i.today ? <span className="timeline-today">Today, {dayLabel(t.today)}</span> : dayLabel(i.line.day)),
    },
    { key: 'kind', header: 'Kind', width: '11rem', cell: ({ item: i }) => (i.today ? '' : TIMELINE_KIND_LABELS[i.line.kind]) },
    { key: 'what', header: 'What', wide: true, cell: ({ item: i }) => (i.today ? <span className="meta">Earlier dates are above, later ones below.</span> : <LineWhat line={i.line} projectId={projectId} />) },
  ];

  return (
    <>
      <p className="meta">
        Recorded dates from {dayLabel(t.range.from)} to {dayLabel(t.range.to)}. {updatedLabel(t.computedAt)}
      </p>
      <fieldset className="timeline-kinds" disabled={!ready}>
        <legend>Show</legend>
        {KINDS.map((k) => (
          <label key={k} className="check">
            <input type="checkbox" checked={!hidden.includes(k)} onChange={(e) => toggle(k, e.target.checked)} />
            {TIMELINE_KIND_LABELS[k]}
          </label>
        ))}
      </fieldset>
      {saveError && <Notice tone="error">{saveError}</Notice>}
      {/* A response without the periods: leave the bars out rather than say there are none. */}
      {t.stagePeriods && <TimelineBars
        layout={barsLayout({ from: t.range.from, to: t.range.to, today: t.today, periods: t.stagePeriods, lines: t.months.flatMap((m) => m.lines), hiddenKinds: hidden })}
      />}
      <DataTable
        caption="Dates"
        captionHidden
        columns={columns}
        rows={rows}
        rowKey={(r) => keys.get(r) ?? ''}
        groupBy={{ key: (r) => r.month, label: timelineMonth }}
        empty="Nothing recorded yet."
      />
    </>
  );
}
