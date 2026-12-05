import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTIVITY_THROTTLE_MS, IDLE_WARNING_MS, SESSION_ENDED, STAY, WARNING_TEXT, createActivitySender, nextIdleStep, timeLeftText } from './idle.ts';

test('the exact values and words', () => {
  assert.equal(IDLE_WARNING_MS, 120_000);
  assert.equal(ACTIVITY_THROTTLE_MS, 60_000);
  assert.equal(SESSION_ENDED, 'Your session ended. Sign in again to carry on.');
  assert.equal(WARNING_TEXT, "You'll be signed out in 2 minutes.");
  assert.equal(STAY, 'Stay signed in');
});

test('nextIdleStep waits until 2 minutes before the end, warns inside them, and ends at the end', () => {
  const end = 10_000_000;
  assert.deepEqual(nextIdleStep(end - 600_000, end), { kind: 'wait', at: end - 120_000 });
  assert.deepEqual(nextIdleStep(end - 120_001, end), { kind: 'wait', at: end - 120_000 });
  assert.deepEqual(nextIdleStep(end - 120_000, end), { kind: 'warn', endsAt: end });
  assert.deepEqual(nextIdleStep(end - 1, end), { kind: 'warn', endsAt: end });
  assert.deepEqual(nextIdleStep(end, end), { kind: 'ended' });
  assert.deepEqual(nextIdleStep(end + 5_000, end), { kind: 'ended' });
});

test('the sender sends once for many inputs within a minute, and again after a minute', async () => {
  let t = 1_000;
  let sent = 0;
  const s = createActivitySender(async () => void sent++, () => t);
  for (let i = 0; i < 20; i++) {
    s.input();
    t += 1_000;
  }
  assert.equal(sent, 1);
  t = 1_000 + ACTIVITY_THROTTLE_MS - 1;
  s.input();
  assert.equal(sent, 1);
  t = 1_000 + ACTIVITY_THROTTLE_MS;
  s.input();
  assert.equal(sent, 2);
});

test('a failed send does not throw out of the input handler', async () => {
  const s = createActivitySender(() => Promise.reject(new Error('down')), () => 0);
  s.input();
  await new Promise((r) => setTimeout(r, 0));
});

test('time left is said in words, in steps of 15 seconds', () => {
  assert.equal(timeLeftText(120_000), '2 minutes left');
  assert.equal(timeLeftText(119_000), '2 minutes left');
  assert.equal(timeLeftText(105_000), '1 minute 45 seconds left');
  assert.equal(timeLeftText(60_000), '1 minute left');
  assert.equal(timeLeftText(46_000), '1 minute left');
  assert.equal(timeLeftText(45_000), '45 seconds left');
  assert.equal(timeLeftText(1_000), '15 seconds left');
  assert.equal(timeLeftText(0), '15 seconds left');
});
