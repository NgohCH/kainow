import assert from 'node:assert/strict';
import { test } from 'node:test';
import { noticesStartLine } from './format.ts';

test('the notices start line shows the stored time in UTC+8', () => {
  assert.equal(noticesStartLine('2026-11-10T01:30:00Z'), 'Notices start from Tue 10 Nov 2026, 09:30 (UTC+8)');
  assert.equal(noticesStartLine('2026-11-09T17:05:00Z'), 'Notices start from Tue 10 Nov 2026, 01:05 (UTC+8)');
});

test('a date in words names the weekday, day, short month and year', async () => {
  const { dateInWords } = await import('./format.ts');
  assert.equal(dateInWords('2026-12-09'), 'Wednesday 9 Dec 2026');
  assert.equal(dateInWords('2026-01-01'), 'Thursday 1 Jan 2026');
  assert.equal(dateInWords(''), '');
  assert.equal(dateInWords('2026-02-31'), '');
});
