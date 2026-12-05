import assert from 'node:assert/strict';
import { test } from 'node:test';
import ExcelJS from 'exceljs';
import { IMPORT_HEADINGS, readImportFile } from './parse';

const csv = (text: string, name = 'tasks.csv') => ({ originalname: name, buffer: Buffer.from(text, 'utf8') });

async function xlsx(build: (wb: ExcelJS.Workbook) => void, name = 'tasks.xlsx') {
  const wb = new ExcelJS.Workbook();
  build(wb);
  return { originalname: name, buffer: Buffer.from(await wb.xlsx.writeBuffer()) };
}

test('the headings the importer knows', () => {
  assert.deepEqual(IMPORT_HEADINGS, ['Ref', 'Task', 'Description', 'Subtask of', 'Assignee email', 'Due date', 'Planned start', 'Starts after', 'Estimate', 'Milestone']);
});

test('csv: headings in any order, any case, unknown ones ignored, line is the row number', async () => {
  const r = await readImportFile(csv('\uFEFFdue date , TASK,Colour\n2026-12-10,Paint,red\n'), 500);
  assert.ok(!('error' in r));
  assert.deepEqual(r.headings, ['Due date', 'Task']);
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].line, 2);
  assert.equal(r.rows[0].cells['Task'], 'Paint');
  assert.equal(r.rows[0].cells['Due date'], '2026-12-10');
  assert.equal(r.rows[0].cells['Colour'], undefined);
  assert.equal(r.rows[0].cells['Ref'], '');
});

test('csv: blank rows are skipped and not counted', async () => {
  const r = await readImportFile(csv('Task\nA\n\n,\nB\n'), 500);
  assert.ok(!('error' in r));
  assert.deepEqual(r.rows.map((x) => [x.line, x.cells['Task']]), [[2, 'A'], [5, 'B']]);
});

test('other extensions are refused', async () => {
  assert.deepEqual(await readImportFile(csv('x', 'tasks.xls'), 500), { error: 'Choose an .xlsx or .csv file.' });
  assert.deepEqual(await readImportFile(csv('x', 'tasks'), 500), { error: 'Choose an .xlsx or .csv file.' });
});

test('2 MB is accepted, 2 MB and one byte is refused', async () => {
  const big = { originalname: 'a.csv', buffer: Buffer.alloc(2 * 1024 * 1024 + 1, 0x41) };
  assert.deepEqual(await readImportFile(big, 500), { error: 'The file is larger than 2 MB.' });
  const ok = await readImportFile({ originalname: 'a.csv', buffer: Buffer.concat([Buffer.from('Task\n'), Buffer.alloc(2 * 1024 * 1024 - 5, 0x41)]) }, 500);
  assert.ok(!('error' in ok));
});

test('one row over the limit is refused; the limit plus blank rows is accepted', async () => {
  const lines = (n: number) => Array.from({ length: n }, (_, i) => `Task ${i + 1}`).join('\n');
  assert.deepEqual(
    await readImportFile(csv(`Task\n${lines(501)}`), 500),
    { error: 'The file has more than 500 rows. Split it, or ask an Enterprise Administrator about the limit.' },
  );
  const r = await readImportFile(csv(`Task\n${lines(500)}\n\n\n,\n`), 500);
  assert.ok(!('error' in r));
  assert.equal(r.rows.length, 500);
});

test('a file without a Task heading is refused', async () => {
  const r = await readImportFile(csv('Name\nx\n'), 500);
  assert.deepEqual(r, { error: 'The first row needs a "Task" heading.' });
});

test('xlsx: a formula gives its stored result, never its evaluation', async () => {
  const f = await xlsx((wb) => {
    const ws = wb.addWorksheet('Tasks');
    ws.addRow(['Task', 'Description', 'Estimate']);
    ws.addRow(['Sum', { formula: '1+1', result: 2 }, { formula: '1+2' }]);
  });
  const r = await readImportFile(f, 500);
  assert.ok(!('error' in r));
  assert.equal(r.rows[0].cells['Description'], '2');
  assert.equal(r.rows[0].cells['Estimate'], '');
});

test('xlsx: a hidden first sheet is skipped', async () => {
  const f = await xlsx((wb) => {
    const hidden = wb.addWorksheet('Hidden');
    hidden.state = 'hidden';
    hidden.addRow(['Task']);
    hidden.addRow(['From the hidden sheet']);
    const shown = wb.addWorksheet('Shown');
    shown.addRow(['Task']);
    shown.addRow(['From the shown sheet']);
  });
  const r = await readImportFile(f, 500);
  assert.ok(!('error' in r));
  assert.equal(r.rows[0].cells['Task'], 'From the shown sheet');
});

test('xlsx: an Excel date reads as YYYY-MM-DD, numbers and text as written', async () => {
  const f = await xlsx((wb) => {
    const ws = wb.addWorksheet('Tasks');
    ws.addRow(['Task', 'Due date', 'Estimate', 'Ref']);
    const row = ws.addRow(['Dated', new Date(Date.UTC(2026, 11, 10)), 1.5, 'A1']);
    row.getCell(2).numFmt = 'dd/mm/yyyy';
  });
  const r = await readImportFile(f, 500);
  assert.ok(!('error' in r));
  assert.equal(r.rows[0].cells['Due date'], '2026-12-10');
  assert.equal(r.rows[0].cells['Estimate'], '1.5');
  assert.equal(r.rows[0].cells['Ref'], 'A1');
  assert.equal(r.rows[0].line, 2);
});

test('xlsx: a file that is not a workbook is refused in plain words', async () => {
  const r = await readImportFile({ originalname: 'a.xlsx', buffer: Buffer.from('not a zip') }, 500);
  assert.deepEqual(r, { error: 'The file could not be read as an .xlsx file.' });
});
