// Reads named sheets of an uploaded .xlsx into raw rows. No database; formulas are never evaluated.
import ExcelJS from 'exceljs';
import { MAX_IMPORT_BYTES, cellText, loadXlsx, type RawRow } from './parse';
import { XLSX_TOO_BIG, XLSX_TOO_MANY_PARTS } from './zip-limits';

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

/** The most characters an Excel cell can hold. */
export const MAX_CELL_TEXT = 32_767;
/** The most rows an Excel sheet can hold. */
const MAX_SHEET_ROWS = 1_048_576;

/** The task import's refusals that advise .csv, which is not accepted here. */
const WITHOUT_CSV = new Map([
  [XLSX_TOO_BIG, 'The spreadsheet expands to more than 20 MB. Save it with fewer sheets or rows.'],
  [XLSX_TOO_MANY_PARTS, 'The spreadsheet has too many parts to read. Save it again as a plain .xlsx.'],
]);

/**
 * The parts of a sheet that are not its cells. They are left out, because the library expands some of them cell by
 * cell: one drop-down or merged cell over a whole sheet would take all the memory there is.
 */
const NOT_CELLS = ['cols', 'mergeCells', 'dataValidations', 'conditionalFormatting', 'hyperlinks', 'tableParts', 'drawing', 'picture', 'extLst'];

function cellsOnlyWorkbook(): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  // Named ranges are expanded in the same way, and the library has no option to leave them out.
  Object.defineProperty(wb.definedNames, 'model', { get: () => [], set: () => undefined });
  return wb;
}

/** Sheet names and headings match in any case, whatever the spaces. */
const key = (s: string): string => s.replace(/\s+/g, ' ').trim().toLowerCase();
const headingKey = (s: string): string => key(s.trim().replace(/\*$/, ''));

/** Reads a cell as `cellText` does, except that an Excel error gives its code: a cell showing #N/A is not blank. */
function cellReader(): (v: ExcelJS.CellValue) => string {
  // Many cells can share one long formatted text, so each is put together once.
  const seen = new Map<object, string>();
  const text = (v: ExcelJS.CellValue): string => {
    const stored = v && typeof v === 'object' && 'result' in v ? v.result : v;
    const shown = stored && typeof stored === 'object' && 'error' in stored ? String(stored.error) : cellText(v);
    return shown.trim().slice(0, MAX_CELL_TEXT);
  };
  return (v) => {
    if (!v || typeof v !== 'object') return text(v);
    let t = seen.get(v);
    if (t === undefined) seen.set(v, (t = text(v)));
    return t;
  };
}

function readSheet(sheet: ExcelJS.Worksheet, spec: SheetSpec, read: (v: ExcelJS.CellValue) => string): SheetRows | { error: string } {
  const known = new Map(spec.headings.map((h) => [headingKey(h), h]));
  const ignored = new Set((spec.ignored ?? []).map(headingKey));
  const columns = new Map<string, number>(); // heading → column number
  const notUsed = new Set<string>();
  const twice: string[] = [];
  sheet.findRow(1)?.eachCell((cell, col) => {
    const written = read(cell.value);
    const heading = known.get(headingKey(written));
    if (heading === undefined) {
      if (written !== '' && !ignored.has(headingKey(written))) notUsed.add(written);
    } else if (columns.has(heading)) twice.push(heading);
    else columns.set(heading, col);
  });
  if (twice.length > 0) return { error: `The heading ${twice[0]} appears twice on the ${spec.name} sheet.` };
  const missing = spec.required.find((h) => !columns.has(h));
  if (missing !== undefined) return { error: `The ${spec.name} sheet needs a "${missing}" heading.` };

  const rows: RawRow[] = [];
  const last = Math.min(sheet.rowCount, MAX_SHEET_ROWS);
  for (let line = 2; line <= last; line++) {
    const row = sheet.findRow(line);
    if (!row) continue;
    const cells: Record<string, string> = Object.fromEntries(spec.headings.map((h) => [h, '']));
    for (const [heading, col] of columns) cells[heading] = read(row.findCell(col)?.value);
    if (Object.values(cells).every((c) => c === '')) continue;
    if (rows.length === spec.maxRows) return { error: spec.tooMany };
    rows.push({ line, cells });
  }
  return { rows, notUsed: [...notUsed] };
}

/** Whether any cell of the sheet shows something. */
function hasContent(sheet: ExcelJS.Worksheet, read: (v: ExcelJS.CellValue) => string): boolean {
  // Only the rows in the file: counting up to the last one would be slow for many sheets with one far-off row each.
  const { _rows } = sheet as unknown as { _rows: ExcelJS.Row[] };
  return Object.values(_rows).some((row) => {
    let found = false;
    row.eachCell((cell) => {
      found ||= read(cell.value) !== '';
    });
    return found;
  });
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
): Promise<{ sheets: Record<string, SheetRows>; notUsedSheets: string[] } | { error: string }> {
  if (!file.originalname.toLowerCase().endsWith('.xlsx')) return { error: 'Choose an .xlsx file made from the template.' };
  if (file.buffer.length > MAX_IMPORT_BYTES) return { error: 'The file is larger than 2 MB.' };
  const wb = cellsOnlyWorkbook();
  const refused = await loadXlsx(wb, file.buffer, { ignoreNodes: NOT_CELLS });
  if (refused) return { error: WITHOUT_CSV.get(refused.error) ?? refused.error };

  const read = cellReader();
  const sheets: Record<string, SheetRows> = {};
  for (const spec of specs) {
    const found = wb.worksheets.filter((w) => key(w.name) === key(spec.name));
    if (found.length > 1) return { error: `The file has two sheets named ${spec.name}. Keep one.` };
    if (found.length === 0) {
      if (!spec.optional) return { error: `The file has no sheet named ${spec.name}. Use the template.` };
      sheets[spec.name] = { rows: [], notUsed: [] };
      continue;
    }
    const r = readSheet(found[0], spec, read);
    if ('error' in r) return r;
    sheets[spec.name] = r;
  }
  const expected = new Set([...specs.map((s) => s.name), ...ignoredSheets].map(key));
  const notUsedSheets = wb.worksheets.filter((w) => !expected.has(key(w.name)) && hasContent(w, read)).map((w) => w.name);
  return { sheets, notUsedSheets };
}
