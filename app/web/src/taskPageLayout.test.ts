import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const page = read('./views/TaskPage.tsx');
const parts = read('./views/TaskDetailParts.tsx');
const panel = read('./views/TaskPanel.tsx');
const work = read('./views/Work.tsx');
const css = read('./styles.css');

test('the task page is a DetailLayout with the facts in a labelled panel', () => {
  assert.match(page, /<DetailLayout/);
  assert.match(page, /panelLabel="Task details"/);
  assert.match(page, /<TaskMain/);
  assert.match(page, /<TaskFacts/);
  assert.doesNotMatch(page, /Back to Work/);
  assert.doesNotMatch(page, /Task breadcrumb/);
});

test('the project header carries the one breadcrumb: Projects, the project, Work; the name line beside the state is plain text', () => {
  const header = read('./views/ProjectHeader.tsx');
  assert.match(header, /<li><a href="#\/projects">Projects<\/a><\/li>\s*\{workHref && <li><a href=\{base\}>\{project\.name\}<\/a><\/li>\}\s*\{workHref && <li><a href=\{workHref\}>Work<\/a><\/li>\}/);
  assert.match(header, /<p className="t-page-sub">\{workHref \? project\.name : /);
  assert.match(read('./views/ProjectPage.tsx'), /workHref=\{view === 'task' && itemId \? `\$\{base\}\/work\/\$\{itemId\}` : undefined\}/);
  assert.doesNotMatch(page, /<nav|TaskBreadcrumb/);
  assert.match(css, /\.crumbs li \{[^}]*overflow-wrap: anywhere/);
});

test('the task title leads above the layout at every width', () => {
  assert.ok(page.indexOf('<h1>{t.title}</h1>') < page.indexOf('<DetailLayout'));
});

test('waiting for authorisation is a review Notice (no live region) at the top of the main column, with its words', () => {
  assert.match(parts, /<Notice tone="review">\s*<H className="box-title">Waiting for authorisation<\/H>/);
});

test('history is folded in a details with the History summary', () => {
  assert.match(parts, /<details className="task-history-fold">\s*<summary>History<\/summary>/);
});

test('the empty lines use Empty', () => {
  // Empty description, source and subtasks fold into one Empty line (U14).
  assert.match(parts, /<Empty>\{emptyLine\}<\/Empty>/);
  for (const words of ['No quote from a note or discussion.']) assert.match(parts, new RegExp(`<Empty>${words.replace('.', '\\.')}</Empty>`));
  assert.match(read('./views/Evidence.tsx'), /<Empty>No evidence yet\.<\/Empty>/);
});

test('in the panel Delete is a danger button and the secret report a quiet one, last', () => {
  const at = work.indexOf('if (panel) {');
  const block = work.slice(at, work.indexOf('return (', at + 40) > 0 ? work.indexOf('  return (\n    <>\n      <QuarantineBar', at) : undefined);
  assert.match(block, /<DeleteAction danger /);
  assert.match(block, /<ReportSecret quiet /);
  assert.ok(block.indexOf('<DeleteAction') < block.indexOf('<ReportSecret'));
  assert.ok(block.indexOf('Propose a change') < block.indexOf('<DeleteAction'));
  assert.match(read('./views/DeleteRestore.tsx'), /variant=\{danger \? 'danger' : 'quiet'\}/);
  assert.match(read('./views/ReportSecret.tsx'), /variant="quiet" size=\{quiet \? undefined : 'small'\}/);
});

test('the board side panel uses the narrow form: facts above the main parts, no DetailLayout, panel heading levels', () => {
  assert.doesNotMatch(panel, /DetailLayout/);
  assert.ok(panel.indexOf('<TaskFacts') < panel.indexOf('<TaskMain'));
  assert.match(panel, /<h3 id=\{headingId\}/);
  assert.equal((panel.match(/level=\{4\}/g) ?? []).length, 2);
  assert.doesNotMatch(panel, /<h1/);
});
