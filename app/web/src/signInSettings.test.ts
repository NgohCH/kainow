import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  connectionState, identityWord, lastSignInText, phoneCheckText, switchOffSummary, testReturn, visibleTestResult, SIGN_IN_PAGE, startTestUrl, codesOffBlock,
} from './signInSettings.ts';

test('connectionState: Set up, Not set up, Failing', () => {
  assert.equal(connectionState({ tenantId: 't', clientId: 'c', hasSecret: true }), 'Set up');
  assert.equal(connectionState({ tenantId: null, clientId: 'c', hasSecret: true }), 'Not set up', 'Microsoft needs its tenant');
  assert.equal(connectionState({ tenantId: 't', clientId: 'c', hasSecret: false }), 'Not set up');
  assert.equal(connectionState({ clientId: 'g', hasSecret: true }), 'Set up', 'Google has no tenant');
  assert.equal(connectionState({ clientId: null, hasSecret: false }), 'Not set up');
  assert.equal(connectionState({ clientId: 'g', hasSecret: true, failing: true }), 'Failing');
  assert.equal(connectionState({ clientId: null, hasSecret: false, failing: true }), 'Not set up', 'nothing saved cannot fail');
});

test('switchOffSummary says who keeps their place and what stops working', () => {
  assert.equal(switchOffSummary({ activeOrScheduled: 0, openInvitations: 0 }), '0 external partners keep their place; 0 open invitations will stop working.');
  assert.equal(switchOffSummary({ activeOrScheduled: 1, openInvitations: 1 }), '1 external partner keeps their place; 1 open invitation will stop working.');
  assert.equal(switchOffSummary({ activeOrScheduled: 4, openInvitations: 2 }), '4 external partners keep their place; 2 open invitations will stop working.');
});

test('testReturn reads the result a test sign-in left in the address', () => {
  assert.equal(testReturn('#/settings/sign-in'), null);
  assert.deepEqual(testReturn('#/settings/sign-in?googleTest=ok&address=ana%40gmail.example'), { ok: true, text: 'Google sign-in works. Kainow reached Google as ana@gmail.example.' });
  assert.equal(testReturn('#/settings/sign-in?test=failed&reason=unreachable')?.ok, false);
  assert.match(testReturn('#/settings/sign-in?test=failed&reason=unreachable')!.text, /could not reach/i);
  assert.match(testReturn('#/settings/sign-in?test=failed&reason=rejected')!.text, /rejected/i);
  assert.match(testReturn('#/settings/sign-in?test=failed&reason=token')!.text, /could not be checked|not valid/i);
  assert.match(testReturn('#/settings/sign-in?test=failed&reason=whatever')!.text, /did not work/i);
  assert.equal(testReturn('#/settings/sign-in?test=failed&reason=busy')!.text, 'Too many sign-ins at once. Wait a minute and try again.');
});

test("a Microsoft Test refused for the account says why (review I3)", () => {
  assert.match(testReturn('#/settings/sign-in?test=failed&reason=other_user')!.text, /as someone else/);
  assert.match(testReturn('#/settings/sign-in?test=failed&reason=tenant')!.text, /tenant/);
  assert.match(testReturn('#/settings/sign-in?test=failed&reason=account')!.text, /could not sign you in/);
  assert.match(testReturn('#/settings/sign-in?test=failed&reason=expired')!.text, /too long/);
  for (const r of ['other_user', 'tenant', 'account', 'expired']) assert.equal(testReturn(`#/settings/sign-in?test=failed&reason=${r}`)?.ok, false);
});

test('an old test result is not left beside "Saved." (audit L29)', () => {
  const failed = '#/settings/sign-in?test=failed&reason=rejected';
  assert.equal(visibleTestResult(failed, false)?.ok, false);
  assert.equal(visibleTestResult(failed, true), null);
  assert.equal(visibleTestResult('#/settings/sign-in', false), null);
});

test('startTestUrl opens a test sign-in that returns to this page', () => {
  assert.equal(SIGN_IN_PAGE, '#/settings/sign-in');
  assert.equal(startTestUrl('microsoft'), '/api/auth/oidc/microsoft/start?purpose=test&returnTo=%23%2Fsettings%2Fsign-in');
  assert.equal(startTestUrl('google'), '/api/auth/oidc/google/start?purpose=test&returnTo=%23%2Fsettings%2Fsign-in');
});

test('codesOffBlock explains a disabled Off control, and says nothing when it is usable', () => {
  assert.equal(codesOffBlock({ microsoftSetUp: false, everyday: true, sessionMethod: 'microsoft' }), 'Sign in with Microsoft first, so we know it works for you.');
  assert.equal(codesOffBlock({ microsoftSetUp: true, everyday: true, sessionMethod: 'microsoft' }), null);
  assert.equal(codesOffBlock({ microsoftSetUp: true, everyday: true, sessionMethod: 'email_code' }), 'Sign in with Microsoft first, so we know it works for you.', 'a code session cannot turn codes Off');
  assert.equal(codesOffBlock({ microsoftSetUp: false, everyday: false, sessionMethod: 'email_code' }), null, 'already Off: turning On is always allowed');
});

test('phoneCheckText and lastSignInText', () => {
  assert.equal(phoneCheckText('confirmed'), 'Phone check: confirmed at last sign-in');
  assert.equal(phoneCheckText('not_reported'), 'Phone check: not reported');
  assert.equal(phoneCheckText(null), null);
  assert.equal(lastSignInText(null), 'Never signed in');
  assert.match(lastSignInText('2026-11-11T02:00:00.000Z'), /^Last sign-in /);
  assert.equal(identityWord('microsoft'), 'Microsoft');
  assert.equal(identityWord('google'), 'Google');
});
