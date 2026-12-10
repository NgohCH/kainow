// Reads a task list from an uploaded .xlsx or .csv into raw rows. No database; formulas are never evaluated.
import ExcelJS from 'exceljs';
import { parseCsvChecked } from './csv';
import { verifiedXlsx } from './zip-limits';

export const IMPORT_HEADINGS = ['Ref', 'Task', 'Description', 'Subtask of', 'Assignee email', 'Due date', 'Planned start', 'Starts after', 'Estimate', 'Milestone'] as const;

export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

export interface RawRow {
  line: number;
  cells: Record<string, string>;
}
export type ImportFile = { headings: string[]; rows: RawRow[] } | { error: string };

const KNOWN = new Map<string, string>(IMPORT_HEADINGS.map((h) => [h.toLowerCase(), h]));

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

async function xlsxSource(buffer: Buffer): Promise<Source | { error: string }> {
  const wb = new ExcelJS.Workbook();
  const loaded = await loadXlsx(wb, buffer);
  if ('error' in loaded) return loaded;
  const sheet = wb.worksheets.find((w) => w.state === 'visible');
  if (!sheet) return { error: 'The file has no visible sheet.' };
  return {
    count: sheet.rowCount,
    get(i, cols) {
      const out: string[] = [];
      const row = sheet.findRow(i + 1);
      if (!row) return out;
      row.eachCell({ includeEmpty: false }, (cell, col) => {
        if (!cols || cols.has(col - 1)) out[col - 1] = cellText(cell.value);
      });
      for (let k = 0; k < out.length; k++) out[k] ??= '';
      return out;
    },
  };
}

const isBlank = (cells: string[]): boolean => cells.every((c) => (c ?? '').trim() === '');

/**
 * The headings and rows of the file. `line` is the spreadsheet row number; blank rows are skipped and not counted
 * towards `maxRows`, and reading stops at the first row over the limit.
 */
export async function readImportFile(file: { originalname: string; buffer: Buffer }, maxRows: number): Promise<ImportFile> {
  const name = file.originalname.toLowerCase();
  const isXlsx = name.endsWith('.xlsx');
  if (!isXlsx && !name.endsWith('.csv')) return { error: 'Choose an .xlsx or .csv file.' };
  if (file.buffer.length > MAX_IMPORT_BYTES) return { error: 'The file is larger than 2 MB.' };

  let source: Source;
  if (isXlsx) {
    const s = await xlsxSource(file.buffer);
    if ('error' in s) return s;
    source = s;
  } else {
    const text = file.buffer.toString('utf8');
    if (text.includes('\uFFFD')) return { error: 'Save the file as CSV UTF-8 and try again.' };
    const { records, unclosed } = parseCsvChecked(text);
    if (unclosed !== null) return { error: `A quotation mark in row ${unclosed} is never closed.` };
    source = { count: records.length, get: (i, cols) => (cols ? records[i].map((c, k) => (cols.has(k) ? c : '')) : records[i]) };
  }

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

/** For tests: the one place the workbook library is called. */
export const _xlsxLoader = xlsxLoader;
