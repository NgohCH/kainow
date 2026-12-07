import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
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
});

test('the breadcrumb is an ordered list: Projects, the project, Work', () => {
  assert.match(page, /<nav aria-label="[^"]*[Bb]readcrumb[^"]*"/);
  assert.match(page, /<ol>\s*<li><a href="#\/projects">Projects<\/a><\/li>\s*<li><a href=\{`#\/projects\/\$\{projectId\}`\}>\{projectName\}<\/a><\/li>\s*<li><a href=\{`#\/projects\/\$\{projectId\}\/work/);
  assert.match(css, /\.task-crumbs li \{[^}]*overflow-wrap: anywhere/);
});

test('waiting for authorisation is an info Notice at the top of the main column, with its words', () => {
  assert.match(parts, /<Notice tone="info">\s*<H className="box-title">Waiting for authorisation<\/H>/);
});

test('history is folded in a details with the History summary', () => {
  assert.match(parts, /<details className="task-history-fold">\s*<summary>History<\/summary>/);
});

test('the empty lines use Empty', () => {
  for (const words of ['No subtasks.', 'No quote from a note or discussion.']) assert.match(parts, new RegExp(`<Empty>${words.replace('.', '\\.')}</Empty>`));
  assert.match(read('./views/Evidence.tsx'), /<Empty>No evidence yet\.<\/Empty>/);
});

test('in the panel Delete is a danger button and the secret report a quiet one, last', () => {
  const at = work.indexOf('if (panel) {');
  const block = work.slice(at, work.indexOf('return (', at + 40) > 0 ? work.indexOf('  return (\n    <>\n      <QuarantineBar', at) : undefined);
  assert.match(block, /<DeleteAction danger /);
  assert.match(block, /<ReportSecret quiet /);
  assert.ok(block.indexOf('<DeleteAction') < block.indexOf('<ReportSecret'));
  assert.ok(block.indexOf('Propose a change') < block.indexOf('<DeleteAction'));
  assert.match(read('./views/DeleteRestore.tsx'), /danger \? buttonClass\('danger'\)/);
  assert.match(read('./views/ReportSecret.tsx'), /quiet \? buttonClass\('quiet'\)/);
});

test('the board side panel uses the narrow form: facts above the main parts, no DetailLayout, panel heading levels', () => {
  assert.doesNotMatch(panel, /DetailLayout/);
  assert.ok(panel.indexOf('<TaskFacts') < panel.indexOf('<TaskMain'));
  assert.match(panel, /<h3 id=\{headingId\}/);
  assert.equal((panel.match(/level=\{4\}/g) ?? []).length, 2);
  assert.doesNotMatch(panel, /<h1/);
});
