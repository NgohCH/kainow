import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { checkContractFields, checkObligationFields, readContract, readObligation } from './fields';

const ID = '01890000-0000-7000-8000-000000000001';
const CONTRACT = { termKind: 'fixed', startOn: '2026-04-01', endOn: '2027-03-31', title: 'Lease', counterparty: 'Vendor A', categoryId: ID, ownerId: ID, picId: ID, renewal: 'none' };
const OBLIGATION = { type: 'payment', title: 'Rent', dueOn: '2026-05-01', picId: ID };

describe('contract fields', () => {
  test('every problem is returned, each with its field, in field order', () => {
    const r = checkContractFields({ termKind: 'fixed', startOn: '2026-04-01', endOn: '2026-03-01', title: '', counterparty: 'Vendor A', categoryId: ID, ownerId: ID, picId: ID, renewal: 'none' }, {});
    assert.ok('problems' in r);
    assert.deepEqual(r.problems, [
      { field: 'endOn', message: 'Give an end date on or after the effective date.' },
      { field: 'title', message: 'Give a title (up to 200 characters).' },
    ]);
  });

  test('readContract throws the first problem, as before', () => {
    assert.throws(() => readContract({ termKind: 'x' }, {}), { message: 'Choose the term: fixed period, open-ended or one-off.' });
  });

  test('a credential in the notes is a problem of the notes field, not an exception', () => {
    const r = checkContractFields({ ...CONTRACT, notes: 'The portal uses AKIAABCDEFGHIJKLMNOP until March.' }, {});
    assert.deepEqual(r, {
      problems: [{ field: 'notes', message: 'Not posted: this looks like it contains AWS access key. Remove it and post again.' }],
    });
  });

  test('a problem in one field does not cause another in a field that depends on it', () => {
    assert.deepEqual(checkContractFields({ ...CONTRACT, startOn: '', valueAmount: '1.234', valueCurrency: 'MYR' }, {}), {
      problems: [
        { field: 'startOn', message: 'Give the effective date.' },
        { field: 'valueAmount', message: 'Enter an amount with at most 2 decimal places.' },
      ],
    });
  });

  test('a value without its currency, or a currency without its value, reports the missing one', () => {
    const message = 'Give both the value and its currency, or neither.';
    assert.deepEqual(checkContractFields({ ...CONTRACT, valueAmount: '10' }, {}), { problems: [{ field: 'valueCurrency', message }] });
    assert.deepEqual(checkContractFields({ ...CONTRACT, valueCurrency: 'MYR' }, {}), { problems: [{ field: 'valueAmount', message }] });
  });

  test('good fields come back normalised over the base, and those of another term kind are cleared', () => {
    const base = readContract({ ...CONTRACT, noticeDays: 30 }, {});
    assert.deepEqual(checkContractFields({ termKind: 'open', title: ' Lease 2 ', valueAmount: 10, valueCurrency: 'MYR' }, base), {
      fields: { ...base, termKind: 'open', title: 'Lease 2', endOn: null, renewal: null, noticeDays: null, valueAmount: '10.00', valueCurrency: 'MYR' },
    });
  });
});

describe('obligation fields', () => {
  test('an obligation with an amount on a deliverable reports the amount field', () => {
    const src = { ...OBLIGATION, type: 'deliverable', amount: '10', currency: 'MYR' };
    const message = 'Only a payment or stamp duty has an amount.';
    assert.deepEqual(checkObligationFields(src, {}), { problems: [{ field: 'amount', message }] });
    assert.throws(() => readObligation(src, {}), { message });
  });

  test('every problem is returned, and readObligation throws the first', () => {
    const src = { ...OBLIGATION, type: 'condition', title: '', dueOn: '1 May 2026', repeat: { rule: { every: 'week' } } };
    assert.deepEqual(checkObligationFields(src, {}), {
      problems: [
        { field: 'title', message: 'Give the obligation a title (up to 200 characters).' },
        { field: 'dueOn', message: 'Give the due date.' },
        { field: 'repeat', message: "A condition can't repeat." },
      ],
    });
    assert.throws(() => readObligation(src, {}), { message: 'Give the obligation a title (up to 200 characters).' });
  });
});
