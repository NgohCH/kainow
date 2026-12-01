import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { outsideInvitationEmail } from './messages';

const at = new Date('2026-12-08T04:00:00Z');
const make = (google: boolean, microsoft: boolean) =>
  outsideInvitationEmail('Example Org', 'Pilot', 'Member', 'jane@partnerco.example', 'https://kainow.example/#/invitations/abc', 'https://kainow.example', at, {
    google,
    microsoft,
  }).body;

describe('the invitation email to an outside address', () => {
  test('explains that their own address works, without a Gmail or Outlook mailbox', () => {
    const body = make(true, true);
    assert.match(body, /^Example Org has invited you to the project "Pilot" in Kainow as Member\./);
    assert.match(body, /HOW TO SIGN IN/);
    assert.match(body, /a Google or Microsoft account whose sign-in name is this email address: jane@partnerco\.example/);
    assert.match(body, /You do not need a Gmail or Outlook mailbox/);
    assert.match(body, /Google Workspace or Microsoft 365/);
  });

  test('gives the steps in order: create the account, turn on 2-step verification, sign in, accept', () => {
    const body = make(true, true);
    const order = ['1. Already have', '2. If not, create one', '3. In that account', '4. Open Kainow', '5. Then open this link'].map((s) => body.indexOf(s));
    assert.ok(order.every((i) => i >= 0), 'every step is there');
    assert.deepEqual([...order].sort((a, b) => a - b), order, 'in order');
    assert.match(body, /accounts\.google\.com\/signup[^\n]*jane@partnerco\.example/);
    assert.match(body, /signup\.live\.com[^\n]*jane@partnerco\.example[^\n]*do not make a new outlook\.com address/);
    assert.match(body, /Google Authenticator or Microsoft Authenticator/);
    assert.match(body, /"Sign in with Google" or "Sign in with Microsoft"/);
    assert.match(body, / {3}https:\/\/kainow\.example\n/);
    assert.match(body, / {3}https:\/\/kainow\.example\/#\/invitations\/abc\n/);
    assert.match(body, /The invitation expires on 2026-12-08 04:00 UTC\./);
  });

  test('names only Google when only Google is offered, and says nothing of the Microsoft one-time code', () => {
    const body = make(true, false);
    assert.match(body, /with a Google account whose sign-in name/);
    assert.match(body, /choose "Sign in with Google", signing in as jane@partnerco.example/);
    assert.doesNotMatch(body, /Microsoft 365|signup\.live\.com|account\.microsoft\.com|one-time code|"Sign in with Microsoft"/);
  });

  test('names only Microsoft when only Microsoft is offered, with the one-time code at first sign-in', () => {
    const body = make(false, true);
    assert.match(body, /with a Microsoft account whose sign-in name/);
    assert.match(body, /choose "Sign in with Microsoft", signing in as jane@partnerco.example/);
    assert.match(body, /The first time you sign in with Microsoft, Kainow emails a one-time code to this address/);
    assert.doesNotMatch(body, /Google Workspace|accounts\.google\.com|myaccount\.google\.com|"Sign in with Google"/);
  });

  test('never offers an emailed sign-in code or a password', () => {
    const body = make(true, true);
    assert.doesNotMatch(body, /sign in with the code Kainow emails you/);
    assert.match(body, /Kainow does not use passwords\./);
  });
});
