import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OUTSIDE_INVITE_NOTICE, askableAddress, byDisplayName, outsideInviteNotice, outsideTag, rolesFor, SHARING_NOTICE, secondCheckText, personLabel, personSpokenName, markOfField, showSharingNotice } from './person.ts';

const jane = { displayName: 'Jane Tan', outside: true, outsideDomain: 'partnerco.example' };

test('a person from the organisation is the name alone', () => {
  assert.equal(personLabel({ displayName: 'Ada Lim' }), 'Ada Lim');
  assert.equal(personLabel({ displayName: 'Ada Lim', outside: false, outsideDomain: null }), 'Ada Lim');
  assert.equal(personSpokenName({ displayName: 'Ada Lim', outside: false, outsideDomain: null }), 'Ada Lim');
});

test('an external partner carries External Partner and the domain, in text', () => {
  assert.equal(personLabel(jane), 'Jane Tan · External Partner · partnerco.example');
  assert.equal(personSpokenName(jane), 'Jane Tan, external partner, partnerco.example');
  assert.equal(personLabel({ displayName: 'Jane Tan', outside: true, outsideDomain: null }), 'Jane Tan · External Partner');
  assert.equal(personSpokenName({ displayName: 'Jane Tan', outside: true, outsideDomain: null }), 'Jane Tan, external partner');
});

test('the mark alone, beside a quoted name or a stored location, reads as the full label does', () => {
  assert.deepEqual(outsideTag(jane), { text: 'External Partner · partnerco.example', spoken: 'external partner, partnerco.example' });
  assert.deepEqual(outsideTag({ outside: true, outsideDomain: null }), { text: 'External Partner', spoken: 'external partner' });
  assert.equal(outsideTag({ outside: false, outsideDomain: null }), null);
  assert.equal(outsideTag({}), null);
});

test('a leadership card or grant names its person through sibling keys', () => {
  const card = { projectManager: 'Jane Tan', projectManagerOutside: true, projectManagerOutsideDomain: 'partnerco.example' };
  assert.equal(personLabel(markOfField(card, 'projectManager')), 'Jane Tan · External Partner · partnerco.example');
  assert.equal(personLabel(markOfField({ userName: 'Ada Lim', userNameOutside: false, userNameOutsideDomain: null }, 'userName')), 'Ada Lim');
});

test('a plain-string name takes its mark from the sibling keys', () => {
  const row = { proposedBy: 'Jane Tan', proposedByOutside: true, proposedByOutsideDomain: 'partnerco.example' };
  assert.deepEqual(markOfField(row, 'proposedBy'), { displayName: 'Jane Tan', outside: true, outsideDomain: 'partnerco.example' });
  assert.deepEqual(markOfField({ by: 'Ada' }, 'by'), { displayName: 'Ada', outside: false, outsideDomain: null });
});

test('the sharing notice states the fact, and shows only when the project includes external partners', () => {
  assert.equal(SHARING_NOTICE.lead, 'This project includes external partners.');
  assert.equal(SHARING_NOTICE.body, 'People from other organisations will be able to read this. Choose Restricted if they should not.');
  assert.equal(showSharingNotice({ includesOutsideMembers: true }), true);
  assert.equal(showSharingNotice({ includesOutsideMembers: false }), false);
  assert.equal(showSharingNotice({}), false);
  assert.equal(showSharingNotice(null), false);
});

test('the phone check reads as the provider reported it', () => {
  assert.equal(secondCheckText('confirmed'), 'Phone check: confirmed at last sign-in');
  assert.equal(secondCheckText('not_reported'), 'Phone check: not reported');
});

test('the invite form offers only Member for an outside address, and says so before sending', () => {
  assert.equal(OUTSIDE_INVITE_NOTICE.lead, 'This person is outside your organisation.');
  assert.equal(OUTSIDE_INVITE_NOTICE.body, 'They will join as an external partner: they see this project like any Member and nothing else in Kainow.');
  const roles = ['member', 'deputy_pm', 'sponsor'] as const;
  assert.deepEqual(rolesFor(roles, { outside: true, allowed: true }), ['member']);
  assert.deepEqual(rolesFor(roles, { outside: false, allowed: true }), ['member', 'deputy_pm', 'sponsor']);
  assert.deepEqual(rolesFor(roles, null), ['member', 'deputy_pm', 'sponsor']);
  assert.equal(askableAddress('jane@partnerco.example'), true);
  assert.equal(askableAddress('jane@partnerco'), false);
  assert.equal(askableAddress(''), false);
});

test('the invite form and every "Invite by email" task picker decide the notice the same way (D148 known issue (i), fixed)', () => {
  assert.equal(outsideInviteNotice({ outside: true, allowed: true }), 'notice');
  assert.equal(outsideInviteNotice({ outside: true, allowed: false }), 'not_allowed');
  assert.equal(outsideInviteNotice({ outside: false, allowed: true }), null);
  assert.equal(outsideInviteNotice(null), null, 'no answer yet, or none: nothing extra');
});

test('people in a picker go by display name: locale-aware, case ignored, numbers in order, then by id', () => {
  const people = [
    { id: '5', displayName: 'zara Lim' },
    { id: '4', displayName: 'Ánh Pham' },
    { id: '3', displayName: 'Ben 10' },
    { id: '2', displayName: 'Ben 2' },
    { id: '9', displayName: 'amy Ong' },
    { id: '1', displayName: 'Amy Ong' },
  ];
  assert.deepEqual([...people].sort(byDisplayName).map((p) => p.id), ['1', '9', '4', '2', '3', '5']);
});
