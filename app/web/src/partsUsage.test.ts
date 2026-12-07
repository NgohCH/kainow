import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

/** Every screen and every shared part: all of them are on the shared parts. */
export const MOVED_SCREENS = [
  ...readdirSync(new URL('./views/', import.meta.url), { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.tsx'))
    .map((f) => `views/${f.replaceAll('\\', '/')}`),
  ...readdirSync(new URL('./ui/', import.meta.url), { encoding: 'utf8' })
    .filter((f) => f.endsWith('.tsx'))
    .map((f) => `ui/${f}`),
].sort();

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
/** The tables that stay plain tables, each taking the Table's type, header and rules (ui/table.test.ts checks the styles). */
const OWN_TABLES: Record<string, string> = {
  'ui/DataTable.tsx': 'it is the Table',
  'views/Markdown.tsx': 'tables written inside notes (md-table-grid)',
  'views/ParentGrid.tsx': 'the parent grid keeps its own grid layout',
  'ui/Chart.tsx': "a chart's numbers shown as a table, in the chart's own box",
  'ui/ProjectGroups.tsx': 'the grouped Home lists lay out as blocks on a phone with table roles kept',
};
const rawDate = [/\{item\.dueOn\}/, /\{item\.reviewOn\}/, /\{project\.plannedEnd \?\? /];

test('the old-class check reads words, not variables', () => {
  assert.equal(namesOldClass('<div className="a box b">'), true);
  assert.equal(namesOldClass("<p className={x ? 'ok' : 'meta'}>"), true);
  assert.equal(namesOldClass('<div className={`box edge-left m-${ready}`}>'), true);
  assert.equal(namesOldClass("<div className={`carried ${ok ? 'a' : 'b'}`}>"), false);
  assert.equal(namesOldClass("<div className={`row ${bad ? 'error' : ''}`}>"), true);
  assert.equal(namesOldClass('<div className="btn btn-main">'), false);
});

test('the file list covers every screen and part', () => {
  assert.ok(MOVED_SCREENS.includes('views/analytics/Panels.tsx'));
  assert.ok(MOVED_SCREENS.includes('ui/TopBar.tsx'));
  assert.ok(MOVED_SCREENS.length > 150);
});

for (const file of MOVED_SCREENS) {
  test(`${file} uses the shared parts, not the old classes`, () => {
    const text = readFileSync(new URL(`./${file}`, import.meta.url), 'utf8');
    const found: string[] = [];
    text.split('\n').forEach((line, i) => {
      if (namesOldClass(line) || badge.test(line)) found.push(`${i + 1}: old class: ${line.trim()}`);
      if (rawTable.test(line) && !OWN_TABLES[file]) found.push(`${i + 1}: raw table: ${line.trim()}`);
      if (rawDate.some((r) => r.test(line))) found.push(`${i + 1}: unformatted date: ${line.trim()}`);
    });
    assert.deepEqual(found, []);
  });
}
