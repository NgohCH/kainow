import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { requestLabel } from './role-requests';

describe('requestLabel', () => {
  test('names the role and whatever was suggested', () => {
    assert.equal(requestLabel('owner', 'Jane Tan', 'jane@example.org'), 'Appoint an Owner: suggested Jane Tan (jane@example.org)');
    assert.equal(requestLabel('sponsor', null, 'jane@example.org'), 'Appoint a Sponsor: suggested jane@example.org');
    assert.equal(requestLabel('sponsor', 'Jane Tan', null), 'Appoint a Sponsor: suggested Jane Tan');
    assert.equal(requestLabel('owner', null, null), 'Appoint an Owner');
  });
});
