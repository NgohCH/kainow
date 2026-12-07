/**
 * Home's charts, the pure part (11a.5 spec section 4): the words of a chart (for its accessible name and its table) and
 * where its marks go at a given width. Chart.tsx only draws this. Every value is written as text on or beside its mark,
 * and a series is named in words wherever its colour shows, so colour is never the only sign.
 */
import type { ChartCell, ChartValue } from './homeValues.ts';

/** "72%", "3", or the cell's own words when it has no value ("Progress not yet measurable"). */
export function cellText(c: Pick<ChartValue, 'unit'>, cell: ChartCell): string {
  if (cell.value === null) return cell.text ?? 'Not available';
  return c.unit === 'percent' ? `${cell.value}%` : String(cell.value);
}

/** A cell's value with its series named when the chart has more than one ("3 Overdue"). */
function seriesText(c: ChartValue, cell: ChartCell, i: number): string {
  const v = cellText(c, cell);
  return c.series.length > 1 && cell.value !== null ? `${v} ${c.series[i]?.label ?? ''}`.trim() : v;
}

/** The chart has nothing to draw: its empty text replaces the marks. */
export const isEmpty = (c: Pick<ChartValue, 'empty'>): boolean => c.empty !== undefined && c.empty !== '';

/** One sentence per row, for the chart's accessible name: "Campus Wi-Fi: 72%. Library move: Progress not yet measurable." */
export function chartText(c: ChartValue): string {
  if (isEmpty(c)) return c.empty as string;
  const rows = c.rows.map((r) => `${r.label}: ${r.cells.map((cell, i) => seriesText(c, cell, i)).join(', ')}.`);
  if (c.more > 0) rows.push(`And ${c.more} more.`);
  return rows.join(' ');
}

/**
 * The same numbers as a table: a column per series and a row per bar. A stack (task states) is turned the other way, a
 * state per row, so its table stays narrow enough for a phone.
 */
export function chartTable(c: ChartValue): { head: string[]; rows: string[][] } {
  if (c.shape === 'stack') {
    return { head: ['State', ...c.rows.map((r) => r.label)], rows: c.series.map((s, i) => [s.label, ...c.rows.map((r) => (r.cells[i] ? cellText(c, r.cells[i]) : ''))]) };
  }
  return {
    head: [c.shape === 'columns' ? 'When' : 'Name', ...c.series.map((s) => s.label)],
    rows: c.rows.map((r) => [r.label, ...r.cells.map((cell) => cellText(c, cell))]),
  };
}

/** The link of each value cell in `chartTable`, laid out the same way. */
export function chartTableLinks(c: ChartValue): (string | null)[][] {
  if (c.shape === 'stack') return c.series.map((_, i) => c.rows.map((r) => r.cells[i]?.link ?? null));
  return c.rows.map((r) => r.cells.map((x) => x.link));
}

/** What following a mark's link does, in words. */
export function linkAction(link: string): string {
  if (/^#\/projects\/[^?/]+$/.test(link)) return 'open the project';
  if (link.startsWith('#/projects') || link.startsWith('#/leadership')) return 'show the projects';
  if (link.startsWith('#/my-tasks')) return 'show these tasks';
  if (link.startsWith('#/analytics')) return 'open Analytics';
  if (link.startsWith('#/needs-you') || link.startsWith('#/reviews')) return 'show them';
  return 'open';
}

/** A mark's own accessible name: "Campus Wi-Fi, 72%, open the project". */
export function markName(c: ChartValue, row: number, cell: number): string {
  const r = c.rows[row];
  const x = r.cells[cell];
  const parts = [r.label, seriesText(c, x, cell)];
  if (x.link) parts.push(linkAction(x.link));
  return parts.join(', ');
}

/**
 * The legend of a chart with several series. A single stacked bar's legend gives each state's count and is where its
 * links are: the words are far bigger targets than a thin segment ("Blocked, 4, show these tasks").
 */
export function legendItems(c: ChartValue): { key: string; label: string; text: string; name: string; link: string | null; tone: ChartValue['series'][number]['tone'] }[] {
  const one = c.shape === 'stack' && c.rows.length === 1 ? c.rows[0] : null;
  return c.series.map((s, i) => {
    const cell = one?.cells[i];
    const value = cell ? cellText(c, cell) : '';
    const link = cell?.link ?? null;
    return {
      key: s.key,
      label: s.label,
      tone: s.tone,
      text: cell ? `${value} ${s.label}` : s.label,
      name: [s.label, ...(cell ? [value] : []), ...(link ? [linkAction(link)] : [])].join(', '),
      link,
    };
  });
}

export type Box = { x: number; y: number; w: number; h: number };
/** A drawn mark (w or h is 0 for a zero or a missing value) and the area its link covers, or null when it has none. */
export type Mark = Box & { row: number; cell: number; hit: Box | null };
export type ChartText = { x: number; y: number; text: string; anchor: 'start' | 'middle' | 'end'; kind: 'label' | 'tick' | 'value' | 'note' };
export type Geometry = { width: number; height: number; layout: 'horizontal' | 'vertical'; marks: Mark[]; texts: ChartText[]; baseline?: number };

/** A safe guess at the width of one character of the 13 px chart text (`--text-small`), so text is never cut by the edge. */
const CHAR = 7;
/** The same for the labels under columns, which are the same 13 px text. */
const TICK_CHAR = 7;
const LABEL = 18;
const ROW_GAP = 10;
const MAX_LINES = 3;
/** The least size of a link target each way (WCAG 2.2, 2.5.8). */
export const TARGET = 24;
/** The least width of a segment with something in it, so a small share still shows. */
const MIN_SEGMENT = 4;

/** The plot's height in pixels: `--chart-height` (14rem) at the usual 16 px root size. The columns are drawn to fill it. */
export const CHART_HEIGHT = 224;

/** Columns for a series of consecutive periods (weeks, months), which the server marks with the shape `columns`; bars otherwise. */
export const chartLayout = (c: Pick<ChartValue, 'shape'>): 'horizontal' | 'vertical' => (c.shape === 'columns' ? 'vertical' : 'horizontal');

/** A week's label cut to where it starts, with the month borrowed from its end: "30 Nov – 6 Dec" is "30 Nov", "7–13 Dec" is "7 Dec". */
export function shortLabel(label: string): string {
  const [a, b] = label.split(/\s*–\s*/);
  if (b === undefined || /[A-Za-z]/.test(a)) return a;
  const month = /[A-Za-z]+/.exec(b)?.[0];
  return month ? `${a} ${month}` : a;
}

const textWidth = (s: string) => s.length * CHAR;
const fit = (s: string, room: number) => {
  const n = Math.floor(room / CHAR);
  return s.length <= n ? s : `${s.slice(0, Math.max(0, n - 1))}…`;
};
const num = (v: number | null) => (v === null || !Number.isFinite(v) ? 0 : Math.max(0, v));
const scaleMax = (c: ChartValue) => (c.unit === 'percent' ? 100 : Math.max(1, ...c.rows.flatMap((r) => r.cells.map((x) => num(x.value)))));

/** A column's label wrapped into at most three lines that fit `room` pixels, or null when it cannot fit. */
export function columnLines(label: string, room: number): string[] | null {
  const textWidth = (s: string) => s.length * TICK_CHAR;
  const lines: string[] = [];
  let line = '';
  for (const word of label.split(' ')) {
    if (textWidth(word) > room) return null;
    const next = line ? `${line} ${word}` : word;
    if (textWidth(next) <= room) line = next;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines.length > MAX_LINES ? null : lines;
}

/** Bars lying down. With one series the label and its value share a line, the bar below; with several, one line per series, each value just past its bar end. */
function horizontal(c: ChartValue, W: number): Geometry {
  const marks: Mark[] = [];
  const texts: ChartText[] = [];
  const max = scaleMax(c);
  const many = c.series.length > 1 && c.shape !== 'columns';
  const bar = many ? 12 : 14;
  // With several series each line gets a full target's height, the bar in its middle.
  const pitch = many ? TARGET : bar + 2;
  const values = c.rows.flatMap((r) => r.cells.map((x, i) => (x.value === null ? '' : seriesText(c, x, i))));
  const room = many ? Math.max(0, W - Math.min(W / 2, Math.max(0, ...values.map(textWidth)) + 8)) : W;
  let y = 0;
  c.rows.forEach((r, ri) => {
    const top = y;
    const first = r.cells[0];
    const inline = !many && first !== undefined && first.value !== null ? seriesText(c, first, 0) : null;
    texts.push({ x: 0, y: y + 13, text: fit(r.label, inline === null ? W : Math.max(0, W - textWidth(inline) - 8)), anchor: 'start', kind: 'label' });
    if (inline !== null) texts.push({ x: W, y: y + 13, text: inline, anchor: 'end', kind: 'value' });
    y += LABEL;
    const cells = c.shape === 'columns' ? r.cells.slice(0, 1) : r.cells;
    cells.forEach((x, ci) => {
      const w = x.value === null ? 0 : (room * Math.min(num(x.value), max)) / max;
      const by = y + (pitch - bar) / 2;
      const hit = { x: 0, y: many ? y : top, w: W, h: many ? pitch : 0 };
      marks.push({ row: ri, cell: ci, x: 0, y: by, w, h: bar, hit });
      if (x.value === null) texts.push({ x: 0, y: by + bar - 2, text: fit(cellText(c, x), W), anchor: 'start', kind: 'note' });
      else if (many) texts.push({ x: w + 6, y: by + bar - 2, text: seriesText(c, x, ci), anchor: 'start', kind: 'value' });
      y += pitch;
    });
    if (!many) for (const m of marks) if (m.row === ri && m.hit) m.hit.h = y - top;
    y += ROW_GAP;
  });
  return { width: W, height: Math.max(1, y), layout: 'horizontal', marks, texts };
}

/** Each value's share of `avail`, a non-zero one at least 4 px, the room for that taken from the bigger ones. */
function segmentWidths(values: number[], total: number, avail: number): number[] {
  if (total <= 0) return values.map(() => 0);
  const raw = values.map((v) => (avail * v) / total);
  const min = Math.min(MIN_SEGMENT, avail / Math.max(1, values.filter((v) => v > 0).length));
  const w = raw.map((x, i) => (values[i] > 0 ? Math.max(min, x) : 0));
  const extra = w.reduce((s, x) => s + x, 0) - avail;
  const spare = w.reduce((s, x) => s + Math.max(0, x - min), 0);
  return extra > 0 && spare > 0 ? w.map((x) => (x > min ? x - (extra * (x - min)) / spare : x)) : w;
}

/** One stacked bar per row; the segments keep a 2 px gap and a zero takes no room. */
function stacked(c: ChartValue, W: number): Geometry {
  const marks: Mark[] = [];
  const texts: ChartText[] = [];
  const bar = 18;
  let y = 0;
  c.rows.forEach((r, ri) => {
    texts.push({ x: 0, y: y + 13, text: fit(r.label, W), anchor: 'start', kind: 'label' });
    y += LABEL;
    const total = r.cells.reduce((s, x) => s + num(x.value), 0);
    const shown = r.cells.filter((x) => num(x.value) > 0).length;
    const avail = Math.max(0, W - 2 * Math.max(0, shown - 1));
    const widths = segmentWidths(r.cells.map((x) => num(x.value)), total, avail);
    let x0 = 0;
    r.cells.forEach((_, ci) => {
      const w = widths[ci];
      // The segments are only a picture: their links are the legend's words.
      marks.push({ row: ri, cell: ci, x: Math.min(x0, W), y, w, h: bar, hit: null });
      if (w > 0) x0 += w + 2;
    });
    y += bar + 4;
    // With one row the legend carries the counts; with several, each bar gets its own line of them.
    if (c.rows.length > 1) {
      texts.push({ x: 0, y: y + 12, text: fit(r.cells.map((x, i) => seriesText(c, x, i)).join(', '), W), anchor: 'start', kind: 'note' });
      y += 16;
    }
    y += ROW_GAP;
  });
  return { width: W, height: Math.max(1, y), layout: 'horizontal', marks, texts };
}

/** The labels under the columns: in full, else cut to their start day, else only every second (third...) one, each with the room it has. */
function columnLabels(c: ChartValue, slot: number): string[][] {
  const rows = c.rows.map((r) => r.label);
  const tries = (labels: string[], step: number) => labels.map((l, i) => (i % step === 0 ? columnLines(l, slot * step - 4) : []));
  const ok = (l: (string[] | null)[]): l is string[][] => l.every((x) => x !== null);
  const full = tries(rows, 1);
  if (ok(full)) return full;
  const short = rows.map(shortLabel);
  for (let step = 1; step <= rows.length; step++) {
    const t = tries(short, step);
    if (ok(t)) return t;
  }
  return rows.map(() => []);
}

/** Columns standing up, each value written above its column and the label wrapped beneath; null when the slots are under a target wide. */
function vertical(c: ChartValue, W: number): Geometry | null {
  const n = c.rows.length;
  if (n === 0) return null;
  const slot = W / n;
  if (slot < TARGET) return null;
  const lines = columnLabels(c, slot);
  const top = 18;
  const depth = Math.max(1, ...lines.map((l) => l.length));
  const plot = Math.max(40, CHART_HEIGHT - top - 6 - depth * 14);
  const height = top + plot + 6 + depth * 14;
  const colW = Math.min(32, slot * 0.6);
  const max = scaleMax(c);
  const marks: Mark[] = [];
  const texts: ChartText[] = [];
  c.rows.forEach((r, ri) => {
    const x = r.cells[0] ?? { value: null, link: null };
    const mid = ri * slot + slot / 2;
    const h = x.value === null ? 0 : (plot * Math.min(num(x.value), max)) / max;
    marks.push({ row: ri, cell: 0, x: mid - colW / 2, y: top + plot - h, w: colW, h, hit: { x: ri * slot, y: 0, w: slot, h: height } });
    texts.push({ x: mid, y: top + plot - h - 4, text: cellText(c, x), anchor: 'middle', kind: x.value === null ? 'note' : 'value' });
    const widest = Math.max(0, ...lines[ri].map((t) => t.length * TICK_CHAR));
    // A label wider than its column keeps inside the chart's edges by starting or ending there.
    const [tx, anchor] = mid - widest / 2 < 0 ? [0, 'start' as const] : mid + widest / 2 > W ? [W, 'end' as const] : [mid, 'middle' as const];
    lines[ri].forEach((t, k) => texts.push({ x: tx, y: top + plot + 6 + (k + 1) * 13, text: t, anchor, kind: 'tick' }));
  });
  return { width: W, height, layout: 'vertical', marks, texts, baseline: top + plot };
}

/** Where the marks and their words go in a chart `width` pixels wide. Sizes are never negative or NaN. */
export function barGeometry(c: ChartValue, width: number): Geometry {
  const W = Number.isFinite(width) ? Math.max(0, width) : 0;
  if (c.shape === 'stack') return stacked(c, W);
  if (chartLayout(c) === 'vertical') return vertical(c, W) ?? horizontal(c, W);
  return horizontal(c, W);
}
