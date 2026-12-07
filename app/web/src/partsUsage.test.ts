import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

/** Every screen, every shared part and the top-level files (App.tsx, main.tsx): all of them are on the shared parts. */
export const MOVED_SCREENS = [
  ...readdirSync(new URL('./', import.meta.url), { encoding: 'utf8' }).filter((f) => f.endsWith('.tsx')),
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

/**
 * True when the line shows a stored day as a text child, such as {t.dueOn} or {a.startsOn}: every shown date goes through dayLabel.
 * An attribute (value={t.dueOn}), a template part (${a.startsOn}) and a call (dayLabel(t.dueOn)) are not text children.
 */
export function showsRawDate(line: string): boolean {
  return /(?<![=$\w])\{\w+(?:\??\.\w+)*\??\.(?:\w+On|plannedStart|plannedEnd)\}/.test(line);
}

/**
 * True when a status line is mounted with its words already in it ({x && <p role="status">x</p>}): a screen reader often skips
 * that. Put a StatusRegion in the page and the line inside it. A loading line (className="loading") is the one kind allowed.
 */
export function mountsStatusLine(line: string): boolean {
  return /&&\s*\(?\s*<p\b(?![^>]*className="loading")[^>]*\brole="status"/.test(line);
}

/** The one place a native date box is written: ui/DateField, which adds the date in words under it. */
const DATE_PART = 'ui/DateField.tsx';
/** True when the line writes a native date box itself, outside the shared date part. */
export function writesDateBox(file: string, line: string): boolean {
  return file !== DATE_PART && /type=(?:["']date["']|\{["']date["']\})/.test(line);
}

test('the old-class check reads words, not variables', () => {
  assert.equal(namesOldClass('<div className="a box b">'), true);
  assert.equal(namesOldClass("<p className={x ? 'ok' : 'meta'}>"), true);
  assert.equal(namesOldClass('<div className={`box edge-left m-${ready}`}>'), true);
  assert.equal(namesOldClass("<div className={`carried ${ok ? 'a' : 'b'}`}>"), false);
  assert.equal(namesOldClass("<div className={`row ${bad ? 'error' : ''}`}>"), true);
  assert.equal(namesOldClass('<div className="btn btn-main">'), false);
});

test('a raw shown date is a text child, not an attribute, a template part or a call', () => {
  assert.equal(showsRawDate('<span>{t.dueOn}<ModeLabel /></span>'), true);
  assert.equal(showsRawDate('{a.startsOn} to {a.endsOn}'), true);
  assert.equal(showsRawDate('<td>{row.task?.plannedStart}</td>'), true);
  assert.equal(showsRawDate('· due {f.dueOn}'), true);
  assert.equal(showsRawDate('sortValue: (t) => t.dueOn, cell: (t) => <span>{dayLabel(t.dueOn)}</span>'), false);
  assert.equal(showsRawDate('<DateField label="Due" value={s.dueOn} onChange={set} />'), false);
  assert.equal(showsRawDate('aria-label={`Remove away dates ${a.startsOn} to ${a.endsOn}`}'), false);
  assert.equal(showsRawDate('<NonWorkingDayNote date={s.dueOn} />'), false);
});

test('a status line mounted with its words is found; one inside a StatusRegion and a loading line are not', () => {
  assert.equal(mountsStatusLine('{notice && <p role="status" className="meta">{notice}</p>}'), true);
  assert.equal(mountsStatusLine('{saved && <p className="meta" role="status">Saved.</p>}'), true);
  assert.equal(mountsStatusLine('<StatusRegion>{notice && <Notice tone="success" live={false}>{notice}</Notice>}</StatusRegion>'), false);
  assert.equal(mountsStatusLine(`{current === 'wait' && <p className="loading" role="status">Loading</p>}`), false);
  assert.equal(mountsStatusLine('<p role="status" className="meta">{status}</p>'), false);
});

test('a native date box is written only in the shared date part', () => {
  assert.equal(writesDateBox('views/Work.tsx', '<input type="date" value={d} onChange={set} />'), true);
  assert.equal(writesDateBox('views/Work.tsx', "<input type='date' />"), true);
  assert.equal(writesDateBox('views/Work.tsx', '<DateField label="Due date" value={d} onChange={set} />'), false);
  assert.equal(writesDateBox('ui/DateField.tsx', '<input ref={ref} {...input} type="date" value={value} />'), false);
});

test('the file list covers every screen and part', () => {
  assert.ok(MOVED_SCREENS.includes('views/analytics/Panels.tsx'));
  assert.ok(MOVED_SCREENS.includes('ui/TopBar.tsx'));
  assert.ok(MOVED_SCREENS.includes('App.tsx'));
  assert.ok(MOVED_SCREENS.length > 150);
});

for (const file of MOVED_SCREENS) {
  test(`${file} uses the shared parts, not the old classes`, () => {
    const text = readFileSync(new URL(`./${file}`, import.meta.url), 'utf8');
    const found: string[] = [];
    text.split('\n').forEach((line, i) => {
      if (namesOldClass(line) || badge.test(line)) found.push(`${i + 1}: old class: ${line.trim()}`);
      if (rawTable.test(line) && !OWN_TABLES[file]) found.push(`${i + 1}: raw table: ${line.trim()}`);
      if (rawDate.some((r) => r.test(line)) || showsRawDate(line)) found.push(`${i + 1}: unformatted date: ${line.trim()}`);
      if (mountsStatusLine(line)) found.push(`${i + 1}: status line mounted with its words (use StatusRegion): ${line.trim()}`);
      if (writesDateBox(file, line)) found.push(`${i + 1}: date box outside ui/DateField: ${line.trim()}`);
    });
    assert.deepEqual(found, []);
  });
}
