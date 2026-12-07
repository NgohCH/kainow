import { monthLabel, withTodayMarker, type TimelineItem, type TimelineLine } from '../dashboard.ts';

/** "December 2026" for a day written YYYY-MM-DD (or a month, YYYY-MM). */
export function timelineMonth(dateIso: string): string {
  return monthLabel(dateIso.slice(0, 7));
}

export interface TimelineListRow { month: string; item: TimelineItem }

/**
 * The Timeline list's one row set (spec 7.5): every shown line, months in date order, with the Today marker placed by date.
 * A month with no shown line has no rows; the month group is the row's `month` (YYYY-MM).
 */
export function timelineListRows(months: { month: string; lines: TimelineLine[] }[], hiddenKinds: readonly string[], today: string): TimelineListRow[] {
  return withTodayMarker(
    months.map((m) => ({ month: m.month, lines: m.lines.filter((l) => !hiddenKinds.includes(l.kind)) })),
    today,
  ).flatMap((g) => g.items.map((item) => ({ month: g.month, item })));
}
