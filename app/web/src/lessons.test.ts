import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CLOSING_PROMPT, boxHeading, fromLine, historyLine, linkHref, passOnConfirmation } from './lessons.ts';

test('the pass-on confirmation names the type, word for word', () => {
  assert.equal(
    passOnConfirmation('Software development'),
    "These lessons will be shown, with this project's name, to anyone who creates a project of the type 'Software development'. Don't pass on anything confidential.",
  );
});

test('the closing step asks for lessons and says they can be skipped', () => {
  assert.equal(
    CLOSING_PROMPT,
    'What should the next project repeat, and what should it avoid? You can skip this, but lessons help whoever runs the next project like this one.',
  );
});

test('a passed-on lesson says where it came from, and when that project closed', () => {
  assert.equal(fromLine('Harbour survey', '2027-03'), 'from Harbour survey, closed March 2027');
  assert.equal(fromLine('Harbour survey', '2026-12'), 'from Harbour survey, closed December 2026');
  assert.equal(fromLine('Harbour survey', null), 'from Harbour survey');
  assert.equal(boxHeading('General'), 'Lessons from earlier General projects');
});

test('the history says when a project closed without lessons', () => {
  assert.equal(historyLine({ kind: 'closed_without_lessons', reason: null }), 'Closed without lessons');
  assert.equal(historyLine({ kind: 'deleted', reason: 'Duplicate' }), 'Lesson deleted: Duplicate');
  assert.equal(historyLine({ kind: 'passed_on', reason: null }), 'Lesson passed on to future projects');
});

test('a linked task opens its page; a risk or decision opens Work', () => {
  assert.equal(linkHref('p1', { kind: 'task', id: 't1' }), '#/projects/p1/tasks/t1');
  assert.equal(linkHref('p1', { kind: 'risk', id: 'r1' }), '#/projects/p1/work');
});
