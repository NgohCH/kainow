import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SHARING_NOTICE, personLabel, personSpokenName, markOfField, showSharingNotice } from './person.ts';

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
