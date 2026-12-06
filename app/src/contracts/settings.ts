/**
 * Contract register settings (C133-C137): On/Off, obligation reminder days, notice and expiry reminder days, the
 * "Expiring" window and the overdue days before handlers are told. One row in `contract_settings`; the bounds below
 * match its CHECKs.
 */
import { NotFoundException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import type { Db } from '../email/letterhead';

export interface ContractSettings {
  enabled: boolean;
  obligationDays: number[];
  noticeDays: number[];
  expiringDays: number;
  overdueHandlerDays: number;
}

export const CONTRACT_DEFAULTS: ContractSettings = {
  enabled: false,
  obligationDays: [30, 7, 1],
  noticeDays: [90, 30, 7],
  expiringDays: 90,
  overdueHandlerDays: 7,
};

const DAYS_MESSAGE = 'Reminder days must be 1 to 3 different whole numbers from 1 to 365.';

const isWhole = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

/** 1 to 3 distinct whole numbers, each 1 to 365. */
function reminderDays(v: unknown): number[] | null {
  if (!Array.isArray(v) || v.length < 1 || v.length > 3) return null;
  if (!v.every((d) => isWhole(d, 1, 365))) return null;
  if (new Set(v).size !== v.length) return null;
  return [...(v as number[])];
}

export function validateContractSettings(v: unknown): { ok: true; value: ContractSettings } | { ok: false; message: string } {
  const src = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  if (typeof src.enabled !== 'boolean') return { ok: false, message: 'The contract register must be On or Off.' };
  const obligationDays = reminderDays(src.obligationDays);
  const noticeDays = reminderDays(src.noticeDays);
  if (!obligationDays || !noticeDays) return { ok: false, message: DAYS_MESSAGE };
  if (!isWhole(src.expiringDays, 7, 365)) return { ok: false, message: 'The expiring window must be 7 to 365 days.' };
  if (!isWhole(src.overdueHandlerDays, 1, 60)) return { ok: false, message: 'Overdue days before handlers are told must be 1 to 60.' };
  return {
    ok: true,
    value: { enabled: src.enabled, obligationDays, noticeDays, expiringDays: src.expiringDays, overdueHandlerDays: src.overdueHandlerDays },
  };
}

/** The settings in force; the defaults when the row is missing. `lock` takes the row FOR UPDATE (inside a transaction). */
export async function loadContractSettings(db: Db, lock = false): Promise<ContractSettings> {
  const { rows } = await db.query(
    `SELECT enabled, obligation_days AS "obligationDays", notice_days AS "noticeDays", expiring_days AS "expiringDays",
            overdue_handler_days AS "overdueHandlerDays"
       FROM contract_settings WHERE id${lock ? ' FOR UPDATE' : ''}`,
  );
  const r = rows[0];
  if (!r) return { ...CONTRACT_DEFAULTS, obligationDays: [...CONTRACT_DEFAULTS.obligationDays], noticeDays: [...CONTRACT_DEFAULTS.noticeDays] };
  return {
    enabled: r.enabled === true,
    obligationDays: (r.obligationDays as unknown[]).map(Number),
    noticeDays: (r.noticeDays as unknown[]).map(Number),
    expiringDays: Number(r.expiringDays),
    overdueHandlerDays: Number(r.overdueHandlerDays),
  };
}

/** The settings, when the register is On; a 404 (as if absent) while it is Off (C133). */
export async function requireRegisterOn(db: Pool | PoolClient): Promise<ContractSettings> {
  const settings = await loadContractSettings(db);
  if (!settings.enabled) throw new NotFoundException();
  return settings;
}
