// The reading behind sheets.ts. Runs inside sheets.worker, never on the API thread.
import ExcelJS from 'exceljs';
import { cellText, loadXlsx, type RawRow } from './parse';
import { MAX_CELL_TEXT, type SheetRows, type SheetSpec, type SheetsRead } from './sheets';
import { XLSX_TOO_BIG, XLSX_TOO_MANY_PARTS, storedPart } from './zip-limits';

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

/** From a day number counted from 1900 to the same number counted from 1904. */
const DAYS_TO_1904 = 1462;

/** XML without its comments. No opening mark is left, so nothing inside a comment can be taken for a tag. */
function withoutComments(xml: string): string {
  const [before, ...rest] = xml.split('<!--');
  return [before, ...rest.map((part) => part.split('-->').slice(1).join('-->'))].join(' ');
}

/**
 * The days to add to the library's dates. Some files count days from 1904 and say so with "1" or "true"; the library
 * knows only "1", and would read the others four years and a day early.
 */
function missedDays(wb: ExcelJS.Workbook, verified: Buffer): number {
  const xml = withoutComments(storedPart(verified, 'xl/workbook.xml') ?? '');
  const tag = /<workbookPr\s[^>]*>/.exec(xml)?.[0] ?? '';
  const from1904 = /\sdate1904\s*=\s*(["'])\s*(?:1|true)\s*\1/.test(tag);
  return from1904 && !wb.properties.date1904 ? DAYS_TO_1904 : 0;
}

/** Text up to this long is trimmed each time; longer text may be shared by many cells, so it is trimmed once. */
const SHORT_TEXT = 256;

/** Reads a cell as `cellText` does, except that an Excel error gives its code: a cell showing #N/A is not blank. */
function cellReader(addDays: number): (v: ExcelJS.CellValue) => string {
  // Many cells can share one long text, formatted or not, so each is put together and trimmed once.
  const seen = new Map<object | string, string>();
  const text = (v: ExcelJS.CellValue): string => {
    const stored = v && typeof v === 'object' && 'result' in v ? v.result : v;
    if (stored instanceof Date) return cellText(new Date(stored.getTime() + addDays * 86_400_000));
    const shown = stored && typeof stored === 'object' && 'error' in stored ? String(stored.error) : cellText(v);
    return shown.trim().slice(0, MAX_CELL_TEXT);
  };
  return (v) => {
    if (!v || (typeof v !== 'object' && !(typeof v === 'string' && v.length > SHORT_TEXT))) return text(v);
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

/** What `readSheets` gives for the bytes of an .xlsx, read on this thread. */
export async function readSheetsHere(buffer: Buffer, specs: readonly SheetSpec[], ignoredSheets: readonly string[]): Promise<SheetsRead | { error: string }> {
  const wb = cellsOnlyWorkbook();
  const loaded = await loadXlsx(wb, buffer, { ignoreNodes: NOT_CELLS });
  if ('error' in loaded) return { error: WITHOUT_CSV.get(loaded.error) ?? loaded.error };

  const read = cellReader(missedDays(wb, loaded.verified));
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
