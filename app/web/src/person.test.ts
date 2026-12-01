import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OUTSIDE_INVITE_NOTICE, askableAddress, byDisplayName, rolesFor, SHARING_NOTICE, secondCheckText, personLabel, personSpokenName, markOfField, showSharingNotice } from './person.ts';

const jane = { displayName: 'Jane Tan', outside: true, outsideDomain: 'partnerco.example' };

test('a person from the organisation is the name alone', () => {
  assert.equal(personLabel({ displayName: 'Ada Lim' }), 'Ada Lim');
  assert.equal(personLabel({ displayName: 'Ada Lim', outside: false, outsideDomain: null }), 'Ada Lim');
  assert.equal(personSpokenName({ displayName: 'Ada Lim', outside: false, outsideDomain: null }), 'Ada Lim');
});

test('an outside member carries Outside and the domain, in text', () => {
  assert.equal(personLabel(jane), 'Jane Tan · Outside · partnerco.example');
  assert.equal(personSpokenName(jane), 'Jane Tan, outside member, partnerco.example');
  assert.equal(personLabel({ displayName: 'Jane Tan', outside: true, outsideDomain: null }), 'Jane Tan · Outside');
  assert.equal(personSpokenName({ displayName: 'Jane Tan', outside: true, outsideDomain: null }), 'Jane Tan, outside member');
});

test('a plain-string name takes its mark from the sibling keys', () => {
  const row = { proposedBy: 'Jane Tan', proposedByOutside: true, proposedByOutsideDomain: 'partnerco.example' };
  assert.deepEqual(markOfField(row, 'proposedBy'), { displayName: 'Jane Tan', outside: true, outsideDomain: 'partnerco.example' });
  assert.deepEqual(markOfField({ by: 'Ada' }, 'by'), { displayName: 'Ada', outside: false, outsideDomain: null });
});

test('the sharing notice states the fact, and shows only when the project includes outside members', () => {
  assert.equal(SHARING_NOTICE.lead, 'This project includes outside members.');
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
  assert.equal(OUTSIDE_INVITE_NOTICE.body, 'They will join as an outside Member: they see this project like any Member and nothing else in Kainow.');
  const roles = ['member', 'deputy_pm', 'sponsor'] as const;
  assert.deepEqual(rolesFor(roles, { outside: true, allowed: true }), ['member']);
  assert.deepEqual(rolesFor(roles, { outside: false, allowed: true }), ['member', 'deputy_pm', 'sponsor']);
  assert.deepEqual(rolesFor(roles, null), ['member', 'deputy_pm', 'sponsor']);
  assert.equal(askableAddress('jane@partnerco.example'), true);
  assert.equal(askableAddress('jane@partnerco'), false);
  assert.equal(askableAddress(''), false);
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
