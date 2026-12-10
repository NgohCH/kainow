import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eventText, filtersFromHash, hashFromFilters } from './contracts.ts';
import {
  type PreviewRow, type UploadPreview, canSave, hasRowsToFix, notUsedNotice, overdueLine, previewSummary, resultText, savedText, shownRows, signedCell, statusLine, uploadHref,
} from './contractUploads.ts';

const preview = (counts: Partial<UploadPreview['counts']>, more: Partial<UploadPreview> = {}): UploadPreview => ({
  checkId: 'x', contracts: [], strays: [], notUsed: [], notUsedSheets: [], counts: { ready: 0, needsFixing: 0, obligations: 0, overdue: 0, byStatus: {}, ...counts }, ...more,
});
const row = (r: Partial<PreviewRow>): PreviewRow => ({
  line: 2, title: 'Cloud licence', category: 'Software', owner: 'Ada', signed: true, signedOn: '2026-03-12', startOn: '2026-04-01', endOn: null, comesInAs: 'active',
  result: 'ready', reasons: [], warnings: [], filled: [], obligations: 0, ...r,
});
const stray = { line: 14, contract: 'LIC-9', reason: 'Contract: no contract in the file has this Row label or Reference' };

test('the summary says how many contracts are ready and how many need fixing', () => {
  assert.equal(previewSummary(preview({ ready: 46, obligations: 112, needsFixing: 2 })), '46 contracts ready with 112 obligations. 2 contracts need fixing.');
  assert.equal(previewSummary(preview({ ready: 1, obligations: 1, needsFixing: 1 })), '1 contract ready with 1 obligation. 1 contract needs fixing.');
  assert.equal(previewSummary(preview({ ready: 46, obligations: 112 })), 'All 46 contracts are ready with 112 obligations.');
  assert.equal(previewSummary(preview({ ready: 1, obligations: 1 })), '1 contract is ready with 1 obligation.');
  assert.equal(previewSummary(preview({ ready: 3 })), 'All 3 contracts are ready with no obligations.');
  assert.equal(previewSummary(preview({ needsFixing: 2 })), 'No contracts are ready. 2 contracts need fixing.');
});

test('the summary never says all is ready while an obligation names no contract', () => {
  assert.equal(previewSummary(preview({ ready: 2, obligations: 3 }, { strays: [stray] })), '2 contracts ready with 3 obligations. 1 obligation names no contract in the file.');
  assert.equal(previewSummary(preview({ needsFixing: 1 }, { strays: [stray, stray] })), 'No contracts are ready. 1 contract needs fixing. 2 obligations name no contract in the file.');
});

test('the status line counts what the ready contracts come in as, without zeros', () => {
  assert.equal(statusLine(preview({ byStatus: { draft: 2, expired: 3, active: 40, pending_conditions: 1 } })), '40 Active · 1 Pending conditions · 3 Expired · 2 Draft');
  assert.equal(statusLine(preview({ byStatus: { draft: 2, active: 0 } })), '2 Draft');
  assert.equal(statusLine(preview({})), '');
});

test('overdue obligations are counted in words', () => {
  assert.equal(overdueLine(preview({ overdue: 5 })), '5 obligations are already overdue');
  assert.equal(overdueLine(preview({ overdue: 1 })), '1 obligation is already overdue');
  assert.equal(overdueLine(preview({})), '');
});

test('the result and the signing date are said in words', () => {
  assert.equal(resultText(row({ result: 'ready' })), 'Ready');
  assert.equal(resultText(row({ result: 'warning' })), 'Ready, with a warning');
  assert.equal(resultText(row({ result: 'needs_fixing' })), 'Needs fixing');
  assert.equal(signedCell(row({ signedOn: '2026-03-12' })), '12 Mar 26');
  assert.equal(signedCell(row({ signedOn: null })), 'Yes, no date');
  assert.equal(signedCell(row({ signed: false, signedOn: null })), 'No');
  // The file may hold a date that can't be read, or a Signed that says neither Yes nor No.
  assert.equal(signedCell(row({ signedOn: null, result: 'needs_fixing' })), '—');
  assert.equal(signedCell(row({ signed: false, signedOn: null, result: 'needs_fixing' })), '—');
});

test('the saved line names the first and last number', () => {
  assert.equal(savedText({ contracts: 46, first: 'C-0151', last: 'C-0196' }), '46 contracts saved, C-0151 to C-0196.');
  assert.equal(savedText({ contracts: 1, first: 'C-0151', last: 'C-0151' }), '1 contract saved, C-0151.');
});

test('rows to fix and saving: obligations that name no contract can be fixed, and block saving', () => {
  assert.equal(hasRowsToFix(preview({ ready: 2 })), false);
  assert.equal(hasRowsToFix(preview({ ready: 2, needsFixing: 1 })), true);
  assert.equal(hasRowsToFix(preview({ ready: 2 }, { strays: [stray] })), true);
  assert.equal(canSave(preview({ ready: 2, needsFixing: 1 })), true);
  assert.equal(canSave(preview({ ready: 2 }, { strays: [stray] })), false);
  assert.equal(canSave(preview({ needsFixing: 2 })), false);
});

test('the buttons choose the rows that need fixing or have a warning', () => {
  const rows = [row({ line: 2 }), row({ line: 3, result: 'warning' }), row({ line: 4, result: 'needs_fixing' })];
  assert.deepEqual(shownRows(rows, 'all').map((r) => r.line), [2, 3, 4]);
  assert.deepEqual(shownRows(rows, 'warning').map((r) => r.line), [3]);
  assert.deepEqual(shownRows(rows, 'needs_fixing').map((r) => r.line), [4]);
});

test('headings and sheets that are not used are named; an obligations sheet that may be misspelt is a warning', () => {
  assert.equal(notUsedNotice(preview({})), null);
  assert.deepEqual(notUsedNotice(preview({}, { contracts: [row({ obligations: 1 })], notUsed: ['Colour', 'Remark'], notUsedSheets: ['Old'] })), {
    tone: 'info',
    lines: ['Not used, columns: "Colour", "Remark".', 'Not used, sheet: "Old".'],
  });
  assert.deepEqual(notUsedNotice(preview({}, { contracts: [row({})], notUsedSheets: ['Obligation'] })), {
    tone: 'warning',
    lines: ['No obligations were read from this file. Kainow reads them only from a sheet named "Obligations".', 'Not used, sheet: "Obligation".'],
  });
  assert.equal(notUsedNotice(preview({}, { contracts: [row({})], notUsed: ['Colour'] }))?.tone, 'info');
  assert.equal(notUsedNotice(preview({}, { strays: [stray], notUsedSheets: ['Old'] }))?.tone, 'info', 'one that names no contract was read all the same');
});

test("the link to one upload's contracts shows every status, and its filter survives the address", () => {
  const id = '0190aaaa-0000-7000-8000-000000000001';
  assert.equal(uploadHref(id), `#/contracts?status=all&upload=${id}`);
  const f = filtersFromHash(uploadHref(id));
  assert.equal(f.upload, id);
  assert.equal(f.status, 'all');
  assert.equal(hashFromFilters(f), uploadHref(id));
  assert.equal(filtersFromHash('#/contracts?upload=nonsense').upload, '');
});

test('the history says when a contract was created by upload', () => {
  assert.equal(eventText('created', { number: 'C-0151', uploadId: 'x' }), 'Created by upload');
  assert.equal(eventText('created', { number: 'C-0151' }), 'Contract created');
  assert.equal(eventText('signed'), 'Marked signed');
});
