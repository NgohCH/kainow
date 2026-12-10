import assert from 'node:assert/strict';
import { test } from 'node:test';
import ExcelJS from 'exceljs';
import { MAX_CELL_TEXT, readSheets } from '../../imports/sheets';
import { RENEWALS, TERM_KINDS, TYPES } from '../fields';
import { isDate } from '../rules';
import {
  CONTRACT_COLUMNS, CONTRACT_HEADINGS, CONTRACTS_SHEET, MAX_CONTRACTS, MAX_OBLIGATIONS, OBLIGATION_COLUMNS, OBLIGATION_HEADINGS, OBLIGATIONS_SHEET,
  OTHER_SHEETS, RENEWAL_WORDS, REPEAT_WORDS, TERM_WORDS, TYPE_WORDS,
} from './columns';
import { buildFixFile, buildUploadTemplate, type FixRow } from './workbook';

const LISTS = { categories: ['Software', 'Moves, adds & "changes"', '=1+1'], departments: ['Finance', "People's Office"], currencies: ['MYR', 'USD'] };
const GUIDE = 'How to fill it in';

async function open(buffer: Buffer): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  return wb;
}

async function read(buffer: Buffer) {
  const r = await readSheets({ originalname: 'contracts.xlsx', buffer }, [CONTRACTS_SHEET, OBLIGATIONS_SHEET]);
  assert.ok(!('error' in r), 'error' in r ? r.error : '');
  return r.sheets;
}

const headings = (ws: ExcelJS.Worksheet): string[] => (ws.getRow(1).values as string[]).slice(1);

/** The column of a heading, with or without its "*". */
function column(ws: ExcelJS.Worksheet, heading: string): number {
  const at = headings(ws).findIndex((h) => h.replace(/[*]$/, '') === heading);
  assert.ok(at >= 0, heading);
  return at + 1;
}

/** The choices a cell's drop-down offers, or null when it has none. */
function choices(wb: ExcelJS.Workbook, ws: ExcelJS.Worksheet, heading: string, row: number): unknown[] | null {
  const v = ws.getCell(row, column(ws, heading)).dataValidation as ExcelJS.DataValidation | undefined;
  if (!v) return null;
  assert.equal(v.type, 'list');
  const m = /^Lists!\$([A-Z]+)\$(\d+):\$([A-Z]+)\$(\d+)$/.exec(String(v.formulae[0]));
  assert.ok(m && m[1] === m[3], String(v.formulae[0]));
  const out: unknown[] = [];
  for (let r = Number(m[2]); r <= Number(m[4]); r++) out.push(wb.getWorksheet('Lists')!.getCell(`${m[1]}${r}`).value);
  return out;
}

test('the headings are those of the design, in order', () => {
  assert.deepEqual(CONTRACT_HEADINGS, [
    'Title', 'Category', 'Counterparty', 'Owner email', 'Effective date', 'Signed date', 'Signed', 'PIC email', 'Term', 'End date', 'Current term started',
    'Renewal', 'Notice period (days)', 'Review date', 'Conditional', 'Reference', 'Department', 'Value', 'Currency', 'Document reference', 'Notes', 'Row label',
  ]);
  assert.deepEqual(OBLIGATION_HEADINGS, ['Contract', 'Type', 'Due date', 'Title', 'PIC email', 'Amount', 'Currency', 'Repeats', 'Repeat until']);
  assert.deepEqual([MAX_CONTRACTS, MAX_OBLIGATIONS], [500, 2000]);
  assert.equal(CONTRACTS_SHEET.tooMany, 'The file has more than 500 contracts. Split it into smaller files.');
  assert.equal(OBLIGATIONS_SHEET.tooMany, 'The file has more than 2,000 obligations. Split it into smaller files.');
});

test('every stored choice has its word', () => {
  assert.deepEqual(TERM_WORDS, { 'Fixed period': 'fixed', 'Open-ended': 'open', 'One-off': 'one_off' });
  assert.deepEqual(RENEWAL_WORDS, { None: 'none', 'Renews automatically': 'auto', 'By decision': 'decision' });
  assert.deepEqual(Object.keys(TYPE_WORDS), ['Payment', 'Stamp duty', 'Deliverable', 'Condition', 'Review', 'Renewal decision', 'Notice', 'Other']);
  assert.deepEqual(REPEAT_WORDS, { 'Every week': 'week', 'Every month': 'month', 'Every year': 'year' });
  assert.deepEqual([Object.values(TERM_WORDS), Object.values(RENEWAL_WORDS), Object.values(TYPE_WORDS)], [[...TERM_KINDS], [...RENEWALS], [...TYPES]]);
});

test('the template: four sheets in order, the first two with headings only, needed ones ending with "*"', async () => {
  const wb = await open(await buildUploadTemplate(LISTS));
  assert.deepEqual(wb.worksheets.map((w) => w.name), ['Contracts', 'Obligations', 'Lists', GUIDE]);
  const [contracts, obligations] = wb.worksheets;
  assert.deepEqual(headings(contracts).filter((h) => h.endsWith('*')), ['Title*', 'Category*', 'Counterparty*', 'Owner email*']);
  assert.deepEqual(headings(obligations).filter((h) => h.endsWith('*')), ['Contract*', 'Type*', 'Due date*']);
  assert.deepEqual(headings(contracts).map((h) => h.replace(/[*]$/, '')), CONTRACT_HEADINGS);
  assert.deepEqual(headings(obligations).map((h) => h.replace(/[*]$/, '')), OBLIGATION_HEADINGS);
  assert.deepEqual([contracts.actualRowCount, obligations.actualRowCount], [1, 1]);
});

test('the untouched template reads as 0 contracts and 0 obligations, and is small', async () => {
  const buffer = await buildUploadTemplate(LISTS);
  assert.deepEqual(await read(buffer), { Contracts: { rows: [], notUsed: [] }, Obligations: { rows: [], notUsed: [] } });
  assert.ok(buffer.length < 50 * 1024, String(buffer.length));
});

test('a misspelt Obligations sheet is reported as not used; an empty sheet and the template\'s own are not', async () => {
  const notUsedSheets = async (buffer: Buffer) => {
    const r = await readSheets({ originalname: 'contracts.xlsx', buffer }, [CONTRACTS_SHEET, OBLIGATIONS_SHEET], OTHER_SHEETS);
    assert.ok(!('error' in r), 'error' in r ? r.error : '');
    return r.notUsedSheets;
  };
  const template = await buildUploadTemplate(LISTS);
  assert.deepEqual(await notUsedSheets(template), []);
  const wb = await open(template);
  const misspelt = wb.getWorksheet('Obligations')!;
  misspelt.name = 'Obligation';
  misspelt.getCell('A2').value = 'A1';
  wb.addWorksheet('Sheet1');
  assert.deepEqual(await notUsedSheets(Buffer.from(await wb.xlsx.writeBuffer())), ['Obligation']);
});

test('drop-downs offer exactly the lists, down to the last row the limits allow', async () => {
  const wb = await open(await buildUploadTemplate(LISTS));
  const [contracts, obligations] = wb.worksheets;
  for (const row of [2, MAX_CONTRACTS + 1]) {
    assert.deepEqual(choices(wb, contracts, 'Category', row), LISTS.categories);
    assert.deepEqual(choices(wb, contracts, 'Department', row), LISTS.departments);
    assert.deepEqual(choices(wb, contracts, 'Currency', row), LISTS.currencies);
    assert.deepEqual(choices(wb, contracts, 'Term', row), Object.keys(TERM_WORDS));
    assert.deepEqual(choices(wb, contracts, 'Renewal', row), Object.keys(RENEWAL_WORDS));
    assert.deepEqual(choices(wb, contracts, 'Signed', row), ['Yes', 'No']);
    assert.deepEqual(choices(wb, contracts, 'Conditional', row), ['Yes', 'No']);
  }
  for (const row of [2, MAX_OBLIGATIONS + 1]) {
    assert.deepEqual(choices(wb, obligations, 'Type', row), Object.keys(TYPE_WORDS));
    assert.deepEqual(choices(wb, obligations, 'Currency', row), LISTS.currencies);
    assert.deepEqual(choices(wb, obligations, 'Repeats', row), Object.keys(REPEAT_WORDS));
  }
  assert.equal(choices(wb, contracts, 'Title', 2), null);
  assert.equal(choices(wb, contracts, 'Category', 1), null, 'not on the heading');
});

test('an empty list leaves its column without a drop-down, and the others as they are', async () => {
  const buffer = await buildUploadTemplate({ categories: ['Software'], departments: [], currencies: [] });
  const wb = await open(buffer);
  const [contracts, obligations] = wb.worksheets;
  assert.equal(choices(wb, contracts, 'Department', 2), null);
  assert.equal(choices(wb, contracts, 'Currency', 2), null);
  assert.equal(choices(wb, obligations, 'Currency', 2), null);
  assert.deepEqual(choices(wb, contracts, 'Category', 2), ['Software']);
  assert.deepEqual(choices(wb, contracts, 'Term', 2), Object.keys(TERM_WORDS));
  assert.equal((await read(buffer)).Contracts.rows.length, 0);
});

test('date columns are yyyy-mm-dd to the end of the sheet, and text columns keep what is typed or chosen', async () => {
  const wb = await open(await buildUploadTemplate(LISTS));
  const [contracts, obligations] = wb.worksheets;
  for (const h of ['Effective date', 'Signed date', 'End date', 'Current term started', 'Review date']) assert.equal(contracts.getColumn(column(contracts, h)).numFmt, 'yyyy-mm-dd', h);
  for (const h of ['Due date', 'Repeat until']) assert.equal(obligations.getColumn(column(obligations, h)).numFmt, 'yyyy-mm-dd', h);
  for (const h of ['Reference', 'Category', 'Row label']) assert.equal(contracts.getColumn(column(contracts, h)).numFmt, '@', h);
  assert.equal(obligations.getColumn(column(obligations, 'Contract')).numFmt, '@');
});

test('the guidance names every column, whether it is needed and what a blank means, with an example of each kind of row', async () => {
  const wb = await open(await buildUploadTemplate(LISTS));
  const rows: string[][] = [];
  wb.getWorksheet(GUIDE)!.eachRow((r) => void rows.push((r.values as unknown[]).slice(1).map((v) => String(v ?? ''))));
  const contractsAt = rows.findIndex((r) => r[0] === 'Contracts sheet');
  const obligationsAt = rows.findIndex((r) => r[0] === 'Obligations sheet');
  assert.ok(contractsAt > 0 && obligationsAt > contractsAt);
  // Under each title comes the table's own heading row, then one row per column.
  const table = (at: number, n: number) => rows.slice(at + 2, at + 2 + n);
  assert.deepEqual(table(contractsAt, CONTRACT_HEADINGS.length).map((r) => r[0].replace(/[*]$/, '')), CONTRACT_HEADINGS);
  assert.deepEqual(table(obligationsAt, OBLIGATION_HEADINGS.length).map((r) => r[0].replace(/[*]$/, '')), OBLIGATION_HEADINGS);
  const row = (at: number, h: string) => rows.slice(at).find((r) => r[0].replace(/[*]$/, '') === h)!;
  assert.deepEqual(row(contractsAt, 'Title').slice(0, 3), ['Title*', 'Yes', 'Needs fixing']);
  assert.deepEqual(row(contractsAt, 'Effective date').slice(1, 3), ['This or Signed date', 'The signed date is used']);
  assert.deepEqual(row(contractsAt, 'Value').slice(1, 3), ['No', 'Not provided, never zero']);
  assert.deepEqual(row(obligationsAt, 'PIC email').slice(1, 3), ['No', "The contract's PIC"]);
  const all = rows.flat().join('\n');
  for (const words of ['Set these people up in Kainow first', '2 MB, 500 contracts and 2,000 obligations', 'never guesses between day and month']) assert.ok(all.includes(words), words);
});

test('the worked examples use the choices and dates the sheets accept', () => {
  const words: Record<string, string[]> = {
    Term: Object.keys(TERM_WORDS), Renewal: Object.keys(RENEWAL_WORDS), Type: Object.keys(TYPE_WORDS), Repeats: Object.keys(REPEAT_WORDS), Signed: ['Yes', 'No'], Conditional: ['Yes', 'No'],
  };
  for (const [columns, examples] of [[CONTRACT_COLUMNS, 3], [OBLIGATION_COLUMNS, 1]] as const) {
    for (const c of columns) {
      assert.equal(c.examples.length, examples, c.heading);
      for (const e of c.examples) {
        if (c.required) assert.notEqual(e, '', c.heading);
        if (e !== '' && c.kind === 'date') assert.ok(isDate(e), `${c.heading}: ${e}`);
        if (e !== '' && words[c.heading]) assert.ok(words[c.heading].includes(e), `${c.heading}: ${e}`);
      }
    }
  }
  assert.deepEqual(CONTRACT_COLUMNS.find((c) => c.heading === 'Term')!.examples, Object.keys(TERM_WORDS));
});

const fixRow = (cells: Record<string, string>, toFix: string): FixRow => ({ cells, toFix });

test('a fix file read back gives the same rows, without "To fix" among the headings not used', async () => {
  const full = Object.fromEntries(CONTRACT_HEADINGS.map((h) => [h, `${h} <&"'>`]));
  const contracts = [
    fixRow({ ...full, 'End date': '2027-03-31', 'Signed date': '03/04/2027', 'Review date': '2027-02-30', 'Effective date': '1899-12-31', Value: '1,200.50', Reference: '0012', Notes: 'Two\nlines' }, 'Owner email: not an active user from the organisation'),
    fixRow({ Title: 'Licence', Category: 'Not in the list' }, 'Category: choose one you handle'),
  ];
  const obligations = [fixRow({ Contract: '0012', Type: 'Payment', 'Due date': '2027-01-29' }, 'Amount')];
  const sheets = await read(await buildFixFile(contracts, obligations, LISTS));
  const blank = (hs: readonly string[]) => Object.fromEntries(hs.map((h) => [h, '']));
  assert.deepEqual(sheets.Contracts, { rows: contracts.map((r, i) => ({ line: i + 2, cells: { ...blank(CONTRACT_HEADINGS), ...r.cells } })), notUsed: [] });
  assert.deepEqual(sheets.Obligations, { rows: [{ line: 2, cells: { ...blank(OBLIGATION_HEADINGS), ...obligations[0].cells } }], notUsed: [] });
});

test('the fix file has the layout of the template, with "To fix" last', async () => {
  const wb = await open(await buildFixFile([fixRow({ Title: 'A' }, 'Title: too short')], [], LISTS));
  assert.deepEqual(wb.worksheets.map((w) => w.name), ['Contracts', 'Obligations', 'Lists', GUIDE]);
  const [contracts, obligations] = wb.worksheets;
  assert.equal(headings(contracts).at(-1), 'To fix');
  assert.equal(headings(obligations).at(-1), 'To fix');
  assert.equal(contracts.getCell(2, column(contracts, 'To fix')).value, 'Title: too short');
  assert.deepEqual(choices(wb, contracts, 'Category', 2), LISTS.categories);
});

test('only a valid date in a date column becomes a real date', async () => {
  const wb = await open(await buildFixFile([fixRow({ 'End date': '2027-03-31', 'Signed date': '31/03/2027', 'Review date': '2027-02-30', 'Effective date': '1899-12-31', Title: '2027-03-31' }, '')], [], LISTS));
  const ws = wb.worksheets[0];
  const cell = (h: string) => ws.getCell(2, column(ws, h));
  assert.deepEqual(cell('End date').value, new Date(Date.UTC(2027, 2, 31)));
  assert.equal(cell('End date').numFmt, 'yyyy-mm-dd');
  assert.equal(cell('Signed date').value, '31/03/2027');
  assert.equal(cell('Review date').value, '2027-02-30');
  assert.equal(cell('Effective date').value, '1899-12-31', 'Excel has no dates before 1900');
  assert.equal(cell('Title').value, '2027-03-31');
});

test('text is never a formula or a link, in any column or list', async () => {
  const active = ['=1+1', '+1+1', '-1+1', '@SUM(A1)', '=HYPERLINK("https://example.org","x")', 'https://example.org'];
  const contracts = active.map((v) => fixRow(Object.fromEntries(CONTRACT_HEADINGS.map((h) => [h, v])), v));
  const wb = await open(await buildFixFile(contracts, [fixRow(Object.fromEntries(OBLIGATION_HEADINGS.map((h) => [h, '=1+1'])), '=1+1')], { categories: active, departments: active, currencies: active }));
  for (const ws of wb.worksheets) {
    ws.eachRow((row) => row.eachCell((cell) => assert.equal(cell.type, ExcelJS.ValueType.String, `${ws.name} ${cell.address}`)));
  }
  const ws = wb.worksheets[0];
  active.forEach((v, i) => {
    for (let col = 1; col <= CONTRACT_HEADINGS.length + 1; col++) {
      const cell = ws.getCell(i + 2, col);
      assert.equal(cell.value, v);
      // Text format keeps it text when the person opens the cell and presses Enter.
      if (/^[=+\-@]/.test(v)) assert.equal(cell.numFmt, '@', cell.address);
    }
  });
  assert.equal(wb.getWorksheet('Lists')!.getCell('A2').numFmt, '@');
});

test('a long "To fix" is cut to what an Excel cell can hold', async () => {
  const wb = await open(await buildFixFile([fixRow({ Title: 'A' }, 'Obligations row 14: Due date missing. '.repeat(2000))], [], LISTS));
  const ws = wb.worksheets[0];
  assert.equal(String(ws.getCell(2, column(ws, 'To fix')).value).length, MAX_CELL_TEXT);
});
