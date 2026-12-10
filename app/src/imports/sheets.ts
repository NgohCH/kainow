// Reads named sheets of an uploaded .xlsx into raw rows. No database; formulas are never evaluated.
import { join } from 'node:path';
import { MAX_IMPORT_BYTES, type RawRow } from './parse';
import type { SheetsWorkerData } from './sheets.worker';
import { runXlsxWorker } from './xlsx-runner';

export interface SheetSpec {
  name: string;
  headings: readonly string[];
  /** Headings the sheet can't do without. */
  required: readonly string[];
  /** A file without this sheet has no rows for it. */
  optional?: boolean;
  /** Headings passed over without being reported as not used. */
  ignored?: readonly string[];
  maxRows: number;
  /** The refusal when the sheet has more than `maxRows` rows. */
  tooMany: string;
}

export interface SheetRows {
  rows: RawRow[];
  /** Headings the sheet has and Kainow doesn't know, as written. */
  notUsed: string[];
}

export interface SheetsRead {
  sheets: Record<string, SheetRows>;
  notUsedSheets: string[];
}

/** The most characters an Excel cell can hold. */
export const MAX_CELL_TEXT = 32_767;

/**
 * The result as it crosses the thread: each different text once, and each cell its place among them. Sent as they are,
 * thousands of cells sharing one long text would become as many copies on the API thread.
 */
export interface PackedSheets {
  texts: string[];
  sheets: Array<{ name: string; rows: Array<{ line: number; cells: Record<string, number> }>; notUsed: string[] }>;
  notUsedSheets: string[];
}

const mapCells = <A, B>(cells: Record<string, A>, change: (v: A) => B): Record<string, B> => Object.fromEntries(Object.entries(cells).map(([h, v]) => [h, change(v)]));

export function packSheets(r: SheetsRead): PackedSheets {
  const places = new Map<string, number>();
  const place = (text: string): number => {
    let at = places.get(text);
    if (at === undefined) places.set(text, (at = places.size));
    return at;
  };
  const sheets = Object.entries(r.sheets).map(([name, s]) => ({ name, rows: s.rows.map((row) => ({ line: row.line, cells: mapCells(row.cells, place) })), notUsed: s.notUsed }));
  return { texts: [...places.keys()], sheets, notUsedSheets: r.notUsedSheets };
}

function unpackSheets(p: PackedSheets): SheetsRead {
  const sheets = p.sheets.map((s) => [s.name, { rows: s.rows.map((row) => ({ line: row.line, cells: mapCells(row.cells, (at) => p.texts[at]) })), notUsed: s.notUsed }] as const);
  return { sheets: Object.fromEntries(sheets), notUsedSheets: p.notUsedSheets };
}

/**
 * The rows of each sheet in `specs`, under its name there. Hidden sheets and rows are read like any other, and a merged
 * cell's value belongs to its first cell. `line` is the spreadsheet row number; blank rows are skipped and not counted.
 * `notUsedSheets` names the other sheets that hold anything, in the file's order, except those in `ignoredSheets`.
 */
export async function readSheets(
  file: { originalname: string; buffer: Buffer },
  specs: readonly SheetSpec[],
  ignoredSheets: readonly string[] = [],
): Promise<SheetsRead | { error: string }> {
  if (!file.originalname.toLowerCase().endsWith('.xlsx')) return { error: 'Choose an .xlsx file made from the template.' };
  if (file.buffer.length > MAX_IMPORT_BYTES) return { error: 'The file is larger than 2 MB.' };
  const data: SheetsWorkerData = { bytes: new Uint8Array(file.buffer), specs, ignoredSheets };
  const reply = await runXlsxWorker<PackedSheets>(join(__dirname, 'sheets.worker.js'), data);
  return 'error' in reply ? reply : unpackSheets(reply);
}
