// Effort estimates (D160), as the server reads them (app/src/records/estimate.ts): hours or working days in, hours out.
export const ESTIMATE_WRITE = 'Write an estimate in hours or days, such as 6 h or 1.5 d.';
export const ESTIMATE_RANGE = 'An estimate must be more than 0 and at most 9999 hours.';
export const MAX_ESTIMATE_HOURS = 9999;

const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
const PATTERN = /^(\d+(?:\.\d+)?|\.\d+)\s*(h|hr|hrs|hour|hours|d|day|days)?$/i;

/** "6 h", "6", "1.5 d", "1.5 days" to hours (two decimals); a day is `hoursPerDay` hours (C129). */
export function parseEstimate(text: string, hoursPerDay: number): { hours: number } | { error: string } {
  const m = PATTERN.exec(text.trim());
  if (!m) return { error: ESTIMATE_WRITE };
  const unit = (m[2] ?? 'h').toLowerCase();
  const hours = round2(Number(m[1]) * (unit.startsWith('d') ? hoursPerDay : 1));
  return hours > 0 && hours <= MAX_ESTIMATE_HOURS ? { hours } : { error: ESTIMATE_RANGE };
}

const trim = (n: number): string => String(round2(n));

/** "1.5 d (12 h)"; under one day, "6 h". */
export function formatEstimate(hours: number, hoursPerDay: number): string {
  return hours >= hoursPerDay ? `${trim(hours / hoursPerDay)} d (${trim(hours)} h)` : `${trim(hours)} h`;
}

/** What an Estimate box holds, as terms to send: `hours` is null for a blank box (no estimate), `error` for text that is not one. */
export function readEstimateBox(text: string, hoursPerDay: number): { hours: number | null; error: string | null } {
  if (text.trim() === '') return { hours: null, error: null };
  const r = parseEstimate(text, hoursPerDay);
  return 'error' in r ? { hours: null, error: r.error } : { hours: r.hours, error: null };
}

/** The text a stored estimate is first put in an Estimate box as: exact hours, which the box's own parser reads back. */
export const estimateText = (hours: number | null | undefined): string => (hours === null || hours === undefined ? '' : `${trim(hours)} h`);

/** "3.5 d": hours as working days only, for totals. */
export const formatDays = (hours: number, hoursPerDay: number): string => `${trim(hours / hoursPerDay)} d`;

/** The task page line: its own estimate, its subtasks' (cancelled ones left out) and the total; null when there is no estimate at all. */
export function taskEstimateLine(task: { effortHours: number | null }, subtasks: Array<{ effortHours: number | null; status: string }>, hoursPerDay: number): string | null {
  const counted = subtasks.filter((s) => s.status !== 'cancelled' && s.effortHours !== null);
  const own = task.effortHours;
  if (own === null && counted.length === 0) return null;
  const sub = counted.reduce((sum, s) => sum + (s.effortHours ?? 0), 0);
  if (counted.length === 0) return `Estimate: ${formatDays(own ?? 0, hoursPerDay)}`;
  if (own === null) return `Subtasks: ${formatDays(sub, hoursPerDay)}`;
  return `Estimate: ${formatDays(own, hoursPerDay)}. Subtasks: ${formatDays(sub, hoursPerDay)}. Total: ${formatDays(own + sub, hoursPerDay)}`;
}

/** What `GET /projects/:id/task-summary` says about effort. */
export interface EffortSummary { openHours: number; doneHours: number; withoutEstimate: number; byPerson: Array<{ userId: string; openHours: number }> }

/** The Overview line: totals of estimates, never a judgement of capacity. */
export function overviewEffortLine(effort: EffortSummary, hoursPerDay: number): string {
  const without = effort.withoutEstimate > 0 ? ` · ${effort.withoutEstimate} ${effort.withoutEstimate === 1 ? 'task' : 'tasks'} without an estimate` : '';
  return `Estimated effort: ${formatDays(effort.openHours, hoursPerDay)} open · ${formatDays(effort.doneHours, hoursPerDay)} done${without}`;
}

/** Shown under the People column heading. */
export const PEOPLE_EFFORT_NOTE = "The total of estimates on their open tasks here. It doesn't show how busy someone is.";
