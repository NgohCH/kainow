import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deflateRawSync } from 'node:zlib';
import ExcelJS from 'exceljs';
import { _xlsxLoader } from './parse';
import { MAX_CELL_TEXT, readSheets, type SheetSpec } from './sheets';
import { verifiedXlsx } from './zip-limits';

const CONTRACTS: SheetSpec = {
  name: 'Contracts',
  headings: ['Title', 'Counterparty', 'End date', 'Value'],
  required: ['Title', 'Counterparty'],
  ignored: ['To fix'],
  maxRows: 500,
  tooMany: 'The file has more than 500 contracts. Split it into smaller files.',
};
const OBLIGATIONS: SheetSpec = {
  name: 'Obligations',
  headings: ['Contract', 'Due date'],
  required: ['Contract'],
  optional: true,
  maxRows: 2000,
  tooMany: 'The file has more than 2,000 obligations. Split it into smaller files.',
};
const SPECS = [CONTRACTS, OBLIGATIONS];

type File = { originalname: string; buffer: Buffer };

async function xlsx(build: (wb: ExcelJS.Workbook) => void): Promise<File> {
  const wb = new ExcelJS.Workbook();
  build(wb);
  return { originalname: 'contracts.xlsx', buffer: Buffer.from(await wb.xlsx.writeBuffer()) };
}

/** A file with only a Contracts sheet, holding these rows. */
const contracts = (rows: unknown[][], more?: (ws: ExcelJS.Worksheet) => void): Promise<File> =>
  xlsx((wb) => {
    const ws = wb.addWorksheet('Contracts');
    ws.addRows(rows);
    more?.(ws);
  });

async function read(file: File) {
  const r = await readSheets(file, SPECS);
  assert.ok(!('error' in r), 'error' in r ? r.error : '');
  return r.sheets;
}

const refused = async (file: File, error: string): Promise<void> => assert.deepEqual(await readSheets(file, SPECS), { error });

test('sheets and headings are found in any order and case, with or without "*"', async () => {
  const sheets = await read(
    await xlsx((wb) => {
      wb.addWorksheet('Other').addRow(['Title', 'Nothing to do with it']);
      wb.addWorksheet(' OBLIGATIONS').addRows([['due DATE', 'contract *'], ['2027-01-29', 'A1']]);
      wb.addWorksheet('contracts').addRows([
        [' counterparty*', 'End  date', { richText: [{ text: 'Ti' }, { font: { bold: true }, text: 'tle' }, { text: ' *' }] }],
        ['Vendor A', '2027-03-31', ' Licence '],
      ]);
    }),
  );
  assert.deepEqual(sheets, {
    Contracts: { rows: [{ line: 2, cells: { Title: 'Licence', Counterparty: 'Vendor A', 'End date': '2027-03-31', Value: '' } }], notUsed: [] },
    Obligations: { rows: [{ line: 2, cells: { Contract: 'A1', 'Due date': '2027-01-29' } }], notUsed: [] },
  });
});

test('sheets with content that no spec names are listed in order, except the ignored ones and empty ones', async () => {
  const file = await xlsx((wb) => {
    wb.addWorksheet('Old list').getCell('D9').value = 'x';
    wb.addWorksheet('contracts').addRow(['Title', 'Counterparty']);
    wb.addWorksheet('Obligation').addRow(['A1']);
    wb.addWorksheet('Sheet1');
    wb.addWorksheet('Sheet2').getCell('A1').value = ' ';
    wb.addWorksheet('LISTS').addRow(['Category']);
    const hidden = wb.addWorksheet('Hidden');
    hidden.state = 'hidden';
    hidden.addRow([0]);
  });
  const r = await readSheets(file, SPECS, ['Lists']);
  assert.ok(!('error' in r));
  assert.deepEqual(r.notUsedSheets, ['Old list', 'Obligation', 'Hidden']);
});

test('a missing optional sheet has no rows',async () => {
  const sheets = await read(await contracts([['Title', 'Counterparty']]));
  assert.deepEqual(sheets, { Contracts: { rows: [], notUsed: [] }, Obligations: { rows: [], notUsed: [] } });
});

test('line is the spreadsheet row; blank rows are skipped and not counted', async () => {
  const many = Array.from({ length: 499 }, (_, i) => [`T${i}`, 'Vendor A']);
  const { Contracts } = await read(await contracts([['Title', 'Counterparty'], [], ['First', 'Vendor A'], [' ', ''], ...many]));
  assert.equal(Contracts.rows.length, 500);
  assert.equal(Contracts.rows[0].line, 3);
  assert.equal(Contracts.rows[1].line, 5);
});

test('an Excel date reads as 2027-03-31, and a formula as its stored value', async () => {
  const day = new Date(Date.UTC(2027, 2, 31));
  const { Contracts } = await read(
    await contracts(
      [
        ['Title', 'Counterparty', 'End date', 'Value'],
        [{ formula: '"a"&"b"', result: 'ab' }, 'Vendor A', day, { formula: '1+1', result: 7 }],
        ['No stored value', 'Vendor A', { formula: 'C2', result: day }, { formula: '1+1' }],
      ],
      (ws) => {
        ws.getCell('C2').numFmt = 'dd/mm/yyyy';
        ws.getCell('C3').numFmt = 'dd/mm/yyyy';
      },
    ),
  );
  assert.deepEqual(Contracts.rows.map((r) => r.cells), [
    { Title: 'ab', Counterparty: 'Vendor A', 'End date': '2027-03-31', Value: '7' },
    { Title: 'No stored value', Counterparty: 'Vendor A', 'End date': '2027-03-31', Value: '' },
  ]);
});

test('an Excel error is kept as its code, so it never passes for a blank cell', async () => {
  const { Contracts } = await read(
    await contracts([['Title', 'Counterparty', 'End date', 'Value'], ['A', 'Vendor A', { formula: 'NA()', result: { error: '#N/A' } }, { error: '#REF!' }]]),
  );
  assert.equal(Contracts.rows[0].cells['End date'], '#N/A');
  assert.equal(Contracts.rows[0].cells['Value'], '#REF!');
});

test('a linked email address reads as its text', async () => {
  const { Contracts } = await read(await contracts([['Title', 'Counterparty'], ['A', { text: 'ada@example.org', hyperlink: 'mailto:ada@example.org' }]]));
  assert.equal(Contracts.rows[0].cells['Counterparty'], 'ada@example.org');
});

test('an unknown heading comes back in notUsed, an ignored one does not', async () => {
  const { Contracts } = await read(
    await contracts([
      ['Title', 'Contrparty', 'Counterparty', 'To fix', 'constructor', null, 'Contrparty'],
      ['A', 'x', 'Vendor A', 'y', 'z'],
      [null, 'only here', null, 'and here'],
    ]),
  );
  assert.deepEqual(Contracts.notUsed, ['Contrparty', 'constructor']);
  assert.deepEqual(Contracts.rows, [{ line: 2, cells: { Title: 'A', Counterparty: 'Vendor A', 'End date': '', Value: '' } }]);
});

test('hidden sheets and hidden rows are read: nothing is left out unseen', async () => {
  const sheets = await read(
    await xlsx((wb) => {
      const ws = wb.addWorksheet('Contracts');
      ws.addRows([['Title', 'Counterparty'], ['A', 'Vendor A'], ['B', 'Vendor A']]);
      ws.getRow(3).hidden = true;
      const hidden = wb.addWorksheet('Obligations');
      hidden.state = 'hidden';
      hidden.addRows([['Contract'], ['A1']]);
    }),
  );
  assert.deepEqual(sheets.Contracts.rows.map((r) => r.cells['Title']), ['A', 'B']);
  assert.equal(sheets.Obligations.rows.length, 1);
});

test('a merged cell gives its value to its first cell only', async () => {
  const { Contracts } = await read(
    await contracts([['Title', 'Counterparty', 'End date'], ['A', 'Vendor A'], [null, 'Partner B']], (ws) => {
      ws.mergeCells('A2:A4');
      ws.mergeCells('C1:D1');
    }),
  );
  assert.deepEqual(Contracts.rows.map((r) => [r.line, r.cells['Title'], r.cells['Counterparty']]), [[2, 'A', 'Vendor A'], [3, '', 'Partner B']]);
});

test('text longer than an Excel cell can hold is cut there', async () => {
  const { Contracts } = await read(await contracts([['Title', 'Counterparty'], ['x'.repeat(MAX_CELL_TEXT + 5), 'Vendor A']]));
  assert.equal(Contracts.rows[0].cells['Title'].length, 32_767);
});

test('only .xlsx, up to 2 MB', async () => {
  const { buffer } = await contracts([['Title', 'Counterparty']]);
  for (const originalname of ['contracts.csv', 'contracts.xls', 'contracts']) await refused({ originalname, buffer }, 'Choose an .xlsx file made from the template.');
  await read({ originalname: 'CONTRACTS.XLSX', buffer });
  await refused({ originalname: 'a.xlsx', buffer: Buffer.alloc(2 * 1024 * 1024 + 1) }, 'The file is larger than 2 MB.');
  await refused({ originalname: 'a.xlsx', buffer: Buffer.alloc(2 * 1024 * 1024) }, "This file isn't a readable .xlsx file.");
});

test('a missing sheet, a missing heading and a heading twice are refused', async () => {
  await refused(await xlsx((wb) => void wb.addWorksheet('Sheet1').addRow(['Title', 'Counterparty'])), 'The file has no sheet named Contracts. Use the template.');
  await refused(await contracts([['Counterparty'], ['Vendor A']]), 'The Contracts sheet needs a "Title" heading.');
  await refused(await contracts([]), 'The Contracts sheet needs a "Title" heading.');
  await refused(await contracts([['Title', 'Counterparty', 'title *']]), 'The heading Title appears twice on the Contracts sheet.');
  await refused(
    await xlsx((wb) => {
      wb.addWorksheet('Contracts').addRow(['Title', 'Counterparty']);
      wb.addWorksheet('Obligations').addRow(['Due date']);
    }),
    'The Obligations sheet needs a "Contract" heading.',
  );
});

test('two sheets whose names differ only in spaces are refused, not chosen between', async () => {
  await refused(
    await xlsx((wb) => {
      for (const name of ['Contracts', 'Contracts ']) wb.addWorksheet(name).addRow(['Title', 'Counterparty']);
    }),
    'The file has two sheets named Contracts. Keep one.',
  );
});

test('one row over a limit is refused; the limit itself is accepted', async () => {
  const build = (n: number, m: number) =>
    xlsx((wb) => {
      wb.addWorksheet('Contracts').addRows([['Title', 'Counterparty'], ...Array.from({ length: n }, (_, i) => [`T${i}`, 'Vendor A'])]);
      wb.addWorksheet('Obligations').addRows([['Contract'], ...Array.from({ length: m }, (_, i) => [`T${i}`])]);
    });
  await refused(await build(501, 0), 'The file has more than 500 contracts. Split it into smaller files.');
  await refused(await build(1, 2001), 'The file has more than 2,000 obligations. Split it into smaller files.');
  const sheets = await read(await build(500, 2000));
  assert.deepEqual([sheets.Contracts.rows.length, sheets.Obligations.rows.length], [500, 2000]);
});

/** A zip built by hand, as in parse.test.ts: entries are [name, deflated bytes, declared uncompressed size]. */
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

/** The same workbook with `from` replaced by `to` in its parts; each `from` must be there. */
function patched(file: File, changes: Array<[from: string, to: string]>): File {
  const v = verifiedXlsx(file.buffer);
  assert.ok('buffer' in v);
  const left = new Set(changes.map(([from]) => from));
  const entries: Array<[string, Buffer, number]> = [];
  // The verified copy holds stored parts only: local header, name, bytes.
  for (let at = 0; v.buffer.readUInt32LE(at) === 0x04034b50; ) {
    const start = at + 30 + v.buffer.readUInt16LE(at + 26);
    const end = start + v.buffer.readUInt32LE(at + 22);
    let xml = v.buffer.toString('utf8', start, end);
    for (const [from, to] of changes) {
      if (!xml.includes(from)) continue;
      xml = xml.replace(from, () => to);
      left.delete(from);
    }
    entries.push([v.buffer.toString('utf8', at + 30, start), deflateRawSync(Buffer.from(xml)), Buffer.byteLength(xml)]);
    at = end;
  }
  assert.deepEqual([...left], []);
  return { ...file, buffer: craftZip(entries) };
}

test('drop-downs, merged cells, columns and names as large as a sheet, or larger, are not expanded', { timeout: 20_000 }, async () => {
  const small = await xlsx((wb) => {
    const ws = wb.addWorksheet('Contracts');
    ws.addRows([['Title', 'Counterparty'], ['A', 'Vendor A'], ['B', 'Vendor A']]);
    ws.getCell('F6').dataValidation = { type: 'list', formulae: ['$A$1:$A$2'] };
    ws.mergeCells('Y8:Z9');
    ws.getColumn(3).width = 33;
    wb.definedNames.add('Contracts!$Y$8', 'Everything');
  });
  const { Contracts } = await read(
    patched(small, [
      ['sqref="F6"', 'sqref="A2:XFD1048576"'],
      ['<mergeCell ref="Y8:Z9"', '<mergeCell ref="A2:XFD1048576"'],
      ['min="3" max="3"', 'min="3" max="999999999"'],
      ['$Y$8', '$A$1:$XFD$1048576'],
      ['<row r="3"', '<row r="4000000000"'],
    ]),
  );
  assert.deepEqual(Contracts.rows.map((r) => r.line), [2]);
});

async function refusedUnread(buffer: Buffer, error: string): Promise<void> {
  const real = _xlsxLoader.load;
  let called = false;
  _xlsxLoader.load = async () => { called = true; throw new Error('should not be reached'); };
  try {
    await refused({ originalname: 'a.xlsx', buffer }, error);
    assert.equal(called, false, 'the workbook library must not see the file');
  } finally {
    _xlsxLoader.load = real;
  }
}

test('oversized and malformed files are refused before exceljs sees them, without .csv advice', async () => {
  const unreadable = "This file isn't a readable .xlsx file.";
  const size = 30 * 1024 * 1024;
  const zeros = deflateRawSync(Buffer.alloc(size));
  const x = deflateRawSync(Buffer.from('x'));
  await refusedUnread(craftZip([['xl/worksheets/sheet1.xml', zeros, size]]), 'The spreadsheet expands to more than 20 MB. Save it with fewer sheets or rows.');
  await refusedUnread(craftZip(Array.from({ length: 1001 }, (_, i) => [`p${i}.xml`, x, 1])), 'The spreadsheet has too many parts to read. Save it again as a plain .xlsx.');
  await refusedUnread(Buffer.from('not a zip at all, just words'), unreadable);
  const lyingCount = craftZip([['a.xml', x, 1], ['b.xml', zeros, size]]);
  lyingCount.writeUInt16LE(1, lyingCount.length - 22 + 8);
  lyingCount.writeUInt16LE(1, lyingCount.length - 22 + 10);
  await refusedUnread(lyingCount, unreadable);
  await refusedUnread(Buffer.concat([Buffer.alloc(64, 0x41), craftZip([['a.xml', x, 1]])]), unreadable);
  await refusedUnread(craftZip([['b.xml', zeros, 1]]), unreadable);
});

test('a zip that is not a workbook is refused in plain words', async () => {
  const broken = Buffer.from('<workbook><sheets></workbook>');
  await refused({ originalname: 'a.xlsx', buffer: craftZip([['xl/workbook.xml', deflateRawSync(broken), broken.length]]) }, "This file isn't a readable .xlsx file.");
});
