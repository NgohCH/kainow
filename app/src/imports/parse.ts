// Reads a task list from an uploaded .xlsx or .csv into raw rows. No database; formulas are never evaluated.
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import { parseCsvChecked } from './csv';
import type { ImportWorkerData } from './parse.worker';
import { XLSX_TOO_HEAVY, runXlsxWorker } from './xlsx-runner';
import { XLSX_UNREADABLE, verifiedXlsx } from './zip-limits';

export const IMPORT_HEADINGS = ['Ref', 'Task', 'Description', 'Subtask of', 'Assignee email', 'Due date', 'Planned start', 'Starts after', 'Estimate', 'Milestone'] as const;

export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

export interface RawRow {
  line: number;
  cells: Record<string, string>;
}
export type ImportFile = { headings: string[]; rows: RawRow[] } | { error: string };

const KNOWN = new Map<string, string>(IMPORT_HEADINGS.map((h) => [h.toLowerCase(), h]));

/** The most rows an Excel sheet can hold. */
export const MAX_SHEET_ROWS = 1_048_576;

const pad = (n: number): string => String(n).padStart(2, '0');
const isoDate = (d: Date): string => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

/** One worksheet cell as the text a person sees. A formula gives its stored result, or nothing when it has none. */
export function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return isoDate(v);
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (typeof v === 'object') {
    const o = v as unknown as Record<string, unknown>;
    if ('formula' in o || 'sharedFormula' in o) return 'result' in o ? cellText(o.result as ExcelJS.CellValue) : '';
    if ('richText' in o && Array.isArray(o.richText)) return (o.richText as Array<{ text: string }>).map((p) => p.text).join('');
    if ('text' in o) return cellText(o.text as ExcelJS.CellValue);
    if ('error' in o) return '';
  }
  return '';
}

/** Rows read on demand: `count` rows numbered from 1; `get` returns the cells of row i (0-based), only those in `cols` when given. */
interface Source {
  count: number;
  get(i: number, cols?: Set<number>): string[];
}

type ReadOptions = Partial<ExcelJS.XlsxReadOptions>;

const xlsxLoader = { load: (wb: ExcelJS.Workbook, buffer: Buffer, options?: ReadOptions): Promise<unknown> => wb.xlsx.load(buffer as unknown as ExcelJS.Buffer, options) };

/** The parts of a sheet that are not its cells. Both readers use cells only, so these are left out. */
export const NOT_CELLS = ['cols', 'mergeCells', 'dataValidations', 'conditionalFormatting', 'hyperlinks', 'tableParts', 'drawing', 'picture', 'extLst'];

/** A workbook that reads cells only: with `NOT_CELLS` left out of each sheet, and without its named ranges. */
export function cellsOnlyWorkbook(): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  // Named ranges are not cells either, and the library has no option to leave them out.
  Object.defineProperty(wb.definedNames, 'model', { get: () => [], set: () => undefined });
  return wb;
}

/** Loads an uploaded .xlsx into `wb`, only ever from its verified copy. Gives that copy, or the plain reason the file is refused. */
export async function loadXlsx(wb: ExcelJS.Workbook, buffer: Buffer, options?: ReadOptions): Promise<{ verified: Buffer } | { error: string }> {
  const verified = verifiedXlsx(buffer);
  if ('error' in verified) return verified;
  try {
    await xlsxLoader.load(wb, verified.buffer, options);
  } catch {
    return { error: "This file isn't a readable .xlsx file." };
  }
  return { verified: verified.buffer };
}

/** The most merged ranges a task list may have, and the most cells they may fill, counted as the rows are read. */
export const MERGE_LIMITS = { ranges: 100_000, filled: 2_000_000 };

/** The most columns an Excel sheet can hold. */
const MAX_SHEET_COLUMNS = 16_384;

/** Like `cellsOnlyWorkbook`, but keeps each sheet's merged ranges, by sheet id, for `mergeFiller` to apply. */
function withMergedRanges(): { wb: ExcelJS.Workbook; merges: Map<number, string[]> } {
  const wb = cellsOnlyWorkbook();
  const merges = new Map<number, string[]>();
  const own = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(wb), 'model') as PropertyDescriptor;
  Object.defineProperty(wb, 'model', {
    get: () => own.get?.call(wb),
    set: (value: { worksheets?: Array<{ id: number; mergeCells?: string[] }> }) => {
      for (const ws of value.worksheets ?? []) {
        merges.set(ws.id, ws.mergeCells ?? []);
        ws.mergeCells = [];
      }
      own.set?.call(wb, value);
    },
  });
  return { wb, merges };
}

interface Merge {
  top: number;
  left: number;
  bottom: number;
  right: number;
  text: string;
}

/** Why a file is refused while its rows are read. */
class Refused extends Error {}

const columnNumber = (letters: string): number => [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);

/** "B2:C4" as numbers from 1, or null when it is not a range of cells. */
function decodeRange(ref: string): Omit<Merge, 'text'> | null {
  const m = /^\$?([A-Z]{1,3})\$?(\d{1,7})(?::\$?([A-Z]{1,3})\$?(\d{1,7}))?$/.exec(ref.trim().toUpperCase());
  if (!m) return null;
  const [c1, r1, c2, r2] = [columnNumber(m[1]), Number(m[2]), columnNumber(m[3] ?? m[1]), Number(m[4] ?? m[2])];
  if (Math.min(c1, r1, c2, r2) < 1) return null;
  return { top: Math.min(r1, r2), left: Math.min(c1, c2), bottom: Math.max(r1, r2), right: Math.max(c1, c2) };
}

/**
 * Fills the cells a merged range covers with the text of its first cell, as the library would, but only in the rows
 * and columns read. Ranges are clipped to a sheet's size; the ranges and the cells filled are counted against
 * `MERGE_LIMITS`. Rows are expected in order, as `rowsOf` reads them.
 */
function mergeFiller(ranges: Merge[]) {
  ranges.sort((a, b) => a.top - b.top);
  let filled = 0;
  const put = (out: string[], col: number, text: string): void => {
    if (++filled > MERGE_LIMITS.filled) throw new Refused(XLSX_TOO_HEAVY);
    out[col - 1] = text;
  };
  const covers = (m: Merge, row: number, col: number): boolean => col >= m.left && col <= m.right && (row !== m.top || col !== m.left);
  let sweep: { cols: Set<number>; list: Merge[]; next: number; active: Merge[]; row: number } | null = null;
  return {
    bottom: ranges.reduce((b, m) => Math.max(b, m.bottom), 0),
    fill(row: number, out: string[], cols?: Set<number>): void {
      if (!cols) {
        for (const m of ranges) {
          if (m.top > row) break;
          if (m.bottom < row) continue;
          for (let col = m.left; col <= m.right; col++) if (covers(m, row, col)) put(out, col, m.text);
        }
        return;
      }
      if (!sweep || sweep.cols !== cols || row < sweep.row) {
        const wanted = [...cols].map((k) => k + 1);
        sweep = { cols, list: ranges.filter((m) => wanted.some((c) => c >= m.left && c <= m.right)), next: 0, active: [], row };
      }
      sweep.row = row;
      sweep.active = sweep.active.filter((m) => m.bottom >= row);
      for (; sweep.next < sweep.list.length && sweep.list[sweep.next].top <= row; sweep.next++) {
        const m = sweep.list[sweep.next];
        if (m.bottom < row) continue;
        // Ranges that share a cell: the library refuses such a file.
        for (const k of cols) if (sweep.active.some((a) => k + 1 >= a.left && k + 1 <= a.right && k + 1 >= m.left && k + 1 <= m.right)) throw new Refused(XLSX_UNREADABLE);
        sweep.active.push(m);
      }
      for (const m of sweep.active) for (const k of cols) if (covers(m, row, k + 1)) put(out, k + 1, m.text);
    },
  };
}

async function xlsxSource(buffer: Buffer): Promise<Source | { error: string }> {
  const { wb, merges } = withMergedRanges();
  const loaded = await loadXlsx(wb, buffer, { ignoreNodes: NOT_CELLS.filter((n) => n !== 'mergeCells') });
  if ('error' in loaded) return loaded;
  const sheet = wb.worksheets.find((w) => w.state === 'visible');
  if (!sheet) return { error: 'The file has no visible sheet.' };
  const listed = merges.get(sheet.id) ?? [];
  if (listed.length > MERGE_LIMITS.ranges) return { error: XLSX_TOO_HEAVY };
  const ranges: Merge[] = [];
  for (const ref of listed) {
    const r = decodeRange(ref);
    if (!r || r.top > MAX_SHEET_ROWS || r.left > MAX_SHEET_COLUMNS) continue;
    const text = cellText(sheet.findRow(r.top)?.findCell(r.left)?.value);
    ranges.push({ ...r, bottom: Math.min(r.bottom, MAX_SHEET_ROWS), right: Math.min(r.right, MAX_SHEET_COLUMNS), text });
  }
  const merged = mergeFiller(ranges);
  return {
    count: Math.min(Math.max(sheet.rowCount, merged.bottom), MAX_SHEET_ROWS),
    get(i, cols) {
      const out: string[] = [];
      sheet.findRow(i + 1)?.eachCell({ includeEmpty: false }, (cell, col) => {
        if (!cols || cols.has(col - 1)) out[col - 1] = cellText(cell.value);
      });
      merged.fill(i + 1, out, cols);
      for (let k = 0; k < out.length; k++) out[k] ??= '';
      return out;
    },
  };
}

const isBlank = (cells: string[]): boolean => cells.every((c) => (c ?? '').trim() === '');

/** The headings and rows of `source`, as `readImportFile` gives them. */
function rowsOf(source: Source, maxRows: number): ImportFile {
  const first = source.count > 0 ? source.get(0) : [];
  const columns = new Map<number, string>();
  for (let i = 0; i < first.length; i++) {
    const canon = KNOWN.get((first[i] ?? '').trim().toLowerCase());
    if (!canon) continue;
    if ([...columns.values()].includes(canon)) return { error: `The heading ${canon} appears twice.` };
    columns.set(i, canon);
  }
  if (![...columns.values()].includes('Task')) return { error: 'The first row needs a "Task" heading.' };

  const wanted = new Set(columns.keys());
  const rows: RawRow[] = [];
  for (let i = 1; i < source.count; i++) {
    const cells = source.get(i, wanted);
    if (isBlank(cells)) continue;
    const out: Record<string, string> = Object.fromEntries(IMPORT_HEADINGS.map((h) => [h, '']));
    for (const [col, heading] of columns) out[heading] = (cells[col] ?? '').trim();
    rows.push({ line: i + 1, cells: out });
    if (rows.length > maxRows) return { error: `The file has more than ${maxRows} rows. Split it, or ask an Enterprise Administrator about the limit.` };
  }
  return { headings: [...columns.values()], rows };
}

/** What `readImportFile` gives for the bytes of an .xlsx, read on this thread. Only the worker calls it. */
export async function readImportXlsxHere(buffer: Buffer, maxRows: number): Promise<ImportFile> {
  const source = await xlsxSource(buffer);
  if ('error' in source) return source;
  try {
    return rowsOf(source, maxRows);
  } catch (err) {
    if (err instanceof Refused) return { error: err.message };
    throw err;
  }
}

/**
 * The rows as they cross the thread: each different text once, and each cell its place among them, in the order of
 * `IMPORT_HEADINGS`. Sent as they are, many cells sharing one long text would become as many copies on the API thread.
 */
export interface PackedImport {
  headings: string[];
  texts: string[];
  rows: Array<{ line: number; cells: number[] }>;
}

export function packImport(r: Extract<ImportFile, { rows: unknown }>): PackedImport {
  const places = new Map<string, number>();
  const place = (text: string): number => {
    let at = places.get(text);
    if (at === undefined) places.set(text, (at = places.size));
    return at;
  };
  const rows = r.rows.map((row) => ({ line: row.line, cells: IMPORT_HEADINGS.map((h) => place(row.cells[h] ?? '')) }));
  return { headings: r.headings, texts: [...places.keys()], rows };
}

function unpackImport(p: PackedImport): ImportFile {
  const rows = p.rows.map((row) => ({ line: row.line, cells: Object.fromEntries(IMPORT_HEADINGS.map((h, k) => [h, p.texts[row.cells[k]]])) }));
  return { headings: p.headings, rows };
}

/**
 * The headings and rows of the file. `line` is the spreadsheet row number; blank rows are skipped and not counted
 * towards `maxRows`, and reading stops at the first row over the limit. An .xlsx is read in a worker, within the limits
 * of `runXlsxWorker`.
 */
export async function readImportFile(file: { originalname: string; buffer: Buffer }, maxRows: number): Promise<ImportFile> {
  const name = file.originalname.toLowerCase();
  const isXlsx = name.endsWith('.xlsx');
  if (!isXlsx && !name.endsWith('.csv')) return { error: 'Choose an .xlsx or .csv file.' };
  if (file.buffer.length > MAX_IMPORT_BYTES) return { error: 'The file is larger than 2 MB.' };

  if (isXlsx) {
    const data: ImportWorkerData = { bytes: new Uint8Array(file.buffer), maxRows };
    const reply = await runXlsxWorker<PackedImport>(join(__dirname, 'parse.worker.js'), data);
    return 'error' in reply ? reply : unpackImport(reply);
  }
  const text = file.buffer.toString('utf8');
  if (text.includes('�')) return { error: 'Save the file as CSV UTF-8 and try again.' };
  const { records, unclosed } = parseCsvChecked(text);
  if (unclosed !== null) return { error: `A quotation mark in row ${unclosed} is never closed.` };
  return rowsOf({ count: records.length, get: (i, cols) => (cols ? records[i].map((c, k) => (cols.has(k) ? c : '')) : records[i]) }, maxRows);
}

/** For tests: the one place the workbook library is called. */
export const _xlsxLoader = xlsxLoader;
