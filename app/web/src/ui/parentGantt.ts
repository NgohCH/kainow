/**
 * The parent project's Gantt (11a.4, spec §9): one summary row per sub-project with a bar from its earliest start to its
 * latest due date, a dotted forecast bar when it finishes later, % done, the forecast in words and "◆ Finishes last".
 * Positions are in rem from the window's start, at the chart's month zoom; the text summary is read instead of the drawing.
 */
import { dayLabel, type ParentScheduleReply, type ParentScheduleRow, type SubProjectScheduleReply } from '../dashboard.ts';
import { plural } from '../format.ts';
import { type GanttSpan, ZOOM_REM, addDays, daysBetween, monthMarks, workingDays } from './ganttLayout.ts';

export interface ParentGanttRow {
  id: string;
  name: string;
  status: ParentScheduleRow['status'];
  /** Null when the sub-project has no dated task. */
  bar: GanttSpan | null;
  /** Drawn only when the forecast finish is after its latest due date. */
  forecast: GanttSpan | null;
  finishesLast: boolean;
  labels: string[];
}
export interface ParentGanttLayout {
  widthRem: number;
  rows: ParentGanttRow[];
  months: { label: string; x: number }[];
  todayX: number;
  plannedEndX: number | null;
  summary: string;
  /** Where a span of days falls (an expanded row's shared items are drawn with it). */
  span: (from: string, to: string) => GanttSpan;
}

const PER_DAY = ZOOM_REM.month / 7;

export function parentGanttLayout(reply: ParentScheduleReply): ParentGanttLayout {
  let first = reply.today;
  let last = reply.today;
  for (const r of reply.rows) {
    if (r.earliestStart && r.earliestStart < first) first = r.earliestStart;
    for (const d of [r.latestDue, r.forecastFinish]) if (d && d > last) last = d;
  }
  if (reply.plannedEnd && reply.plannedEnd > last) last = reply.plannedEnd;
  const from = addDays(first, -7);
  const to = addDays(last, 14);
  const x = (day: string) => daysBetween(from, day) * PER_DAY;
  const span = (a: string, b: string): GanttSpan => ({ x: x(a), width: (daysBetween(a, b) + 1) * PER_DAY });

  const rows = reply.rows.map((r): ParentGanttRow => {
    const start = r.earliestStart ?? r.latestDue;
    const bar = start && r.latestDue ? span(start, r.latestDue) : null;
    const forecast = start && r.forecastFinish && r.latestDue && r.forecastFinish > r.latestDue ? span(start, r.forecastFinish) : null;
    const labels = [
      `${r.percentDone}% done`,
      r.forecastFinish ? `Forecast finish ${dayLabel(r.forecastFinish)}` : 'No forecast',
      ...(r.lateDays > 0 ? [`Forecast: ${workingDays(r.lateDays)} late`] : []),
      ...(r.finishesLast ? ['◆ Finishes last'] : []),
    ];
    return { id: r.id, name: r.name, status: r.status, bar, forecast, finishesLast: r.finishesLast, labels };
  });

  return {
    widthRem: daysBetween(from, to) * PER_DAY,
    rows,
    months: monthMarks(from, to, x),
    todayX: x(reply.today),
    plannedEndX: reply.plannedEnd ? x(reply.plannedEnd) : null,
    summary: summaryOf(reply),
    span,
  };
}

/** The forecast and planned end, what the page shows, which sub-projects are forecast late and which finish last. */
function summaryOf(reply: ParentScheduleReply): string {
  if (reply.rows.length === 0) return 'No sub-projects to show.';
  const out: string[] = [];
  if (reply.forecastFinish) out.push(`Forecast finish ${dayLabel(reply.forecastFinish)}${reply.plannedEnd ? `, planned end ${dayLabel(reply.plannedEnd)}` : ''}.`);
  else if (reply.plannedEnd) out.push(`Planned end ${dayLabel(reply.plannedEnd)}.`);
  out.push(`Showing ${reply.rows.length} of ${plural(reply.total, 'sub-project')}, page ${reply.page} of ${reply.pages}.`);
  const late = reply.rows.filter((r) => r.lateDays > 0).map((r) => r.name);
  if (late.length > 0) out.push(`${late.length} forecast late: ${late.join(', ')}.`);
  const lastOnes = reply.rows.filter((r) => r.finishesLast).map((r) => r.name);
  if (lastOnes.length > 0) out.push(`Finishes last: ${lastOnes.join(', ')}.`);
  return out.join(' ');
}

type SharedLine = SubProjectScheduleReply['sharedItems'][number];

/** One shared item of an expanded row, in words: its dates, its forecast and whether the copy keeps its own dates. */
export function sharedItemText(i: SharedLine): string {
  const dates = i.plannedStart ? `${dayLabel(i.plannedStart)} to ${dayLabel(i.dueOn)}` : `due ${dayLabel(i.dueOn)}`;
  const forecast = i.forecastFinish ? `forecast ${dayLabel(i.forecastFinish)}${i.lateDays > 0 ? ` (${workingDays(i.lateDays)} late)` : ''}` : 'no forecast';
  return `${i.title}: ${dates}, ${forecast}${i.ownDates ? ', own dates' : ''}`;
}

/** "5 local items (2 late)": a sub-project's own items are counted, never listed. */
export const localText = (count: number, late: number): string => `${plural(count, 'local item')} (${late} late)`;
