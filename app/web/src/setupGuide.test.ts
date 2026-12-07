import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FROM_GUIDE, STAGES, confirmedText, lineState, progressText, showBackLink, withFrom, type GuideLine } from './setupGuide.ts';

const l = (o: Partial<GuideLine>): GuideLine => ({ key: 'k', stage: 'install', kind: 'auto', text: 'T', explanation: 'E', link: '#/people', linkText: 'Open', done: false, skipped: false, ...o });

test('lineState says the state as a word for every kind', () => {
  assert.deepEqual(lineState(l({})), { meaning: 'attention', word: 'Not done' });
  assert.deepEqual(lineState(l({ done: true })), { meaning: 'ok', word: 'Done' });
  assert.deepEqual(lineState(l({ kind: 'optional', done: true, skipped: true })), { meaning: 'off', word: 'Skipped' });
  assert.deepEqual(lineState(l({ kind: 'optional' })), { meaning: 'off', word: 'Not done' });
  assert.deepEqual(lineState(l({ kind: 'guide_confirm' })), { meaning: 'attention', word: 'You confirm' });
  assert.deepEqual(lineState(l({ kind: 'guide_confirm', done: true })), { meaning: 'ok', word: 'Confirmed' });
});

test('progressText', () => {
  assert.equal(progressText(3, 16), '3 of 16 lines done');
});

test('withFrom marks app links only', () => {
  assert.equal(withFrom('#/people'), `#/people?from=${FROM_GUIDE}`);
  assert.equal(withFrom('INSTALL.md, the section on Backups'), 'INSTALL.md, the section on Backups');
});

test('showBackLink only for pages opened from the guide', () => {
  assert.equal(showBackLink('#/people?from=setup-guide'), true);
  assert.equal(showBackLink('#/people'), false);
  assert.equal(showBackLink('#/setup-guide?from=setup-guide'), false);
});

test('confirmedText names who and the day', () => {
  assert.equal(confirmedText(l({ done: true, confirmedBy: { id: 'u', name: 'Alex Admin' }, confirmedAt: '2026-12-06T04:00:00.000Z' })), 'Confirmed by Alex Admin on 6 Dec 2026');
  assert.equal(confirmedText(l({})), '');
});

test('four stages in PREFLIGHT order', () => {
  assert.deepEqual(STAGES.map((s) => s.stage), ['install', 'fourteen_days', 'in_kainow', 'go_live']);
  assert.ok(STAGES.every((s) => s.heading.length > 0 && s.intro.length > 0));
});
