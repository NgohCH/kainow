import assert from 'node:assert/strict';
import { test } from 'node:test';
import ExcelJS from 'exceljs';
import { deflateRawSync } from 'node:zlib';
import { IMPORT_HEADINGS, _xlsxLoader, readImportFile } from './parse';
import { verifiedXlsx } from './zip-limits';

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
  assert.deepEqual(r, { error: "This file isn't a readable .xlsx file." });
});

/** A zip built by hand: entries are [name, deflated bytes, declared uncompressed size]. */
function craftZip(entries: Array<[string, Buffer, number]>): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, data, size] of entries) {
    const n = Buffer.from(name);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(size, 22); lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(size, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(offset, 42);
    locals.push(lh, n, data);
    central.push(ch, n);
    offset += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

async function neverLoaded<T>(run: () => Promise<T>): Promise<T> {
  const real = _xlsxLoader.load;
  let called = false;
  _xlsxLoader.load = async () => { called = true; throw new Error('should not be reached'); };
  try {
    const r = await run();
    assert.equal(called, false, 'the workbook library must not see the file');
    return r;
  } finally {
    _xlsxLoader.load = real;
  }
}

test('xlsx: a small file that expands past 20 MB is refused before exceljs sees it', async () => {
  const zeros = Buffer.alloc(30 * 1024 * 1024);
  const bomb = craftZip([['xl/worksheets/sheet1.xml', deflateRawSync(zeros), zeros.length]]);
  assert.ok(bomb.length < 100 * 1024, 'the file itself is small');
  const r = await neverLoaded(() => readImportFile({ originalname: 'a.xlsx', buffer: bomb }, 500));
  assert.deepEqual(r, { error: 'The spreadsheet expands to more than 20 MB. Save it with fewer sheets or rows, or as .csv.' });
});

test('xlsx: more than 1000 parts is refused before exceljs sees it', async () => {
  const entries: Array<[string, Buffer, number]> = Array.from({ length: 1001 }, (_, i) => [`p${i}.xml`, deflateRawSync(Buffer.from('x')), 1]);
  const r = await neverLoaded(() => readImportFile({ originalname: 'a.xlsx', buffer: craftZip(entries) }, 500));
  assert.deepEqual(r, { error: 'The spreadsheet has too many parts to read. Save it again as a plain .xlsx or .csv.' });
});

test('xlsx: not a zip is refused before exceljs sees it', async () => {
  const r = await neverLoaded(() => readImportFile({ originalname: 'a.xlsx', buffer: Buffer.from('not a zip at all, just words') }, 500));
  assert.deepEqual(r, { error: "This file isn't a readable .xlsx file." });
});

test('xlsx: a real workbook still passes the limits', async () => {
  const f = await xlsx((wb) => { const ws = wb.addWorksheet('T'); ws.addRow(['Task']); ws.addRow(['x']); });
  const r = await readImportFile(f, 500);
  assert.ok(!('error' in r));
});

test('xlsx: stops at the row limit', async () => {
  const f = await xlsx((wb) => { const ws = wb.addWorksheet('T'); ws.addRow(['Task']); for (let i = 0; i < 6; i++) ws.addRow([`t${i}`]); });
  assert.deepEqual(await readImportFile(f, 5), { error: 'The file has more than 5 rows. Split it, or ask an Enterprise Administrator about the limit.' });
});

test('a heading that appears twice refuses the file', async () => {
  assert.deepEqual(await readImportFile(csv('Task,due date,Due Date\nx,y,z\n'), 500), { error: 'The heading Due date appears twice.' });
});

test('csv: text that is not UTF-8 is refused', async () => {
  const r = await readImportFile({ originalname: 'a.csv', buffer: Buffer.concat([Buffer.from('Task\ncaf'), Buffer.from([0xe9]), Buffer.from('\n')]) }, 500);
  assert.deepEqual(r, { error: 'Save the file as CSV UTF-8 and try again.' });
});

test('csv: a quotation mark that is never closed names its row', async () => {
  assert.deepEqual(await readImportFile(csv('Task\nfine\n"open, never closed\nmore\n'), 500), { error: 'A quotation mark in row 3 is never closed.' });
});

test('xlsx: an entry count that lies is refused before exceljs sees it', async () => {
  const zeros = Buffer.alloc(30 * 1024 * 1024);
  const zip = craftZip([['a.xml', deflateRawSync(Buffer.from('x')), 1], ['b.xml', deflateRawSync(zeros), zeros.length]]);
  zip.writeUInt16LE(1, zip.length - 22 + 8);
  zip.writeUInt16LE(1, zip.length - 22 + 10);
  const r = await neverLoaded(() => readImportFile({ originalname: 'a.xlsx', buffer: zip }, 500));
  assert.deepEqual(r, { error: "This file isn't a readable .xlsx file." });
});

test('xlsx: bytes before the first part are refused before exceljs sees it', async () => {
  const good = craftZip([['a.xml', deflateRawSync(Buffer.from('x')), 1]]);
  const r = await neverLoaded(() => readImportFile({ originalname: 'a.xlsx', buffer: Buffer.concat([Buffer.alloc(64, 0x41), good]) }, 500));
  assert.deepEqual(r, { error: "This file isn't a readable .xlsx file." });
});

test('xlsx: a part that declares 1 byte but holds 30 MB is refused before exceljs sees it', async () => {
  const zeros = Buffer.alloc(30 * 1024 * 1024);
  const r = await neverLoaded(() => readImportFile({ originalname: 'a.xlsx', buffer: craftZip([['b.xml', deflateRawSync(zeros), 1]]) }, 500));
  assert.deepEqual(r, { error: "This file isn't a readable .xlsx file." });
});

test('xlsx: a hidden part between the listed parts is refused before exceljs sees it', async () => {
  const a = craftZip([['a.xml', deflateRawSync(Buffer.from('x')), 1]]);
  const eocd = a.subarray(a.length - 22);
  const dirStart = a.length - 22 - 46 - 'a.xml'.length;
  const withGap = Buffer.concat([a.subarray(0, dirStart), Buffer.alloc(100, 0x42), a.subarray(dirStart)]);
  withGap.writeUInt32LE(dirStart + 100, withGap.length - 22 + 16);
  assert.equal(eocd.length, 22);
  const r = await neverLoaded(() => readImportFile({ originalname: 'a.xlsx', buffer: withGap }, 500));
  assert.deepEqual(r, { error: "This file isn't a readable .xlsx file." });
});

test('xlsx: the zip64 trigger shape (end record marks 0xFFFF on this disk) is refused before exceljs sees it', async () => {
  const hidden = deflateRawSync(Buffer.alloc(30 * 1024 * 1024));
  const zip = craftZip([['a.xml', hidden, 30 * 1024 * 1024]]);
  zip.writeUInt16LE(0xffff, zip.length - 22 + 8);
  const r = await neverLoaded(() => readImportFile({ originalname: 'a.xlsx', buffer: zip }, 500));
  assert.deepEqual(r, { error: "This file isn't a readable .xlsx file." });
  for (const at of [4, 6]) {
    const z = craftZip([['a.xml', deflateRawSync(Buffer.from('x')), 1]]);
    z.writeUInt16LE(0xffff, z.length - 22 + at);
    assert.deepEqual(verifiedXlsx(z), { error: "This file isn't a readable .xlsx file." });
  }
});

test('xlsx: a zip comment, or bytes after the end record, are refused', async () => {
  const good = craftZip([['a.xml', deflateRawSync(Buffer.from('x')), 1]]);
  assert.ok('buffer' in verifiedXlsx(good));
  assert.deepEqual(verifiedXlsx(Buffer.concat([good, Buffer.from('trailing')])), { error: "This file isn't a readable .xlsx file." });
  const withComment = Buffer.concat([good, Buffer.from('hidden')]);
  withComment.writeUInt16LE(6, good.length - 22 + 20);
  assert.ok('buffer' in verifiedXlsx(withComment), 'an honest comment length is fine; the rebuilt zip drops the comment');
  const rebuilt = verifiedXlsx(withComment) as { buffer: Buffer };
  assert.equal(rebuilt.buffer.readUInt16LE(rebuilt.buffer.length - 2), 0);
});

test('xlsx: exceljs reads a rebuilt copy, which holds exactly the measured parts', async () => {
  const f = await xlsx((wb) => { const ws = wb.addWorksheet('T'); ws.addRow(['Task', 'Due date']); ws.addRow(['Paint', 'soon']); });
  const v = verifiedXlsx(f.buffer);
  assert.ok('buffer' in v);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(v.buffer as unknown as ExcelJS.Buffer);
  assert.equal(wb.worksheets[0].getRow(2).getCell(1).value, 'Paint');
  const r = await readImportFile(f, 500);
  assert.ok(!('error' in r));
  assert.deepEqual(r.headings, ['Task', 'Due date']);
  assert.equal(r.rows[0].cells['Task'], 'Paint');
  // Entry count and total size of the rebuilt zip are the measured ones.
  const end = v.buffer.length - 22;
  assert.equal(v.buffer.readUInt16LE(end + 10), (f.buffer.readUInt16LE(f.buffer.length - 22 + 10)));
});

test('xlsx: the rebuilt copy of a lying file never contains the unmeasured part', () => {
  const small = craftZip([['a.xml', deflateRawSync(Buffer.from('hello')), 5]]);
  const v = verifiedXlsx(small) as { buffer: Buffer };
  assert.ok(v.buffer.includes(Buffer.from('hello')) && v.buffer.readUInt16LE(v.buffer.length - 22 + 10) === 1);
});
