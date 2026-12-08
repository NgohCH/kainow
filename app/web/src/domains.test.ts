import assert from 'node:assert/strict';
import { test } from 'node:test';
import { domainRemovalEffects } from './domains.ts';

test('removing a domain says what it stops: invitations, new projects, and colleagues becoming outside', () => {
  const t = domainRemovalEffects('example.org');
  assert.match(t, /@example\.org/);
  assert.match(t, /open invitations/);
  assert.match(t, /new project/);
  assert.match(t, /outside the organisation/);
  assert.equal(domainRemovalEffects('@example.org'), t);
});
