/** Files of contracts to upload (D185), as the template lays them out, and waiting until the app waits for a lock. */
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import type { Pool } from 'pg';
import { CONTRACT_HEADINGS, OBLIGATION_HEADINGS } from '../contracts/upload/columns';
import { type Client, uploadFile } from './http';

export type Cells = Record<string, string | number>;

/** An .xlsx with these rows under the template's headings. */
export async function workbook(contracts: Cells[], obligations: Cells[] = [], change?: (wb: ExcelJS.Workbook) => void): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const sheets = [['Contracts', CONTRACT_HEADINGS, contracts], ['Obligations', OBLIGATION_HEADINGS, obligations]] as const;
  for (const [name, headings, rows] of sheets) {
    const ws = wb.addWorksheet(name);
    ws.addRow([...headings]);
    for (const r of rows) {
      for (const h of Object.keys(r)) assert.ok(headings.includes(h), h);
      ws.addRow(headings.map((h) => r[h] ?? null));
    }
  }
  change?.(wb);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** An active, open-ended contract with nothing to fix; its Review date keeps it free of warnings. */
export const row = (over: Cells = {}): Cells => ({
  Title: 'Cloud ERP licence', Category: 'Software', Counterparty: 'Vendor A', 'Owner email': 'owner@example.org', 'Signed date': '2026-03-12', 'Review date': '2027-06-01', ...over,
});
/** The same with a fixed period. */
export const fixed = (over: Cells = {}): Cells => row({ 'Effective date': '2026-04-01', 'End date': '2027-03-31', 'Review date': '', ...over });

/** Previews and saves, as the page does. */
export async function uploadContracts(client: Client, file: Buffer, name = 'contracts.xlsx') {
  const p = await uploadFile(client, '/contracts/uploads/preview', name, file);
  assert.equal(p.status, 200, JSON.stringify(p.body));
  const r = await uploadFile(client, `/contracts/uploads?check=${p.body.checkId}`, name, file);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body as { uploadId: string; contracts: number; obligations: number; first: string; last: string };
}

/** The app's connections held up by a lock. */
export const waitingForLock = async (pool: Pool): Promise<number> =>
  (await pool.query(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND usename = 'kainow_app' AND wait_event_type = 'Lock'`)).rows[0].n;

/** Returns once the app is held up by a lock. */
export async function untilHeldUp(pool: Pool): Promise<void> {
  for (let i = 0; i < 200; i += 1) {
    if ((await waitingForLock(pool)) > 0) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.fail('the app never waited');
}
