import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FILE_TOO_LARGE, IMPORT_NOTICE_DUPLICATE, IMPORT_NOTICE_NEW, MAX_IMPORT_BYTES, authoriseLabel, batchLine, batchStatusLine, eventLine, resultText, resultsSummary, windowLine } from './imports.ts';

test('the window line counts hours and minutes and gives the closing time in UTC+8', () => {
  const closes = new Date('2026-12-06T06:05:00Z'); // 14:05 UTC+8
  assert.equal(windowLine(closes, new Date('2026-12-05T12:25:00Z')), 'Import closes in 17 h 40 min (at 14:05, 6 Dec)');
  assert.equal(windowLine(closes, new Date('2026-12-06T05:40:00Z')), 'Import closes in 25 min (at 14:05, 6 Dec)');
  assert.equal(windowLine(closes, new Date('2026-12-06T03:05:00Z')), 'Import closes in 3 h (at 14:05, 6 Dec)');
  assert.equal(windowLine(closes, new Date('2026-12-06T07:00:00Z')), 'The import window has closed');
});

test('the batch line names the file, the count and who imported it', () => {
  const line = batchLine({ fileName: 'tasks.xlsx', rowCount: 48, importedBy: 'Aisyah Rahman', importedAt: '2026-12-05T02:00:00Z' });
  assert.match(line, /^Imported from tasks\.xlsx · 48 tasks · by Aisyah Rahman, .*5 Dec 2026/);
  assert.match(batchLine({ fileName: 'a.csv', rowCount: 1, importedBy: 'X', importedAt: '2026-12-05T02:00:00Z' }), /· 1 task ·/);
});

test('the notices are the exact texts', () => {
  assert.equal(IMPORT_NOTICE_NEW, "You can import tasks from a spreadsheet for 24 hours after you create this project. Imported tasks join the project's proposal and are approved together, in one batch, by the Owner or a Sponsor. After 24 hours, tasks are added only by proposing them one at a time.");
  assert.equal(IMPORT_NOTICE_DUPLICATE, "You can import tasks from a spreadsheet for 24 hours after the new project is created. Imported tasks join the project's proposal and are approved together, in one batch, by the Owner or a Sponsor. After 24 hours, tasks are added only by proposing them one at a time.");
});

test('the size limit and its message', () => {
  assert.equal(MAX_IMPORT_BYTES, 2 * 1024 * 1024);
  assert.equal(FILE_TOO_LARGE, 'The file is larger than 2 MB.');
});

test('results are worded with their reasons', () => {
  assert.deepEqual(resultText({ proposalId: 'a', line: 3, outcome: 'held', reason: 'Waits for row 2' }), { word: 'Not authorised', detail: 'Waits for row 2' });
  assert.equal(resultText({ proposalId: 'a', line: 3, outcome: 'created' }).word, 'Authorised');
  const rs = [
    { proposalId: 'a', line: 1, outcome: 'created' as const },
    { proposalId: 'b', line: 2, outcome: 'created' as const },
    { proposalId: 'c', line: 3, outcome: 'left_out' as const },
  ];
  assert.equal(resultsSummary(rs), '2 authorised, 1 left out.');
  assert.equal(resultsSummary([]), 'Nothing was waiting.');
  assert.equal(authoriseLabel(1), 'Authorise 1 task');
  assert.equal(authoriseLabel(46), 'Authorise 46 tasks');
});

test('batch status and history lines', () => {
  assert.equal(batchStatusLine({ status: 'pending', pending: 5, created: 0, waiting: 5, approvals: 1, required: 2, approvalsReset: 0 }), '5 waiting for approval · 1 of 2 approvals given.');
  assert.equal(batchStatusLine({ status: 'withdrawn', pending: 0, created: 0, waiting: 0, approvals: 0, required: 1, approvalsReset: 0 }), 'This import was withdrawn.');
  assert.equal(eventLine({ kind: 'import_window_closed', actor: null, reason: null, detail: {} }), 'The import window closed.');
  assert.equal(eventLine({ kind: 'import_row_corrected', actor: 'Aisyah', reason: 'Typo', detail: { line: 4 } }), 'Row 4 of an import was corrected by Aisyah — "Typo".');
});
