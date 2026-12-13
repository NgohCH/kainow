// Limits for reading uploaded Excel files in the task import: an .xlsx is read away from the API thread, within the
// reader's time and memory limits.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { NS, REL, slowStyles, taskBook, zipOf } from '../testing/workbooks';
import { _xlsxLoader, readImportFile, readImportXlsxHere } from './parse';
import { XLSX_LIMITS, XLSX_TOO_HEAVY } from './xlsx-runner';

/** Over-limit workbooks, each a small file. */
const OVER_LIMIT: Record<string, Buffer> = {
  '1': taskBook({ sheet: '<mergeCells count="1"><mergeCell ref="A3:XFD1048576"/></mergeCells>' }),
  '2': taskBook({ sheet: '<dataValidations count="1"><dataValidation type="list" sqref="A3:XFD1048576"><formula1>"a,b"</formula1></dataValidation></dataValidations>' }),
  '3': taskBook({ book: '<definedNames><definedName name="All">Tasks!$A$1:$XFD$1048576</definedName></definedNames>' }),
  '4': taskBook({ rows: '<row r="4000000000"><c r="A4000000000" t="inlineStr"><is><t>Far</t></is></c></row>' }),
};

const PAINT = { headings: ['Task'], rows: [{ line: 2, cells: { Ref: '', Task: 'Paint', Description: '', 'Subtask of': '', 'Assignee email': '', 'Due date': '', 'Planned start': '', 'Starts after': '', Estimate: '', Milestone: '' } }] };

/** Reads `file` with the compiled reader in a separate process, and gives how that process ended. */
async function readInChild(file: Buffer): Promise<{ code: number | null; out: string; ms: number }> {
  const dir = mkdtempSync(join(tmpdir(), 'kainow-import-'));
  try {
    const path = join(dir, 'tasks.xlsx');
    writeFileSync(path, file);
    const script = `require(${JSON.stringify(join(__dirname, 'parse.js'))}).readImportFile({ originalname: 'tasks.xlsx', buffer: require('node:fs').readFileSync(${JSON.stringify(path)}) }, 500).then((r) => { process.stdout.write(JSON.stringify(r)); process.exit(0); });`;
    const started = Date.now();
    const child = spawn(process.execPath, ['--max-old-space-size=512', '-e', script], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (b: Buffer) => (out += b.toString()));
    child.stderr.resume();
    const killer = setTimeout(() => child.kill('SIGKILL'), 60_000);
    const code = await new Promise<number | null>((done) => child.once('close', (c) => done(c)));
    clearTimeout(killer);
    return { code, out, ms: Date.now() - started };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

for (const [what, file] of Object.entries(OVER_LIMIT)) {
  test(`over-limit workbook ${what}: read in a separate process, which ends normally with the rows`, { timeout: 90_000 }, async () => {
    assert.ok(file.length < 2048, 'the file itself is small');
    const { code, out, ms } = await readInChild(file);
    assert.equal(code, 0, `the reading process ended with ${code} after ${ms} ms`);
    assert.deepEqual(JSON.parse(out), PAINT);
  });
}

/** Reads under these limits; the event loop must keep turning meanwhile, and an ordinary file must read afterwards. */
async function readLimited(file: Buffer, limits: Partial<typeof XLSX_LIMITS>) {
  const saved = { ...XLSX_LIMITS };
  Object.assign(XLSX_LIMITS, limits);
  const started = performance.now();
  let last = started;
  let longest = 0;
  let ticks = 0;
  const beat = setInterval(() => {
    const now = performance.now();
    longest = Math.max(longest, now - last);
    last = now;
    ticks += 1;
  }, 5);
  let result: Awaited<ReturnType<typeof readImportFile>>;
  try {
    result = await readImportFile({ originalname: 'tasks.xlsx', buffer: file }, 500);
  } finally {
    clearInterval(beat);
    Object.assign(XLSX_LIMITS, saved);
  }
  const total = performance.now() - started;
  longest = Math.max(longest, performance.now() - last);
  assert.ok(ticks >= 3 && longest < total / 2, `the event loop stood still for ${Math.round(longest)} of ${Math.round(total)} ms`);
  assert.deepEqual(await readImportFile({ originalname: 'tasks.xlsx', buffer: taskBook() }, 500), PAINT);
  return result;
}

test('over-limit workbook: a file that takes too long is refused in plain words while the API keeps answering', { timeout: 30_000 }, async () => {
  const file = slowStyles();
  assert.ok(file.length < 8192);
  assert.deepEqual(await readLimited(file, { timeoutMs: 1500 }), { error: XLSX_TOO_HEAVY });
});

test('over-limit workbook: very many cells are stopped by the memory limit', { timeout: 30_000 }, async () => {
  const rows = Array.from({ length: 56 }, (_, i) => `<row r="${i + 3}">${'<c><v>1</v></c>'.repeat(16_000)}</row>`).join('');
  assert.deepEqual(await readLimited(taskBook({ rows }), { maxGrowthBytes: 100 * 1024 * 1024 }), { error: XLSX_TOO_HEAVY });
});

test('a workbook read in the worker gives the same rows, dates and formulas as before', async () => {
  const sheet = '<row r="3"><c r="A3" t="inlineStr"><is><t> Order </t></is></c><c r="B3"><f>1+1</f><v>2</v></c></row>';
  const file = zipOf([
    ['xl/workbook.xml', `<workbook ${NS} xmlns:r="${REL}"><sheets><sheet name="Tasks" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`],
    ['xl/worksheets/sheet1.xml', `<worksheet ${NS}><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Task</t></is></c><c r="B1" t="inlineStr"><is><t>Estimate</t></is></c></row><row r="2"/>${sheet}</sheetData></worksheet>`],
  ]);
  const r = await readImportFile({ originalname: 'tasks.xlsx', buffer: file }, 500);
  assert.ok(!('error' in r));
  assert.deepEqual(r.headings, ['Task', 'Estimate']);
  assert.deepEqual(r.rows.map((x) => [x.line, x.cells.Task, x.cells.Estimate]), [[3, 'Order', '2']]);
});

test('files the zip checks refuse never reach the workbook library, on the reading thread either', async () => {
  const real = _xlsxLoader.load;
  let called = false;
  _xlsxLoader.load = async () => { called = true; throw new Error('should not be reached'); };
  try {
    assert.deepEqual(await readImportXlsxHere(Buffer.from('not a zip at all'), 500), { error: "This file isn't a readable .xlsx file." });
    const big = 30 * 1024 * 1024;
    const bomb = zipOf([['xl/worksheets/sheet1.xml', ' '.repeat(big)]]);
    assert.deepEqual(await readImportXlsxHere(bomb, 500), { error: 'The spreadsheet expands to more than 20 MB. Save it with fewer sheets or rows, or as .csv.' });
    assert.equal(called, false);
  } finally {
    _xlsxLoader.load = real;
  }
});
