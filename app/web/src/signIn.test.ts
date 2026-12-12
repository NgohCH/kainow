import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NEW_CODE_SENT, NO_METHOD_MESSAGE, SECOND_CHECK_NOTICE, resendHint, resendWaitSeconds, failureMessage, hashFailure, mustShowSecondCheckNotice, providerUrl, safeReturnTo, signInChoices, signedInTarget } from './signIn.ts';

const all = { microsoft: true, google: true, emailCodes: true };

test('a failed sign-in never says whether an account exists', () => {
  assert.equal(
    failureMessage('account'),
    'Kainow could not sign you in with that account. Use the Microsoft or Google account for the address you were invited on, or ask the person who invited you.',
  );
  assert.equal(failureMessage('anything_new'), failureMessage('account'));
  assert.equal(failureMessage('link_code_limit'), failureMessage('account'));
  assert.equal(failureMessage('link_refused'), failureMessage('account'));
});

test('staff sent to Google are told to use Microsoft', () => {
  assert.equal(failureMessage('staff_use_microsoft'), "Use your organisation's Microsoft account.");
});

test('a link code and an expired sign-in have their own words', () => {
  assert.match(failureMessage('link_code'), /6-digit code/);
  assert.match(failureMessage('expired'), /took too long/);
});

test('a provider that cannot be reached, and a busy minute, have their own words (review M1, I2)', () => {
  assert.equal(
    failureMessage('provider'),
    'Kainow could not reach Microsoft or Google just now. Try again in a few minutes; if it keeps happening, tell your Administrator.',
  );
  assert.equal(failureMessage('busy'), 'Too many sign-ins at once. Wait a minute and try again.');
});

test('the buttons come in order: Microsoft, Google, emailed code', () => {
  assert.deepEqual(signInChoices(all, 'normal').map((c) => c.kind), ['microsoft', 'google', 'email']);
  assert.deepEqual(signInChoices(all, 'normal').map((c) => c.label), ['Sign in with Microsoft', 'Sign in with Google', 'Sign in with an emailed code']);
});

test('Google is hidden when it is not set up; so is Microsoft', () => {
  assert.deepEqual(signInChoices({ ...all, google: false }, 'normal').map((c) => c.kind), ['microsoft', 'email']);
  assert.deepEqual(signInChoices({ ...all, microsoft: false }, 'normal').map((c) => c.kind), ['google', 'email']);
});

test('the emailed code is hidden when everyday codes are Off, except for setup and recovery', () => {
  const off = { ...all, emailCodes: false };
  assert.deepEqual(signInChoices(off, 'normal').map((c) => c.kind), ['microsoft', 'google']);
  assert.deepEqual(signInChoices(off, 'invitation').map((c) => c.kind), ['microsoft', 'google']);
  assert.deepEqual(signInChoices(off, 'setup').map((c) => c.kind), ['microsoft', 'google', 'email']);
  assert.deepEqual(signInChoices(off, 'recovery').map((c) => c.kind), ['microsoft', 'google', 'email']);
});

test('an invitation to an outside address never offers the emailed code (review M5)', () => {
  assert.deepEqual(signInChoices(all, 'invitation', { outside: true }).map((c) => c.kind), ['microsoft', 'google']);
  assert.deepEqual(signInChoices(null, 'invitation', { outside: true }).map((c) => c.kind), []);
  assert.deepEqual(signInChoices(all, 'invitation', { outside: false }).map((c) => c.kind), ['microsoft', 'google', 'email']);
  assert.deepEqual(signInChoices(all, 'normal', { outside: true }).map((c) => c.kind), ['microsoft', 'google', 'email']);
});

test('before the options are known only the emailed code shows', () => {
  assert.deepEqual(signInChoices(null, 'normal').map((c) => c.kind), ['email']);
});

test('returnTo must be a page of this app', () => {
  assert.equal(safeReturnTo('#/projects/abc'), '#/projects/abc');
  assert.equal(safeReturnTo('#//evil.example'), '#/');
  assert.equal(safeReturnTo('#/a' + String.fromCharCode(92) + 'b'), '#/');
  assert.equal(safeReturnTo('https://evil.example/'), '#/');
  assert.equal(safeReturnTo('//evil.example'), '#/');
  assert.equal(safeReturnTo(null), '#/');
  assert.equal(safeReturnTo(''), '#/');
});

test('the provider buttons carry the page to come back to', () => {
  assert.equal(providerUrl('microsoft', '#/projects/a b'), '/api/auth/oidc/microsoft/start?purpose=sign_in&returnTo=%23%2Fprojects%2Fa%20b');
  assert.equal(providerUrl('google', '#/'), '/api/auth/oidc/google/start?purpose=sign_in');
  assert.equal(providerUrl('microsoft', '#/settings/sign-in', 'test'), '/api/auth/oidc/microsoft/start?purpose=test&returnTo=%23%2Fsettings%2Fsign-in');
});

test('the signed-in landing and the failure page are read from the hash', () => {
  assert.equal(signedInTarget('#/signed-in'), '#/');
  assert.equal(signedInTarget('#/signed-in?returnTo=%23%2Fprojects%2Fabc'), '#/projects/abc');
  assert.equal(signedInTarget('#/signed-in?returnTo=%23%2F%2Fevil.example'), '#/');
  assert.equal(signedInTarget('#/projects'), null);
  assert.equal(hashFailure('#/sign-in?failed=link_code'), 'link_code');
  assert.equal(hashFailure('#/sign-in'), null);
  assert.equal(hashFailure('#/projects?failed=x'), null);
});

test('an external partner is told about 2-step verification once', () => {
  assert.equal(mustShowSecondCheckNotice({ outside: true }, { notices: { secondCheck: false } }), true);
  assert.equal(mustShowSecondCheckNotice({ outside: true }, { notices: { secondCheck: true } }), false);
  assert.equal(mustShowSecondCheckNotice({ outside: false }, { notices: { secondCheck: false } }), false);
  assert.equal(mustShowSecondCheckNotice({}, { notices: { secondCheck: false } }), false);
  assert.equal(
    SECOND_CHECK_NOTICE,
    "Please make sure your Microsoft or Google account has 2-step verification turned on. It protects this project's information.",
  );
});

test('with every method Off for a page, the page says who to ask', () => {
  assert.deepEqual(signInChoices({ microsoft: false, google: false, emailCodes: false }, 'normal'), []);
  assert.equal(NO_METHOD_MESSAGE, 'Ask your Administrator how to sign in.');
});

test('"Send a new code" waits out the 60-second gap and says how long is left', () => {
  const sent = Date.UTC(2026, 11, 9, 10, 0, 0);
  assert.equal(resendWaitSeconds(sent, sent), 60);
  assert.equal(resendWaitSeconds(sent, sent + 59_001), 1);
  assert.equal(resendWaitSeconds(sent, sent + 60_000), 0);
  assert.equal(resendWaitSeconds(sent, sent + 120_000), 0);
  assert.equal(resendHint(45), 'You can ask for a new code in 45 seconds.');
  assert.equal(resendHint(1), 'You can ask for a new code in 1 second.');
  assert.equal(resendHint(0), null);
  assert.match(NEW_CODE_SENT, /^If the address has an account/);
});
