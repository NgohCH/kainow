/**
 * The Gantt chart's layout (11a.4, D145, spec §5): where each task's approved bar and forecast bar fall, the words each row
 * carries, the arrows between tasks, the month marks, the Today line and the text read instead of the drawing.
 * Positions are in rem from the window's start; the plot is as wide as the zoom says (rem per week).
 */
import { formatEstimate } from '../estimate.ts';
import { dayLabel, type ScheduleReply, type ScheduleRow } from '../dashboard.ts';
import { MILESTONE_PREFIX, milestoneLabel, milestoneText } from '../milestones.ts';
import { TASK_STATUS_LABEL, TASK_STATUS_MEANING } from '../records.ts';
import { MEANINGS, type Meaning } from './meanings.ts';

export type Zoom = 'week' | 'month' | 'quarter';
export const ZOOMS: readonly Zoom[] = ['week', 'month', 'quarter'];
export const ZOOM_LABELS: Record<Zoom, string> = { week: 'Week', month: 'Month', quarter: 'Quarter' };
/** How wide one week is drawn, in rem. */
export const ZOOM_REM: Record<Zoom, number> = { week: 9, month: 2.5, quarter: 0.9 };
/** The height of one line of the drawing (a stage heading or a task), in rem: styles.css .gantt-line agrees. */
export const LINE_REM = 2.6;
/** Where the middle of each bar sits in its line, in rem (styles.css .gantt-bar and .gantt-forecast-bar agree). */
export const APPROVED_MID = 0.75;
export const FORECAST_MID = 1.75;
export const NO_STAGE = 'No stage';

export interface GanttSpan { x: number; width: number }
export interface GanttRow {
  id: string;
  title: string;
  /** 0 for a top-level task, 1 for a subtask whose parent is a row. */
  depth: number;
  assignee: string | null;
  status: { meaning: Meaning; symbol: string; word: string };
  approved: GanttSpan;
  /** Drawn only when the forecast differs from the approved dates of an open task. */
  forecast: GanttSpan | null;
  critical: boolean;
  /** "Forecast: 4 working days late", when a forecast bar is drawn. */
  forecastText: string | null;
  /** "◆ Critical" or "Can slip n working days"; null for a finished task or while critical marks are not shown. */
  slackText: string | null;
  noStartDate: boolean;
  /** "⚠ Starts before Survey ends", "Starts after a cancelled task". */
  warnings: string[];
  /** The titles of the tasks it starts after that are rows. */
  startsAfter: string[];
  /** Everything above, in the order the chart shows it beside the bars. */
  labels: string[];
  /** A milestone: drawn as a diamond on its date, and always named with the word Milestone. */
  milestone: boolean;
  /** '◆ Milestone' on a milestone row, otherwise null. */
  labelPrefix: string | null;
  /** The row's line in the drawing (stage headings take a line each). */
  line: number;
}
export interface GanttGroup { stage: string; line: number; rows: GanttRow[] }
export interface GanttArrow { from: string; to: string; heavy: boolean; x1: number; y1: number; x2: number; y2: number }
export interface GanttLayout {
  from: string;
  to: string;
  widthRem: number;
  lines: number;
  groups: GanttGroup[];
  arrows: GanttArrow[];
  months: { label: string; x: number }[];
  todayX: number;
  summary: string;
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / 86_400_000;
export const daysBetween = (a: string, b: string) => Math.round(dayNumber(b) - dayNumber(a));
export const addDays = (day: string, n: number) => new Date((dayNumber(day) + n) * 86_400_000).toISOString().slice(0, 10);
export const workingDays = (n: number) => `${n} working ${n === 1 ? 'day' : 'days'}`;
const isOpen = (r: ScheduleRow) => r.status !== 'completed' && r.status !== 'cancelled';

/**
 * The slack text for a task: an open task past its due date says how overdue it is (that wins over slack and Critical);
 * otherwise "◆ Critical", "Can slip N working days", or null.
 */
export function slackLabel(r: ScheduleRow, criticalShown: boolean, today: string): string | null {
  // A milestone past its date reads Missed, not Overdue (D159); it has no length to be overdue by.
  if (milestoneLabel(r, today) === 'Missed') return 'Missed';
  if (isOpen(r) && r.dueOn < today) return `Overdue by ${workingDays(Math.max(1, r.overdueDays))}`;
  if (criticalShown && r.critical && isOpen(r)) return '◆ Critical';
  return criticalShown && isOpen(r) && r.slack !== null ? `Can slip ${workingDays(r.slack)}` : null;
}
const startOf = (r: ScheduleRow) => r.plannedStart ?? r.dueOn;

/** Whether an open task's forecast differs from its approved dates (the server's rule for Reschedule). */
const differs = (r: ScheduleRow) => isOpen(r) && (r.forecastFinish !== r.dueOn || startOf(r) !== r.forecastStart);

/** The stage a due date falls in: the period that started on or before it and had not ended by it. */
function stageOf(periods: ScheduleReply['stagePeriods'], day: string): string {
  for (const p of periods) if (p.startedOn <= day && (p.endedOn === null || day < p.endedOn)) return p.stage;
  return NO_STAGE;
}

function statusOf(r: ScheduleRow, today: string): GanttRow['status'] {
  if (milestoneLabel(r, today) === 'Missed') return { meaning: 'overdue', symbol: MEANINGS.overdue.symbol, word: 'Missed' };
  if (r.status === 'completed') {
    return { meaning: 'ok', symbol: MEANINGS.ok.symbol, word: r.completedOn ? `Completed ${dayLabel(r.completedOn)}` : TASK_STATUS_LABEL.completed };
  }
  if (isOpen(r) && r.dueOn < today) return { meaning: 'overdue', symbol: MEANINGS.overdue.symbol, word: MEANINGS.overdue.word };
  const meaning = TASK_STATUS_MEANING[r.status];
  return { meaning, symbol: MEANINGS[meaning].symbol, word: TASK_STATUS_LABEL[r.status] };
}

/** Month marks as in D132: the first of each month in the window, the first and each January with its year. */
export function monthMarks(from: string, to: string, x: (day: string) => number): { label: string; x: number }[] {
  const months: { label: string; x: number }[] = [];
  let [y, m] = from.split('-').map(Number);
  if (!from.endsWith('-01')) [y, m] = m === 12 ? [y + 1, 1] : [y, m + 1];
  for (let day = `${y}-${String(m).padStart(2, '0')}-01`; day <= to; ) {
    months.push({ label: months.length === 0 || m === 1 ? `${SHORT_MONTHS[m - 1]} ${y}` : SHORT_MONTHS[m - 1], x: x(day) });
    [y, m] = m === 12 ? [y + 1, 1] : [y, m + 1];
    day = `${y}-${String(m).padStart(2, '0')}-01`;
  }
  return months;
}

export function ganttLayout(reply: ScheduleReply, zoom: Zoom, hoursPerDay = 8): GanttLayout {
  const { today, rows, criticalShown } = reply;
  const perDay = ZOOM_REM[zoom] / 7;
  const byId = new Map(rows.map((r) => [r.id, r]));

  // The window: the earliest start or today, less a week, to the latest finish (or due date, or today) plus two weeks.
  let first = today;
  let last = today;
  for (const r of rows) {
    const s = startOf(r) < r.forecastStart ? startOf(r) : r.forecastStart;
    if (s < first) first = s;
    for (const d of [r.dueOn, r.forecastFinish]) if (d > last) last = d;
  }
  const from = addDays(first, -7);
  const to = addDays(last, 14);
  const x = (day: string) => daysBetween(from, day) * perDay;
  const span = (a: string, b: string): GanttSpan => ({ x: x(a), width: (daysBetween(a, b) + 1) * perDay });

  // Subtasks sit under their parent; a row whose parent is not a row is top level.
  const children = new Map<string, ScheduleRow[]>();
  const tops: ScheduleRow[] = [];
  for (const r of rows) {
    if (r.parentId !== null && byId.has(r.parentId) && r.parentId !== r.id) {
      const list = children.get(r.parentId) ?? [];
      list.push(r);
      children.set(r.parentId, list);
    } else tops.push(r);
  }
  const order = (a: ScheduleRow, b: ScheduleRow) =>
    a.forecastStart < b.forecastStart ? -1 : a.forecastStart > b.forecastStart ? 1 : a.title.localeCompare(b.title) || (a.id < b.id ? -1 : 1);

  // Stages in the order they started; "No stage" last.
  const stageOrder = [...new Set([...reply.stagePeriods].sort((a, b) => (a.startedOn < b.startedOn ? -1 : 1)).map((p) => p.stage))];
  const grouped = new Map<string, ScheduleRow[]>();
  for (const r of tops) {
    const stage = stageOf(reply.stagePeriods, r.dueOn);
    const list = grouped.get(stage) ?? [];
    list.push(r);
    grouped.set(stage, list);
  }
  const stages = [...stageOrder.filter((s) => grouped.has(s)), ...(grouped.has(NO_STAGE) ? [NO_STAGE] : [])];

  const titleOf = (id: string) => byId.get(id)?.title ?? null;
  const warningTexts: string[] = [];
  const built = new Map<string, GanttRow>();
  let line = 0;

  const build = (r: ScheduleRow, depth: number): GanttRow => {
    const approved = span(startOf(r), r.dueOn);
    const forecast = differs(r) ? span(r.forecastStart, r.forecastFinish) : null;
    const critical = criticalShown && r.critical && isOpen(r);
    const forecastText = !forecast
      ? null
      : r.lateDays > 0 ? `Forecast: ${workingDays(r.lateDays)} late` : `Forecast: ${dayLabel(r.forecastStart)} to ${dayLabel(r.forecastFinish)}`;
    const slackText = slackLabel(r, criticalShown, today);
    const warnings: string[] = [];
    for (const w of r.warnings) {
      const t = titleOf(w.afterId);
      warnings.push(t === null ? '⚠ Starts before a task you cannot see ends' : `⚠ Starts before ${t} ends`);
      warningTexts.push(t === null ? `${r.title} starts before a task you cannot see ends` : `${r.title} starts before ${t} ends`);
    }
    if (r.startsAfter.some((s) => s.state === 'cancelled')) warnings.push('Starts after a cancelled task');
    const startsAfter = r.startsAfter.flatMap((s) => (s.id !== r.id && byId.has(s.id) ? [byId.get(s.id)!.title] : []));
    const missed = milestoneLabel(r, today);
    const labels = (missed
      ? [milestoneText(r.title, r.dueOn), ...warnings] // 'Missed' is the status word, said once
      : [r.isMilestone ? milestoneText(r.title, r.dueOn) : null, forecastText, slackText, r.noStartDate && !r.isMilestone ? 'No start date' : null, r.effortHours ? `Estimate: ${formatEstimate(r.effortHours, hoursPerDay)}` : null, ...warnings]
    ).filter((l): l is string => l !== null);
    return {
      id: r.id, title: r.title, depth, assignee: r.assignee?.name ?? null, status: statusOf(r, today), approved, forecast: missed ? null : forecast, critical,
      forecastText: missed ? null : forecastText, slackText: missed ?? slackText, noStartDate: r.noStartDate, warnings, startsAfter, labels,
      milestone: r.isMilestone, labelPrefix: r.isMilestone ? MILESTONE_PREFIX : null, line: 0,
    };
  };

  const groups: GanttGroup[] = stages.map((stage) => {
    const g: GanttGroup = { stage, line: line++, rows: [] };
    const visit = (r: ScheduleRow, depth: number) => {
      if (built.has(r.id)) return;
      const b = build(r, depth);
      b.line = line++;
      built.set(r.id, b);
      g.rows.push(b);
      for (const c of (children.get(r.id) ?? []).sort(order)) visit(c, depth + 1);
    };
    for (const r of grouped.get(stage)!.sort(order)) visit(r, 0);
    return g;
  });

  // Arrows: from the end of each task's drawn bar (its forecast when shown) to the start of each task that starts after it.
  const drawn = (b: GanttRow) => b.forecast ?? b.approved;
  const mid = (b: GanttRow) => b.line * LINE_REM + (b.forecast ? FORECAST_MID : APPROVED_MID);
  const arrows: GanttArrow[] = [];
  for (const r of rows) {
    const to = built.get(r.id);
    if (!to) continue;
    for (const s of r.startsAfter) {
      const fromRow = built.get(s.id);
      if (!fromRow || s.id === r.id) continue;
      const a = drawn(fromRow);
      arrows.push({ from: s.id, to: r.id, heavy: fromRow.critical && to.critical, x1: a.x + a.width, y1: mid(fromRow), x2: drawn(to).x, y2: mid(to) });
    }
  }

  const months = monthMarks(from, to, x);

  return {
    from,
    to,
    widthRem: daysBetween(from, to) * perDay,
    lines: line,
    groups,
    arrows,
    months,
    todayX: x(today),
    summary: summaryOf(reply, built, warningTexts),
  };
}

/** The text read instead of the drawing: the forecast finish, the number late, the critical tasks and any warnings. */
function summaryOf(reply: ScheduleReply, built: Map<string, GanttRow>, warnings: string[]): string {
  if (reply.rows.length === 0) return 'No tasks to show yet.';
  const out: string[] = [];
  if (reply.forecastFinish) {
    out.push(`Forecast finish ${dayLabel(reply.forecastFinish)}${reply.plannedEnd ? `, planned end ${dayLabel(reply.plannedEnd)}` : ''}.`);
  } else if (reply.plannedEnd) out.push(`Planned end ${dayLabel(reply.plannedEnd)}.`);
  const late = reply.summary.lateCount;
  out.push(late === 0 ? 'No tasks late.' : `${late} ${late === 1 ? 'task' : 'tasks'} late.`);
  if (reply.criticalShown) {
    const critical = [...built.values()].filter((b) => b.critical).map((b) => b.title);
    if (critical.length > 0) out.push(`Critical ${critical.length === 1 ? 'task' : 'tasks'}: ${critical.join(', ')}.`);
  }
  if (warnings.length > 0) out.push(`${warnings.length} ${warnings.length === 1 ? 'warning' : 'warnings'}: ${warnings.join('; ')}.`);
  return out.join(' ');
}
