/**
 * Task settings (C129, C130): the hours in a working day, for estimates entered in days, and the most rows one import may
 * hold. One row in `task_settings`; the bounds below match its CHECKs.
 */
import type { Pool, PoolClient } from 'pg';

export interface TaskSettings {
  hoursPerDay: number;
  importMaxRows: number;
}

export const TASK_SETTINGS_DEFAULTS: TaskSettings = { hoursPerDay: 8, importMaxRows: 500 };

export const TASK_SETTINGS_BOUNDS: Record<keyof TaskSettings, { min: number; max: number }> = {
  hoursPerDay: { min: 1, max: 24 },
  importMaxRows: { min: 1, max: 2000 },
};

export const TASK_SETTINGS_KEYS = ['hoursPerDay', 'importMaxRows'] as const;

export type TaskSettingsValidation = { ok: true; value: TaskSettings } | { ok: false; field: string; message: string };

/** Hours per day: 1 to 24, at most two decimals. Import rows: a whole number, 1 to 2,000. */
export function validateTaskSettings(next: unknown): TaskSettingsValidation {
  const src = next && typeof next === 'object' ? (next as Record<string, unknown>) : {};
  const hours = src.hoursPerDay;
  const { min: hMin, max: hMax } = TASK_SETTINGS_BOUNDS.hoursPerDay;
  if (typeof hours !== 'number' || !Number.isFinite(hours) || hours < hMin || hours > hMax || Math.round(hours * 100) / 100 !== hours) {
    return { ok: false, field: 'hoursPerDay', message: `Hours in a working day must be ${hMin}–${hMax}, with at most two decimals.` };
  }
  const rows = src.importMaxRows;
  const { min: rMin, max: rMax } = TASK_SETTINGS_BOUNDS.importMaxRows;
  if (typeof rows !== 'number' || !Number.isInteger(rows) || rows < rMin || rows > rMax) {
    return { ok: false, field: 'importMaxRows', message: `Most rows in one import must be a whole number, ${rMin}–${rMax}.` };
  }
  return { ok: true, value: { hoursPerDay: hours, importMaxRows: rows } };
}

/** The settings in force; the defaults when the row is missing. Numbers, whatever the column type returns. */
export async function loadTaskSettings(db: Pool | PoolClient, lock = false): Promise<TaskSettings> {
  const { rows } = await db.query(
    `SELECT hours_per_day::float8 AS "hoursPerDay", import_max_rows AS "importMaxRows" FROM task_settings WHERE id${lock ? ' FOR UPDATE' : ''}`,
  );
  return rows[0] ? { hoursPerDay: Number(rows[0].hoursPerDay), importMaxRows: Number(rows[0].importMaxRows) } : { ...TASK_SETTINGS_DEFAULTS };
}
