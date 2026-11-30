import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { secondCheckReported } from './second-check';

describe('reading the phone check from amr', () => {
  test('mfa is a second check', () => assert.equal(secondCheckReported({ amr: ['mfa'] }), true));
  test('a password and a one-time code are two kinds, so a second check', () => assert.equal(secondCheckReported({ amr: ['pwd', 'otp'] }), true));
  test('a password alone is not', () => assert.equal(secondCheckReported({ amr: ['pwd'] }), false));
  test('no amr means not reported', () => assert.equal(secondCheckReported({}), null));
  test('the same kind twice is still one kind', () => assert.equal(secondCheckReported({ amr: ['pwd', 'pwd'] }), false));
  test('an unknown method does not count as a second kind', () => assert.equal(secondCheckReported({ amr: ['pwd', 'rsa'] }), false));
  test('a fingerprint after a hardware key is two kinds', () => assert.equal(secondCheckReported({ amr: ['hwk', 'fpt'] }), true));
  test('an amr that is not a list of strings is not reported', () => {
    assert.equal(secondCheckReported({ amr: 'mfa' }), null);
    assert.equal(secondCheckReported({ amr: [1, 2] }), false);
  });
});
