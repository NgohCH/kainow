import assert from 'node:assert/strict';
import { test } from 'node:test';
import { captureLogs } from '../testing/logs';
import { contractFailure } from './steps';

/** What is logged for this error. */
function logged(err: unknown): string {
  const cap = captureLogs();
  try {
    assert.equal(contractFailure(err).getStatus(), 500);
  } finally {
    cap.stop();
  }
  return cap.lines.join('\n');
}

/** The error with its stack written now: a later change of its name or message no longer shows in it. */
function frozen(err: Error): Error {
  assert.ok(err.stack);
  return err;
}

// A database message quotes the row, and a line of it can look like a frame.
const MESSAGE = 'Failing row contains (Secret one,\n    at Secret two (C:/secret.js:1:2)\nSecret three)';
const FRAME = / {4}at .*steps\.test\.js:\d+:\d+/;

test('a failure is logged by its code, constraint and frames, never its message', () => {
  const given = { code: '23514', constraint: 'made_to_fail', detail: 'Secret detail', name: 'error' };
  // The driver names its errors "error" after making them. The stack has the name from when it was first read.
  const read = Object.assign(frozen(new Error(MESSAGE)), given);
  const unread = Object.assign(new Error(MESSAGE), given);
  const node = Object.assign(new Error(MESSAGE), given);
  node.stack = node.stack?.replace(/^error/, 'error [23514]');
  assert.deepEqual([read, unread, node].map((e) => e.stack?.split(' Failing')[0]), ['Error:', 'error:', 'error [23514]:']);
  for (const err of [read, unread, node]) {
    const log = logged(err);
    assert.match(log, /23514, made_to_fail/);
    assert.match(log, FRAME);
    assert.doesNotMatch(log, /secret/i);
  }
  assert.match(logged(new TypeError('')), FRAME, 'an error without a message');
});

test("no frames are logged when the stack doesn't start with the message", () => {
  const changed = frozen(new Error(MESSAGE));
  changed.message = 'Something else';
  const emptied = frozen(new Error(MESSAGE));
  emptied.message = '';
  const rewritten = new Error('Short');
  rewritten.stack = `Wrapped: ${MESSAGE}\n${rewritten.stack}`;
  const none = new Error(MESSAGE);
  none.stack = undefined;
  for (const err of [changed, emptied, rewritten, none]) {
    const log = logged(err);
    assert.match(log, /A contract change failed \(Error\)/);
    assert.doesNotMatch(log, /secret| {4}at /i);
  }
});
