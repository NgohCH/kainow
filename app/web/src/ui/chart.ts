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

/** One sentence per row, for the chart's accessible name: "Campus Wi-Fi: 72%. Library move: Progress not yet measurable." */
export function chartText(c: ChartValue): string {
  if (c.empty) return c.empty;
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

export type Box = { x: number; y: number; w: number; h: number };
/** A drawn mark (w or h is 0 for a zero or a missing value) and the area its link covers. */
export type Mark = Box & { row: number; cell: number; hit: Box };
export type ChartText = { x: number; y: number; text: string; anchor: 'start' | 'middle' | 'end'; kind: 'label' | 'tick' | 'value' | 'note' };
export type Geometry = { width: number; height: number; layout: 'horizontal' | 'vertical'; marks: Mark[]; texts: ChartText[]; baseline?: number };

/** A safe guess at the width of one character of the 12 to 13 px chart text, so text is never cut by the edge. */
const CHAR = 7;
/** The same for the 12 px labels under columns. */
const TICK_CHAR = 6.5;
const LABEL = 18;
const ROW_GAP = 10;
const MAX_LINES = 3;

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

/** Bars lying down, one line per series, each value written just past its bar end. */
function horizontal(c: ChartValue, W: number): Geometry {
  const marks: Mark[] = [];
  const texts: ChartText[] = [];
  const max = scaleMax(c);
  const many = c.series.length > 1;
  const bar = many ? 12 : 14;
  const values = c.rows.flatMap((r) => r.cells.map((x, i) => (x.value === null ? '' : seriesText(c, x, i))));
  const room = Math.max(0, W - Math.min(W / 2, Math.max(0, ...values.map(textWidth)) + 8));
  let y = 0;
  c.rows.forEach((r, ri) => {
    const top = y;
    texts.push({ x: 0, y: y + 13, text: fit(r.label, W), anchor: 'start', kind: 'label' });
    y += LABEL;
    const cells = c.shape === 'columns' ? r.cells.slice(0, 1) : r.cells;
    cells.forEach((x, ci) => {
      const w = x.value === null ? 0 : (room * Math.min(num(x.value), max)) / max;
      const hit = { x: 0, y: many ? y - 1 : top, w: W, h: many ? bar + 2 : 0 };
      marks.push({ row: ri, cell: ci, x: 0, y, w, h: bar, hit });
      if (x.value === null) texts.push({ x: 0, y: y + bar - 2, text: fit(cellText(c, x), W), anchor: 'start', kind: 'note' });
      else texts.push({ x: w + 6, y: y + bar - 2, text: seriesText(c, x, ci), anchor: 'start', kind: 'value' });
      y += bar + 2;
    });
    if (!many) for (const m of marks) if (m.row === ri) m.hit.h = y - top;
    y += ROW_GAP;
  });
  return { width: W, height: Math.max(1, y), layout: 'horizontal', marks, texts };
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
    let x0 = 0;
    r.cells.forEach((x, ci) => {
      const v = num(x.value);
      const w = total > 0 ? (avail * v) / total : 0;
      const box = { x: Math.min(x0, W), y, w, h: bar };
      marks.push({ row: ri, cell: ci, ...box, hit: { ...box } });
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

/** Columns standing up, each value written above its column and the label wrapped beneath; null when a label cannot fit. */
function vertical(c: ChartValue, W: number): Geometry | null {
  const n = c.rows.length;
  if (n === 0) return null;
  const slot = W / n;
  const lines = c.rows.map((r) => columnLines(r.label, slot - 4));
  if (lines.some((l) => l === null)) return null;
  const top = 18;
  const plot = 120;
  const depth = Math.max(...lines.map((l) => l!.length));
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
    lines[ri]!.forEach((t, k) => texts.push({ x: mid, y: top + plot + 6 + (k + 1) * 13, text: t, anchor: 'middle', kind: 'tick' }));
  });
  return { width: W, height, layout: 'vertical', marks, texts, baseline: top + plot };
}

/** Where the marks and their words go in a chart `width` pixels wide. Sizes are never negative or NaN. */
export function barGeometry(c: ChartValue, width: number): Geometry {
  const W = Number.isFinite(width) ? Math.max(0, width) : 0;
  if (c.shape === 'stack') return stacked(c, W);
  if (c.shape === 'columns') return vertical(c, W) ?? horizontal(c, W);
  return horizontal(c, W);
}
