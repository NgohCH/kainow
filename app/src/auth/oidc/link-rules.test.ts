import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { PERSONAL_MICROSOFT_TENANT, decideLink } from './link-rules';

const ORG = '11111111-2222-3333-4444-555555555555';
const OTHER = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const settings = { tenantId: ORG };
const staff = { outside: false, linked: false };
const outsider = { outside: true, linked: false };

describe('which provider accounts may link to which Kainow accounts', () => {
  test('staff with Google are told to use Microsoft', () => {
    assert.equal(decideLink(staff, { provider: 'google', emailVerified: true }, settings), 'staff_use_microsoft');
  });
  test('staff from a foreign tenant are told to use Microsoft', () => {
    assert.equal(decideLink(staff, { provider: 'microsoft', tid: OTHER }, settings), 'staff_use_microsoft');
  });
  test('staff from the organisation tenant link, comparing the tenant without case', () => {
    assert.equal(decideLink(staff, { provider: 'microsoft', tid: ORG.toUpperCase() }, settings), 'link');
  });
  test('an outsider with a verified Google address links', () => {
    assert.equal(decideLink(outsider, { provider: 'google', emailVerified: true }, settings), 'link');
  });
  test('an outsider with an unverified Google address is refused', () => {
    assert.equal(decideLink(outsider, { provider: 'google', emailVerified: false }, settings), 'account');
    assert.equal(decideLink(outsider, { provider: 'google' }, settings), 'account');
  });
  test('an outsider from a foreign tenant needs the emailed proof', () => {
    assert.equal(decideLink(outsider, { provider: 'microsoft', tid: OTHER }, settings), 'needs_proof');
  });
  test('an outsider with a personal Microsoft account needs the emailed proof', () => {
    assert.equal(PERSONAL_MICROSOFT_TENANT, '9188040d-6c67-4c5b-b112-36a304b66dad');
    assert.equal(decideLink(outsider, { provider: 'microsoft', tid: PERSONAL_MICROSOFT_TENANT }, settings), 'needs_proof');
  });
  test("an outsider from the organisation's own tenant is refused", () => {
    assert.equal(decideLink(outsider, { provider: 'microsoft', tid: ORG }, settings), 'account');
  });
  test('an account already linked to this provider account needs no proof again', () => {
    assert.equal(decideLink({ outside: true, linked: true }, { provider: 'microsoft', tid: OTHER }, settings), 'link');
    assert.equal(decideLink({ outside: true, linked: true }, { provider: 'google', emailVerified: false }, settings), 'link');
  });
  test('a linked account still meets the staff and own-tenant rules', () => {
    assert.equal(decideLink({ outside: false, linked: true }, { provider: 'google', emailVerified: true }, settings), 'staff_use_microsoft');
    assert.equal(decideLink({ outside: true, linked: true }, { provider: 'microsoft', tid: ORG }, settings), 'account');
  });
  test('with no tenant configured nobody links as staff', () => {
    assert.equal(decideLink(staff, { provider: 'microsoft', tid: ORG }, { tenantId: null }), 'staff_use_microsoft');
  });
});
