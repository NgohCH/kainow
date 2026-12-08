import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const page = readFileSync(new URL('./views/ProjectPage.tsx', import.meta.url), 'utf8');
const header = readFileSync(new URL('./views/ProjectHeader.tsx', import.meta.url), 'utf8');
const task = readFileSync(new URL('./views/TaskPage.tsx', import.meta.url), 'utf8');

test('the header renders its facts line only when showFacts, and not while folded on a phone task page', () => {
  assert.match(header, /\{showFacts && !folded && \(\s*<dl className="project-facts">/);
  assert.match(header, /const folded = compact !== undefined && !compact\.open;/);
  assert.match(header, /\{contentAllowed && !folded && \(/);
});

test('on a phone task page the header is one line with a Tabs button that shows the tabs (5.1, U09)', () => {
  assert.match(page, /const compact = phone && view === 'task';/);
  assert.match(page, /compact=\{compact \? \{ open: tabsOpen, controls: tabsId, onToggle: [^}]+\} : undefined\}/);
  assert.match(page, /<div id=\{tabsId\} hidden=\{compact && !tabsOpen\}>\s*<BinderTabs/);
  assert.match(header, /aria-expanded=\{compact\.open\} aria-controls=\{compact\.controls\}/);
  // The actions come before the facts on a phone, so the main action is on the first screen.
  assert.match(task, /actionsFirst=\{phone\}/);
});

test('the Overview call passes showFacts false, every other tab true', () => {
  assert.match(page, /showFacts=\{view !== 'overview'\}/);
});

test('the task page call passes titleIsHeading false; the name is then a t-page-sub line beside its state, not the h1', () => {
  assert.match(page, /titleIsHeading=\{view !== 'task'\}/);
  assert.match(header, /titleIsHeading \? <h1 ref=\{titleRef\} tabIndex=\{-1\}>\{project\.name\}<\/h1> : <p className="t-page-sub">\{workHref \? project\.name : <a href=\{base\}>\{project\.name\}<\/a>\}<\/p>\}\s*<StatusLabel/);
});

test('the task page has the task title as its one h1', () => {
  assert.match(task, /<h1>\{t\.title\}<\/h1>/);
  assert.ok(!/<h2>\{t\.title\}<\/h2>/.test(task));
});

test('the header buttons are Button and ButtonLink; the warnings are Notice warning', () => {
  assert.match(header, /<ButtonLink variant="plain"[^>]*>Duplicate project<\/ButtonLink>/);
  assert.match(header, /<Button variant="plain"[^>]*>Ask about this project<\/Button>/);
  assert.match(header, /<Button variant="plain"[^>]*>\{notesLabel\}<\/Button>/);
  assert.equal((header.match(/<Notice tone="warning" live={false}>/g) ?? []).length, 2);
  assert.ok(!/className="warn"/.test(header));
});
