/**
 * D183: the geometry and words of one Analytics trend drawn as a line over the weeks. Kept apart from the component so
 * the numbers can be tested without a browser.
 */

export interface TrendPoint {
  label: string;
  value: number | null;
}

/** The smallest of 1, 2, 5, 10, 20, 50 ... that is at least the largest value, so the scale reads in round numbers. */
export function niceMax(max: number): number {
  if (!(max > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(max));
  for (const m of [1, 2, 5, 10]) if (m * p >= max) return m * p;
  return 10 * p;
}

/** The headline above the line: the total over the period and the latest week, in words. */
export function trendSummary(points: readonly TrendPoint[]): { total: number; latest: number | null; weeks: number; text: string } {
  const known = points.filter((p) => p.value !== null) as { label: string; value: number }[];
  const total = known.reduce((s, p) => s + p.value, 0);
  const last = points.length > 0 ? points[points.length - 1] : undefined;
  const latest = last?.value ?? null;
  const weeks = points.length;
  const span = `${weeks} ${weeks === 1 ? 'week' : 'weeks'}`;
  const text = latest === null ? `${total} in ${span}` : `${total} in ${span}, ${latest} in the latest week`;
  return { total, latest, weeks, text };
}

export interface TrendGeometry {
  width: number;
  height: number;
  /** The left edge of the plot, after the scale's numbers. */
  left: number;
  top: number;
  bottom: number;
  max: number;
  /** Horizontal guide lines with their numbers: 0, half way and the top of the scale. */
  ticks: { y: number; text: string }[];
  /** Each week's point; a week with no figure has no point and breaks the line. */
  points: { x: number; y: number | null; label: string; value: number | null }[];
  /** The line, one path piece per run of weeks with figures. */
  line: string;
  /** The shaded area under the line, closed down to zero. */
  area: string;
  /** The week names written under the plot: the first, the last and, when there is room, one in the middle. */
  labels: { x: number; text: string; anchor: 'start' | 'middle' | 'end' }[];
}

const PAD_TOP = 8;
const LABEL_SPACE = 22;
const SCALE_SPACE = 28;

function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

export function trendGeometry(points: readonly TrendPoint[], width: number, height: number): TrendGeometry {
  const left = SCALE_SPACE;
  const right = Math.max(left + 1, width - 4);
  const top = PAD_TOP;
  const bottom = Math.max(top + 1, height - LABEL_SPACE);
  const max = niceMax(Math.max(0, ...points.map((p) => p.value ?? 0)));
  const yOf = (v: number) => bottom - (v / max) * (bottom - top);
  const n = points.length;
  const xOf = (i: number) => (n <= 1 ? (left + right) / 2 : left + (i * (right - left)) / (n - 1));
  const pts = points.map((p, i) => ({ x: xOf(i), y: p.value === null ? null : yOf(p.value), label: p.label, value: p.value }));

  const runs: { x: number; y: number }[][] = [];
  let run: { x: number; y: number }[] = [];
  for (const p of pts) {
    if (p.y === null) {
      if (run.length) runs.push(run);
      run = [];
    } else run.push({ x: p.x, y: p.y });
  }
  if (run.length) runs.push(run);
  const r = (v: number) => Math.round(v * 10) / 10;
  const line = runs.map((ps) => ps.map((p, i) => `${i ? 'L' : 'M'}${r(p.x)},${r(p.y)}`).join(' ')).join(' ');
  const area = runs
    .filter((ps) => ps.length > 1)
    .map((ps) => `M${r(ps[0].x)},${r(bottom)} ${ps.map((p) => `L${r(p.x)},${r(p.y)}`).join(' ')} L${r(ps[ps.length - 1].x)},${r(bottom)} Z`)
    .join(' ');

  const half = max / 2;
  const ticks = [0, half, max].filter((v, i, a) => a.indexOf(v) === i && (v === 0 || v === max || Number.isInteger(v))).map((v) => ({ y: yOf(v), text: fmt(v) }));

  const labels: TrendGeometry['labels'] = [];
  if (n === 1) labels.push({ x: pts[0].x, text: pts[0].label, anchor: 'middle' });
  else if (n > 1) {
    labels.push({ x: pts[0].x, text: pts[0].label, anchor: 'start' });
    // Room for a middle name: about 70 px for each of three names.
    if (n > 2 && right - left >= 210) {
      const mid = Math.floor((n - 1) / 2);
      labels.push({ x: pts[mid].x, text: pts[mid].label, anchor: 'middle' });
    }
    labels.push({ x: pts[n - 1].x, text: pts[n - 1].label, anchor: 'end' });
  }
  return { width, height, left, top, bottom, max, ticks, points: pts, line, area, labels };
}

/** The week nearest a point across the plot, for the pointer's read-out. */
export function nearestIndex(g: TrendGeometry, x: number): number {
  let best = 0;
  let dist = Infinity;
  g.points.forEach((p, i) => {
    const d = Math.abs(p.x - x);
    if (d < dist) {
      dist = d;
      best = i;
    }
  });
  return best;
}
