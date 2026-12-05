// Reads a task list from an uploaded .xlsx or .csv into raw rows. No database; formulas are never evaluated.
import ExcelJS from 'exceljs';
import { parseCsv } from './csv';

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
function cellText(v: ExcelJS.CellValue): string {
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

async function xlsxRecords(buffer: Buffer): Promise<string[][] | { error: string }> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  } catch {
    return { error: 'The file could not be read as an .xlsx file.' };
  }
  const sheet = wb.worksheets.find((w) => w.state === 'visible');
  if (!sheet) return { error: 'The file has no visible sheet.' };
  const records: string[][] = [];
  for (let r = 1; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    const cells: string[] = [];
    for (let c = 1; c <= Math.max(sheet.columnCount, row.cellCount); c++) cells.push(cellText(row.getCell(c).value));
    records.push(cells);
  }
  return records;
}

const isBlank = (cells: string[]): boolean => cells.every((c) => c.trim() === '');

/**
 * The headings and rows of the file. `line` is the spreadsheet row number; blank rows are skipped and not counted
 * towards `maxRows`.
 */
export async function readImportFile(file: { originalname: string; buffer: Buffer }, maxRows: number): Promise<ImportFile> {
  const name = file.originalname.toLowerCase();
  const isXlsx = name.endsWith('.xlsx');
  if (!isXlsx && !name.endsWith('.csv')) return { error: 'Choose an .xlsx or .csv file.' };
  if (file.buffer.length > MAX_IMPORT_BYTES) return { error: 'The file is larger than 2 MB.' };

  const records = isXlsx ? await xlsxRecords(file.buffer) : parseCsv(file.buffer.toString('utf8'));
  if (!Array.isArray(records)) return records;

  const first = records[0] ?? [];
  const columns = new Map<number, string>();
  first.forEach((h, i) => {
    const canon = KNOWN.get(h.trim().toLowerCase());
    if (canon && ![...columns.values()].includes(canon)) columns.set(i, canon);
  });
  if (![...columns.values()].includes('Task')) return { error: 'The first row needs a "Task" heading.' };

  const rows: RawRow[] = [];
  for (let i = 1; i < records.length; i++) {
    if (isBlank(records[i])) continue;
    const cells: Record<string, string> = Object.fromEntries(IMPORT_HEADINGS.map((h) => [h, '']));
    for (const [col, heading] of columns) cells[heading] = (records[i][col] ?? '').trim();
    rows.push({ line: i + 1, cells });
    if (rows.length > maxRows) return { error: `The file has more than ${maxRows} rows. Split it, or ask an Enterprise Administrator about the limit.` };
  }
  return { headings: [...columns.values()], rows };
}
