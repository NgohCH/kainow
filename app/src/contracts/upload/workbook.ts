/**
 * The files of a contract upload (D185, design §5, §7): the template people fill in, and the rows they still have to
 * fix. Every value is written as text or a date, never as a formula or a link.
 */
import ExcelJS from 'exceljs';
import { MAX_CELL_TEXT, type SheetSpec } from '../../imports/sheets';
import { isDate } from '../rules';
import {
  CONTRACT_COLUMNS, CONTRACTS_SHEET, FIXED_LISTS, GUIDE_SHEET, LISTS_SHEET, MAX_CONTRACTS, MAX_OBLIGATIONS, OBLIGATION_COLUMNS, OBLIGATIONS_SHEET, TO_FIX,
  type ListName, type UploadColumn,
} from './columns';

export interface UploadLists {
  categories: string[];
  departments: string[];
  currencies: string[];
}

/** A row as it was uploaded, by heading, and why it needs fixing. */
export interface FixRow {
  cells: Record<string, string>;
  toFix: string;
}

const DATE_FORMAT = 'yyyy-mm-dd';
const TEXT_FORMAT = '@';
/** Excel counts days from 1900 and has a 29 February in that year, so earlier dates are left as text. */
const FIRST_SAFE_DATE = '1900-03-01';

const title = (c: UploadColumn): string => (c.required ? `${c.heading}*` : c.heading);

function listValues(lists: UploadLists): Array<[ListName, string[]]> {
  return [['Category', lists.categories], ['Department', lists.departments], ['Currency', lists.currencies], ...(Object.entries(FIXED_LISTS) as Array<[ListName, string[]]>)];
}

/** One column per list. Drop-downs point here, so a list can be long and a name can hold commas or quotes. */
function addLists(wb: ExcelJS.Workbook, lists: UploadLists): void {
  const ws = wb.addWorksheet(LISTS_SHEET, { views: [{ state: 'frozen', ySplit: 1 }] });
  listValues(lists).forEach(([name, values], i) => {
    const column = ws.getColumn(i + 1);
    column.width = 28;
    column.numFmt = TEXT_FORMAT;
    [name, ...values].forEach((v, r) => (ws.getCell(r + 1, i + 1).value = v));
  });
  ws.getRow(1).font = { bold: true };
}

/** Where each list is on the Lists sheet. An empty list has no place, and so no drop-down. */
function listRanges(wb: ExcelJS.Workbook, lists: UploadLists): Map<ListName, string> {
  const letter = (i: number): string => wb.getWorksheet(LISTS_SHEET)!.getColumn(i + 1).letter;
  return new Map(
    listValues(lists).flatMap(([name, values], i) => (values.length === 0 ? [] : [[name, `${LISTS_SHEET}!$${letter(i)}$2:$${letter(i)}$${values.length + 1}`] as const])),
  );
}

function writeCell(cell: ExcelJS.Cell, column: UploadColumn, value: string): void {
  if (column.kind === 'date' && isDate(value) && value >= FIRST_SAFE_DATE) {
    cell.value = new Date(`${value}T00:00:00Z`);
    return;
  }
  // XML has no way to hold these two characters: one cell with either would make the whole file unreadable.
  cell.value = value.replace(/[\uFFFE\uFFFF]/g, '').slice(0, MAX_CELL_TEXT);
  // It is text already. The format keeps it text when the person opens the cell and presses Enter.
  if (/^[=+\-@]/.test(value)) cell.numFmt = TEXT_FORMAT;
}

/** Headings, formats and drop-downs; with `rows`, those rows and the "To fix" column as well. */
function fillSheet(ws: ExcelJS.Worksheet, spec: SheetSpec, columns: readonly UploadColumn[], ranges: Map<ListName, string>, rows?: FixRow[]): void {
  columns.forEach((c, i) => {
    // The format belongs to the whole column, so it reaches every row without making any.
    const column = ws.getColumn(i + 1);
    column.width = c.kind ? 20 : 26;
    if (c.kind === 'date') column.numFmt = DATE_FORMAT;
    else if (!c.kind) column.numFmt = TEXT_FORMAT;
    ws.getCell(1, i + 1).value = title(c);

    const range = c.list && ranges.get(c.list);
    if (!range) return;
    // One drop-down over a range. The library's types leave this out; its per-cell form would make every cell.
    const { dataValidations } = ws as unknown as { dataValidations: { add(range: string, v: ExcelJS.DataValidation): void } };
    dataValidations.add(`${column.letter}2:${column.letter}${spec.maxRows + 1}`, {
      type: 'list',
      allowBlank: true,
      formulae: [range],
      showErrorMessage: true,
      errorTitle: c.heading,
      error: 'Choose one from the list.',
    });
  });
  if (rows) {
    const at = columns.length + 1;
    ws.getColumn(at).width = 70;
    ws.getColumn(at).numFmt = TEXT_FORMAT;
    ws.getCell(1, at).value = TO_FIX;
    rows.forEach((row, r) => {
      columns.forEach((c, i) => {
        const value = row.cells[c.heading] ?? '';
        if (value !== '') writeCell(ws.getCell(r + 2, i + 1), c, value);
      });
      const toFix = ws.getCell(r + 2, at);
      toFix.value = row.toFix.slice(0, MAX_CELL_TEXT);
      toFix.alignment = { wrapText: true, vertical: 'top' };
    });
  }
  ws.getRow(1).font = { bold: true };
}

const number = (n: number): string => n.toLocaleString('en-GB');

const GENERAL = [
  'Put one contract on each row of the Contracts sheet, and one obligation on each row of the Obligations sheet. List only obligations still to be done.',
  'Headings ending with "*" are needed. A contract also needs an effective date or a signed date. Every other column can stay blank.',
  'Keep the names of the sheets and the headings. Columns can be in any order. A heading Kainow doesn\'t know is shown as "Not used".',
  'Dates are Excel dates, or text written as 2027-03-31. Anything else needs fixing: Kainow never guesses between day and month.',
  'Owners and PICs must be active users from the organisation. Set these people up in Kainow first.',
  'A contract and its obligations are saved together or not at all.',
  "Don't merge cells: only the first one keeps the value. Hidden rows are read like any other. A formula is read as the value it last showed.",
  "Don't put passwords or keys in any column.",
  `The file must be .xlsx, with at most 2 MB, ${number(MAX_CONTRACTS)} contracts and ${number(MAX_OBLIGATIONS)} obligations.`,
  'Kainow checks the file and shows you the result first. Nothing is saved until you choose to save it.',
];

/** Written from the same columns as the sheets. */
function addGuide(wb: ExcelJS.Workbook): void {
  const ws = wb.addWorksheet(GUIDE_SHEET);
  [26, 24, 34, 70, 30, 30, 30].forEach((width, i) => (ws.getColumn(i + 1).width = width));
  const bold = (values: string[]): void => void (ws.addRow(values).font = { bold: true });

  bold([GUIDE_SHEET]);
  GENERAL.forEach((line) => ws.addRow([line]));
  const table = (spec: SheetSpec, columns: readonly UploadColumn[], examples: string[]): void => {
    ws.addRow([]);
    bold([`${spec.name} sheet`]);
    bold(['Column', 'Needed', 'When blank', 'What to put', ...examples]);
    for (const c of columns) {
      const row = ws.addRow([title(c), c.required ? 'Yes' : (c.needed ?? 'No'), c.blank, c.about, ...c.examples]);
      row.alignment = { wrapText: true, vertical: 'top' };
    }
  };
  table(CONTRACTS_SHEET, CONTRACT_COLUMNS, ['Example: fixed period', 'Example: open-ended', 'Example: one-off']);
  table(OBLIGATIONS_SHEET, OBLIGATION_COLUMNS, ['Example']);
}

async function build(lists: UploadLists, fixes?: { contracts: FixRow[]; obligations: FixRow[] }): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const views: Array<Partial<ExcelJS.WorksheetView>> = [{ state: 'frozen', ySplit: 1 }];
  const contracts = wb.addWorksheet(CONTRACTS_SHEET.name, { views });
  const obligations = wb.addWorksheet(OBLIGATIONS_SHEET.name, { views });
  addLists(wb, lists);
  addGuide(wb);
  const ranges = listRanges(wb, lists);
  fillSheet(contracts, CONTRACTS_SHEET, CONTRACT_COLUMNS, ranges, fixes?.contracts);
  fillSheet(obligations, OBLIGATIONS_SHEET, OBLIGATION_COLUMNS, ranges, fixes?.obligations);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** The blank file a person fills in, with their own choices in its drop-downs. */
export const buildUploadTemplate = (lists: UploadLists): Promise<Buffer> => build(lists);

/** The rows that need fixing, in the template's layout, each with its reasons under "To fix". */
export const buildFixFile = (contracts: FixRow[], obligations: FixRow[], lists: UploadLists): Promise<Buffer> => build(lists, { contracts, obligations });
