// Effort estimates (D160): planned hours on a task, entered as hours or working days. Never a capacity figure.
import { BadRequestException } from '@nestjs/common';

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

/** An estimate as sent to the API: null when absent or blank; otherwise a number of hours in range, rounded to two decimals. */
export function readEffortHours(v: unknown): number | null {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new BadRequestException(ESTIMATE_RANGE);
  const hours = round2(v);
  if (!(hours > 0 && hours <= MAX_ESTIMATE_HOURS)) throw new BadRequestException(ESTIMATE_RANGE);
  return hours;
}

export const ESTIMATE_FOR_ACTIONS = 'Only a task can have an estimate.';
export const ESTIMATE_NOT_ON_PARENT = "A parent project's shared items cannot have an estimate.";
