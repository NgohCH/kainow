import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

/** Screens that are on the shared parts. Each task that moves screens adds its files here. */
export const MOVED_SCREENS = [
  'Projects', 'ProjectPage', 'People', 'ProjectAccessPanels', 'Invitation', 'Onboarding', 'Setup', 'SettingsHub',
  'AccessSettings', 'AiAdmin', 'ApprovalSettings', 'NotificationSettings', 'SignInSettings', 'StorageSettings',
  'StorageConnection', 'ReportTypes', 'StageTemplates', 'ResourceAdmin', 'TaskSettings', 'Holidays', 'Definitions',
  'ContractAdmin', 'DepartmentForm', 'Organisation', 'LeadershipGrants', 'GoLive', 'Operations', 'OpsBanner',
  'TestRelease', 'About', 'MyProfile', 'DuplicateProject', 'DuplicateFields', 'DuplicateParts', 'DuplicateTasks',
  'Closing', 'DeadlineReview', 'DeletedItems', 'HeldReview', 'Lessons', 'ResourceCatalogue',
].map((n) => `views/${n}.tsx`);

const OLD = new Set(['primary', 'quiet', 'link-button', 'approve', 'reject', 'button', 'panel', 'box', 'warn', 'ok', 'error', 'empty']);

/** The words of a template literal: its own text, plus any quoted strings inside its ${...} parts (a bare variable such as ${ok} is not a class). */
function templateWords(t: string): string {
  const inner = [...t.matchAll(/\$\{[^}]*\}/g)].flatMap((e) => [...e[0].matchAll(/'([^']*)'/g)].map((q) => q[1]));
  return `${t.replace(/\$\{[^}]*\}/g, ' ')} ${inner.join(' ')}`;
}

/** True when a class attribute on the line names an old class as a whole word: in a string, in a template literal or in a quoted choice. */
export function namesOldClass(line: string): boolean {
  for (const m of line.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\}|\{([^`{}]*)\})/g)) {
    const words = m[1] ?? (m[2] !== undefined ? templateWords(m[2]) : [...(m[3] ?? '').matchAll(/'([^']*)'/g)].map((q) => q[1]).join(' '));
    if (words.split(/\s+/).some((w) => OLD.has(w))) return true;
  }
  return false;
}

const badge = /className="badge/;
const rawTable = /<table[\s>]/;
const rawDate = [/\{item\.dueOn\}/, /\{item\.reviewOn\}/, /\{project\.plannedEnd \?\? /];

test('the old-class check reads words, not variables', () => {
  assert.equal(namesOldClass('<div className="a box b">'), true);
  assert.equal(namesOldClass("<p className={x ? 'ok' : 'meta'}>"), true);
  assert.equal(namesOldClass('<div className={`box edge-left m-${ready}`}>'), true);
  assert.equal(namesOldClass("<div className={`carried ${ok ? 'a' : 'b'}`}>"), false);
  assert.equal(namesOldClass("<div className={`row ${bad ? 'error' : ''}`}>"), true);
  assert.equal(namesOldClass('<div className="btn btn-main">'), false);
});

for (const file of MOVED_SCREENS) {
  test(`${file} uses the shared parts, not the old classes`, () => {
    const text = readFileSync(new URL(`./${file}`, import.meta.url), 'utf8');
    const found: string[] = [];
    text.split('\n').forEach((line, i) => {
      if (namesOldClass(line) || badge.test(line)) found.push(`${i + 1}: old class: ${line.trim()}`);
      if (rawTable.test(line)) found.push(`${i + 1}: raw table: ${line.trim()}`);
      if (rawDate.some((r) => r.test(line))) found.push(`${i + 1}: unformatted date: ${line.trim()}`);
    });
    assert.deepEqual(found, []);
  });
}
