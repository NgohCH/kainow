import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { RawRow } from '../../imports/parse';
import { type CheckContext, type CheckedContract, checkUpload, sameKey } from './check';
import { CONTRACT_HEADINGS, OBLIGATION_HEADINGS } from './columns';

const id = (n: number): string => `01890000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const SOFTWARE = { id: id(1), name: 'Software' };
const SERVICES = { id: id(2), name: 'Services' };
const FINANCE = { id: id(3), name: 'Finance' };
const ADA = { id: id(11), name: 'Ada' };
const DEE = { id: id(12), name: 'Dee' };

const context = (over: Partial<CheckContext> = {}): CheckContext => ({
  today: '2026-12-10',
  categories: new Map([['software', SOFTWARE], ['services', SERVICES]]),
  departments: new Map([['finance', FINANCE]]),
  currencies: ['MYR'],
  people: new Map([['ada@example.org', ADA], ['dee@example.org', DEE]]),
  takenReferences: new Set(),
  existing: new Map(),
  ...over,
});

type Cells = Record<string, string>;
const raw = (headings: readonly string[], line: number, cells: Cells): RawRow => {
  for (const h of Object.keys(cells)) assert.ok(headings.includes(h), `no such heading: ${h}`);
  return { line, cells: { ...Object.fromEntries(headings.map((h) => [h, ''])), ...cells } };
};

/** The four fields always needed. */
const NEEDED: Cells = { Title: 'Accounting software', Category: 'Software', Counterparty: 'Vendor A', 'Owner email': 'ada@example.org' };
const OPEN: Cells = { ...NEEDED, 'Effective date': '2026-04-01', 'Signed date': '2026-03-12' };
const ONE_OFF: Cells = { ...OPEN, Term: 'One-off' };
/** A signed fixed period still running, with nothing to warn about. */
const RUNNING: Cells = { ...OPEN, 'End date': '2027-03-31' };

const contractRow = (cells: Cells, line = 2): RawRow => raw(CONTRACT_HEADINGS, line, cells);
const obligationRow = (cells: Cells, line = 14): RawRow => raw(OBLIGATION_HEADINGS, line, { Contract: 'L1', Type: 'Payment', 'Due date': '2027-01-28', ...cells });

/** One contract, labelled L1, with these obligations from row 14 down. */
function check(cells: Cells, obligations: Cells[] = [], over: Partial<CheckContext> = {}): CheckedContract {
  const r = checkUpload([contractRow({ 'Row label': 'L1', ...cells })], obligations.map((o, i) => obligationRow(o, 14 + i)), context(over));
  assert.deepEqual(r.strays, []);
  assert.equal(r.contracts.length, 1);
  return r.contracts[0];
}
const reasons = (cells: Cells, obligations: Cells[] = [], over: Partial<CheckContext> = {}): string[] => {
  const c = check(cells, obligations, over);
  assert.equal(c.result, c.reasons.length > 0 ? 'needs_fixing' : c.warnings.length > 0 ? 'warning' : 'ready');
  return c.reasons;
};
/** The reasons of contracts on rows 2, 3 and so on. */
const several = (rows: Cells[]): string[][] => checkUpload(rows.map((cells, i) => contractRow(cells, 2 + i)), [], context()).contracts.map((c) => c.reasons);

const DRAFT = 'Comes in as a Draft and sends no reminders. If it is signed, put Yes under Signed.';
const SILENT = 'No reminders will be sent: this contract has no end date, no Review date and no obligations.';
const TWO_CURRENCIES = { currencies: ['MYR', 'SGD'] };

describe('contract rows: signed and effective dates', () => {
  test('the least row: what is blank is filled in, and the silent contract is warned about', () => {
    assert.deepEqual(checkUpload([contractRow({ ...NEEDED, 'Signed date': '2026-03-12' })], [], context()), {
      contracts: [
        {
          line: 2,
          title: 'Accounting software',
          category: 'Software',
          owner: 'Ada',
          signed: true,
          signedOn: '2026-03-12',
          startOn: '2026-03-12',
          endOn: null,
          currentTermStart: null,
          comesInAs: 'active',
          result: 'warning',
          reasons: [],
          warnings: [SILENT],
          filled: ['Effective date: the signed date', 'PIC: the owner', 'Term: Open-ended'],
          fields: {
            reference: null, title: 'Accounting software', categoryId: SOFTWARE.id, counterparty: 'Vendor A', departmentId: null, ownerId: ADA.id, picId: ADA.id,
            termKind: 'open', startOn: '2026-03-12', endOn: null, reviewOn: null, signedOn: '2026-03-12', renewal: null, noticeDays: null, conditional: false,
            valueAmount: null, valueCurrency: null, documentRef: null, notes: null,
          },
          obligations: [],
        },
      ],
      strays: [],
    });
  });

  test('an effective date only comes in as a Draft, with a warning', () => {
    const c = check({ ...NEEDED, 'Effective date': '2026-04-01' });
    assert.equal(c.comesInAs, 'draft');
    assert.equal(c.signed, false);
    assert.equal(c.result, 'warning');
    assert.deepEqual(c.warnings, [DRAFT]);
  });

  test('neither date gives one reason', () => {
    assert.deepEqual(reasons(NEEDED), ['Effective date or Signed date: give at least one']);
  });

  test('effective before, on and after the signed date are all ready', () => {
    for (const effective of ['2026-03-01', '2026-03-12', '2027-02-01']) {
      const c = check({ ...RUNNING, 'Effective date': effective });
      assert.equal(c.result, 'ready', effective);
      assert.equal(c.comesInAs, 'active');
      assert.equal(c.startOn, effective);
      assert.equal(c.signedOn, '2026-03-12');
    }
  });

  test('Signed Yes without a date is Active with no signed date', () => {
    const c = check({ ...RUNNING, 'Signed date': '', Signed: 'yes' });
    assert.equal(c.comesInAs, 'active');
    assert.equal(c.signed, true);
    assert.equal(c.signedOn, null);
    assert.equal(c.fields?.signedOn, null);
  });

  test('Signed No with a signed date needs fixing', () => {
    assert.deepEqual(reasons({ ...RUNNING, Signed: 'No' }), ['Signed: says No, but there is a signed date']);
  });

  test('a signed date after today needs fixing; today is fine', () => {
    assert.deepEqual(reasons({ ...RUNNING, 'Signed date': '2026-12-11' }), ["Signed date: can't be in the future"]);
    assert.deepEqual(reasons({ ...RUNNING, 'Signed date': '2026-12-10' }), []);
  });

  test('a date in another form needs fixing, with one reason for each', () => {
    const why = 'write it as 2027-03-31, or use an Excel date';
    assert.deepEqual(reasons({ ...RUNNING, 'End date': '03/04/2027' }), [`End date: ${why}`]);
    assert.deepEqual(reasons({ ...RUNNING, 'Effective date': '2026-02-30', 'Signed date': '12 Mar 2026', 'Current term started': '1/4/26' }), [
      `Effective date: ${why}`,
      `Signed date: ${why}`,
      `Current term started: ${why}`,
    ]);
    assert.deepEqual(reasons({ ...NEEDED, 'Signed date': '12 Mar 2026' }), [`Signed date: ${why}`]);
  });
});

describe('contract rows: the term', () => {
  test('an end date with Term blank is a fixed period that does not renew', () => {
    const c = check(RUNNING);
    assert.equal(c.fields?.termKind, 'fixed');
    assert.equal(c.fields?.renewal, 'none');
    assert.deepEqual(c.filled, ['PIC: the owner', 'Term: Fixed period', 'Renewal: None']);
  });

  test('a column that does not belong to the term needs fixing', () => {
    const openEnded = { ...OPEN, Term: 'Open-ended' };
    assert.deepEqual(reasons({ ...ONE_OFF, 'End date': '2027-03-31' }), ['End date: a one-off contract has none']);
    assert.deepEqual(reasons({ ...openEnded, 'End date': '2027-03-31' }), ['End date: an open-ended contract has none']);
    for (const cells of [ONE_OFF, openEnded]) {
      assert.deepEqual(reasons({ ...cells, 'Current term started': '2026-05-01', Renewal: 'By decision', 'Notice period (days)': '30' }), [
        'Current term started: only for a fixed period',
        'Renewal: only for a fixed period',
        'Notice period (days): only for a fixed period',
      ]);
    }
    for (const cells of [ONE_OFF, RUNNING]) assert.deepEqual(reasons({ ...cells, 'Review date': '2027-06-01' }), ['Review date: only for an open-ended contract']);
  });

  test('a fixed period without its end date gives one reason', () => {
    assert.deepEqual(reasons({ ...OPEN, Term: 'Fixed period', Renewal: 'By decision' }), ['End date: needed for a fixed period']);
    assert.deepEqual(reasons({ ...OPEN, Renewal: 'By decision', 'Notice period (days)': '30' }), ['End date: needed with Renewal']);
  });

  test("the form's own checks name their column", () => {
    assert.deepEqual(reasons({ ...RUNNING, 'End date': '2026-03-31', 'Notice period (days)': '3651', Notes: 'x'.repeat(2001) }), [
      'End date: give an end date on or after the effective date',
      'Notice period (days): the notice period must be 1 to 3,650 days',
      'Notes: notes can be up to 2,000 characters',
    ]);
    assert.deepEqual(reasons({ ...RUNNING, 'Notice period (days)': 'two months' }), ['Notice period (days): the notice period must be 1 to 3,650 days']);
    assert.deepEqual(reasons({ ...RUNNING, Notes: 'The portal uses AKIAABCDEFGHIJKLMNOP until March.' }), [
      'Notes: this looks like it contains AWS access key. Remove it and upload the file again',
    ]);
  });

  test('Renewal None is accepted on any term, as it says what is already true', () => {
    for (const cells of [ONE_OFF, { ...OPEN, Term: 'Open-ended' }, OPEN]) {
      const c = check({ ...cells, Renewal: 'none' });
      assert.deepEqual(c.reasons, []);
      assert.equal(c.fields?.termKind, cells === ONE_OFF ? 'one_off' : 'open');
      assert.equal(c.fields?.renewal, null);
    }
    for (const renewal of ['Renews automatically', 'By decision']) assert.deepEqual(reasons({ ...ONE_OFF, Renewal: renewal }), ['Renewal: only for a fixed period']);
    assert.deepEqual(reasons({ ...OPEN, Renewal: 'None', 'Notice period (days)': '30' }), ['End date: needed with Notice period (days)']);
  });

  test("a character that can't be saved needs fixing, in a contract and in an obligation", () => {
    const why = "holds a character that can't be saved. Type the text again";
    for (const bad of ['a\u0000b', 'a\uD800b', 'a\uDC00']) {
      for (const heading of ['Title', 'Counterparty', 'Reference', 'Document reference', 'Notes']) assert.deepEqual(reasons({ ...RUNNING, [heading]: bad }), [`${heading}: ${why}`]);
      assert.deepEqual(reasons(RUNNING, [{ Title: bad }]), [`Obligations row 14: Title: ${why}`]);
    }
    assert.deepEqual(reasons({ ...RUNNING, Notes: 'Signed \u{1F4DD}' }), []);
  });

  test('a word that is not one of the choices needs fixing', () => {
    assert.deepEqual(reasons({ ...RUNNING, Signed: 'Maybe', Term: 'constructor', Renewal: 'Sometimes', Conditional: 'x', Department: 'Nowhere' }), [
      'Signed: choose Yes or No',
      'Term: choose Fixed period, Open-ended or One-off',
      'Renewal: choose None, Renews automatically or By decision',
      'Conditional: choose Yes or No',
      'Department: choose one from the list',
    ]);
  });
});

describe('contract rows: contracts already renewed', () => {
  const FROM_2015: Cells = { ...RUNNING, 'Effective date': '2015-04-01', 'Signed date': '2015-03-12', Renewal: 'Renews automatically' };

  test('the 2015 example: the next renewal is as long as the current term', () => {
    const c = check({ ...FROM_2015, 'Current term started': '2026-04-01' });
    assert.equal(c.result, 'ready');
    assert.equal(c.currentTermStart, '2026-04-01');
    assert.ok(c.filled.includes('Next renewal runs to 31 March 2028'));
  });

  test('without the current term, the next renewal is as long as the whole time', () => {
    const c = check(FROM_2015);
    assert.equal(c.currentTermStart, null);
    assert.ok(c.filled.includes('Next renewal runs to 31 March 2039'));
  });

  test('an end date used for "no end" does not stop the check', () => {
    const c = check({ ...FROM_2015, 'End date': '9999-12-31' });
    assert.equal(c.result, 'ready');
    assert.ok(c.filled.includes('Next renewal runs past the year 9999'));
  });

  test('the current term must start after the effective date and by the end date', () => {
    for (const day of ['2015-03-31', '2015-04-01']) assert.deepEqual(reasons({ ...FROM_2015, 'Current term started': day }), ['Current term started: must be after the effective date']);
    assert.deepEqual(reasons({ ...FROM_2015, 'Current term started': '2027-04-01' }), ['Current term started: must be on or before the end date']);
    assert.deepEqual(reasons({ ...FROM_2015, 'Current term started': '2027-03-31' }), []);
  });

  test('the current term is only for a signed contract', () => {
    assert.deepEqual(reasons({ ...FROM_2015, 'Signed date': '', 'Current term started': '2026-04-01' }), ['Current term started: only for a signed contract']);
  });
});

describe('contract rows: a term too short to renew up to today', () => {
  const why = 'the term is too short to renew up to today. Check this date and the end date';
  const SHORT: Cells = { ...RUNNING, 'Effective date': '2015-01-01', 'Signed date': '2015-01-01', 'End date': '2022-12-31', 'Current term started': '2022-12-31', Renewal: 'Renews automatically' };

  test('it needs fixing at the date that makes it short', () => {
    assert.deepEqual(reasons(SHORT), [`Current term started: ${why}`]);
    assert.deepEqual(reasons({ ...SHORT, 'Effective date': '2022-12-31', 'Current term started': '' }), [`Effective date: ${why}`]);
    // Month by month since 1900: more than 1,000 terms as well.
    assert.deepEqual(reasons({ ...SHORT, 'Effective date': '1900-01-01', 'End date': '1900-01-31', 'Current term started': '' }), [`Effective date: ${why}`]);
  });

  test('a short term that reaches today within 1,000 renewals is ready', () => {
    // 1,000 days before today, then one day more.
    const c = check({ ...SHORT, 'End date': '2024-03-15', 'Current term started': '2024-03-15' });
    assert.deepEqual(c.reasons, []);
    assert.equal(c.endOn, '2026-12-10');
    assert.deepEqual(reasons({ ...SHORT, 'End date': '2024-03-14', 'Current term started': '2024-03-14' }), [`Current term started: ${why}`]);
  });

  test('500 such rows are refused without working through their terms', () => {
    const rows = Array.from({ length: 500 }, (_, i) => contractRow({ ...SHORT, Title: `T${i}` }, i + 2));
    const from = performance.now();
    const r = checkUpload(rows, [], context());
    assert.ok(performance.now() - from < 700);
    assert.ok(r.contracts.every((c) => c.reasons.length === 1));
  });
});

describe('contract rows: dates already past (design 6.4)', () => {
  const ENDED: Cells = { ...RUNNING, 'Effective date': '2025-12-01', 'Signed date': '2025-11-20', 'End date': '2026-11-30' };

  test('past its end date with Renewal None or By decision comes in as Expired', () => {
    for (const renewal of ['', 'None', 'By decision']) {
      const c = check({ ...ENDED, Renewal: renewal, Conditional: 'Yes', 'Notice period (days)': '30' }, [{ Type: 'Condition' }]);
      assert.equal(c.comesInAs, 'expired');
      assert.equal(c.endOn, '2026-11-30');
      assert.deepEqual(c.warnings, ['Past its end date: comes in as Expired.']);
    }
  });

  test('a contract that ends today is still running', () => {
    assert.equal(check({ ...ENDED, 'End date': '2026-12-10' }).comesInAs, 'active');
  });

  test('past its end date and renewing automatically is Active, renewed up to today', () => {
    const c = check({ ...ENDED, 'Effective date': '2023-12-01', 'End date': '2024-11-30', Renewal: 'Renews automatically' });
    assert.equal(c.comesInAs, 'active');
    assert.equal(c.endOn, '2027-11-30');
    assert.equal(c.fields?.endOn, '2024-11-30');
    assert.deepEqual(c.warnings, ['Past its end date: renewed automatically, and now ends on 30 November 2027.']);
    assert.ok(c.filled.includes('Next renewal runs to 30 November 2028'));
  });

  test('the notice deadline past and the contract still running: the Renewal decision is due today', () => {
    const c = check({ ...RUNNING, 'End date': '2026-12-31', 'Notice period (days)': '30' });
    assert.equal(c.comesInAs, 'active');
    assert.deepEqual(c.warnings, ['The notice deadline, 1 December 2026, has passed: the Renewal decision is due today.']);
    assert.deepEqual(check({ ...RUNNING, 'End date': '2026-12-31', Renewal: 'By decision' }).warnings, ['The contract ends on 31 December 2026: the Renewal decision is due today.']);
    assert.deepEqual(check({ ...RUNNING, 'End date': '2027-01-09', 'Notice period (days)': '30' }).warnings, []);
  });

  test('an obligation past its due date comes in overdue, also on an Expired contract', () => {
    const due = [{ 'Due date': '2026-12-09' }, { 'Due date': '2026-12-10' }];
    const c = check(RUNNING, due);
    assert.deepEqual(c.obligations.map((o) => [o.line, o.overdue]), [[14, true], [15, false]]);
    assert.equal(c.result, 'warning');
    assert.deepEqual(c.warnings, ['Obligations row 14: already overdue. Overdue reminders start with the next daily run.']);
    assert.deepEqual(check(ENDED, due).obligations.map((o) => o.overdue), [true, false]);
  });

  test('a Draft with past dates stays a Draft, and nothing on it is overdue', () => {
    const c = check({ ...ENDED, 'Signed date': '', Renewal: 'Renews automatically', 'Notice period (days)': '30' }, [{ 'Due date': '2026-12-01' }]);
    assert.equal(c.comesInAs, 'draft');
    assert.equal(c.endOn, '2026-11-30');
    assert.deepEqual(c.warnings, [DRAFT]);
    assert.equal(c.obligations[0].overdue, false);
  });

  test('a Review date already past: the Review is due today', () => {
    assert.deepEqual(check({ ...OPEN, 'Review date': '2026-12-09' }).warnings, ['The Review date, 9 December 2026, has passed: the Review is due today.']);
    assert.deepEqual(check({ ...OPEN, 'Review date': '2026-12-10' }).warnings, []);
  });
});

describe('contract rows: silent and conditional contracts', () => {
  test('a signed contract that would never remind anyone is warned about', () => {
    assert.deepEqual(check(OPEN).warnings, [SILENT]);
    assert.deepEqual(check(ONE_OFF).warnings, ['No reminders will be sent: this contract has no obligations.']);
  });

  test('no such warning with a Review date or an obligation', () => {
    assert.equal(check({ ...OPEN, 'Review date': '2027-06-01' }).result, 'ready');
    assert.equal(check(OPEN, [{}]).result, 'ready');
    assert.equal(check(ONE_OFF, [{}]).result, 'ready');
  });

  test('a signed conditional contract needs a Condition, and with one is Pending conditions', () => {
    assert.deepEqual(reasons({ ...RUNNING, Conditional: 'Yes' }, [{}]), ['Conditional: add its conditions on the Obligations sheet']);
    const c = check({ ...RUNNING, Conditional: 'Yes' }, [{ Type: 'Condition' }]);
    assert.equal(c.comesInAs, 'pending_conditions');
    assert.equal(c.result, 'ready');
  });

  test('a conditional Draft needs no Condition yet', () => {
    const c = check({ ...RUNNING, 'Signed date': '', Conditional: 'Yes' });
    assert.deepEqual(c.reasons, []);
    assert.equal(c.comesInAs, 'draft');
  });

  test('a Condition with another fault, or a Type that cannot be read, is not reported as no Condition', () => {
    assert.deepEqual(reasons({ ...RUNNING, Conditional: 'Yes' }, [{ Type: 'Condition', 'Due date': '' }]), ['Obligations row 14: Due date missing']);
    assert.deepEqual(reasons({ ...RUNNING, Conditional: 'Yes' }, [{ Type: '' }]), ['Obligations row 14: Type missing']);
  });

  test('a Condition on a contract that is not conditional needs fixing', () => {
    assert.deepEqual(reasons(RUNNING, [{ Type: 'Condition' }]), ['Obligations row 14: Type: only a conditional contract can have conditions']);
  });
});

describe('contract rows: names, people and money', () => {
  test('a category not handled, retired or unknown gets the same words; names match in any case', () => {
    assert.deepEqual(reasons({ ...RUNNING, Category: 'Corporate' }), ['Category: choose one you handle']);
    const c = check({ ...RUNNING, Category: ' SERVICES ', Department: 'finance' });
    assert.equal(c.category, 'Services');
    assert.equal(c.fields?.categoryId, SERVICES.id);
    assert.equal(c.fields?.departmentId, FINANCE.id);
  });

  test('an owner or PIC who is not an active user from the organisation needs fixing', () => {
    assert.deepEqual(reasons({ ...RUNNING, 'Owner email': 'partner@example.org' }), ['Owner email: not an active user from the organisation']);
    assert.deepEqual(reasons({ ...RUNNING, 'PIC email': 'partner@example.org' }), ['PIC email: not an active user from the organisation']);
  });

  test('emails match in any case, whatever the spaces around them', () => {
    const c = check({ ...RUNNING, 'Owner email': ' Ada@Example.org ', 'PIC email': 'DEE@example.org' });
    assert.equal(c.owner, 'Ada');
    assert.equal(c.fields?.ownerId, ADA.id);
    assert.equal(c.fields?.picId, DEE.id);
  });

  test('a value without a currency takes the only one enabled, and needs one when there are two', () => {
    const c = check({ ...RUNNING, Value: '12000' });
    assert.equal(c.fields?.valueAmount, '12000.00');
    assert.equal(c.fields?.valueCurrency, 'MYR');
    assert.ok(c.filled.includes('Currency: MYR'));
    assert.deepEqual(reasons({ ...RUNNING, Value: '12000' }, [], TWO_CURRENCIES), ['Currency: needed with a value']);
    assert.equal(check({ ...RUNNING, Value: '12000', Currency: 'sgd' }, [], TWO_CURRENCIES).fields?.valueCurrency, 'SGD');
  });

  test('a currency not enabled, or without a value, needs fixing', () => {
    assert.deepEqual(reasons({ ...RUNNING, Value: '12000', Currency: 'USD' }), ['Currency: choose one that is turned on for the organisation']);
    assert.deepEqual(reasons({ ...RUNNING, Currency: 'MYR' }), ['Value: give both the value and its currency, or neither']);
  });

  test("a value is rounded only to remove Excel's own noise, and may have thousands commas", () => {
    for (const [cell, stored] of [['1234.5600000000002', '1234.56'], ['0.30000000000000004', '0.30'], ['1234.9999999999998', '1235.00'], ['1,200.50', '1200.50'], ['1,200,300', '1200300.00'], ['1234.560000', '1234.56'], ['0', '0.00']]) {
      assert.equal(check({ ...RUNNING, Value: cell }).fields?.valueAmount, stored, cell);
    }
    for (const cell of ['1.200', '12.000', '10.005', '10.00000', '10.00001', '10.005000', '12,00.50', '1200,50', '-5', 'RM 500', '1e+21']) {
      assert.deepEqual(reasons({ ...RUNNING, Value: cell }), ['Value: enter an amount with at most 2 decimal places'], cell);
    }
  });
});

describe('contract rows: duplicates and labels', () => {
  const A: Cells = { ...RUNNING, Title: 'A' };
  const B: Cells = { ...RUNNING, Title: 'B' };
  const C: Cells = { ...RUNNING, Title: 'C' };

  test('a Reference twice in the file: both rows need fixing', () => {
    assert.deepEqual(several([{ ...A, Reference: 'LIC-1' }, B, { ...C, Reference: ' lic-1 ' }]), [['Reference: also used on row 4'], [], ['Reference: also used on row 2']]);
  });

  test('a Reference already taken needs fixing, in any case', () => {
    assert.deepEqual(reasons({ ...RUNNING, Reference: 'LIC-1' }, [], { takenReferences: new Set(['lic-1']) }), ['Reference: another contract already has this reference']);
  });

  test('the same contract twice in the file, whatever the capitals and spaces: both rows need fixing', () => {
    const again = { ...RUNNING, Title: ' accounting   SOFTWARE', Category: 'SOFTWARE', Counterparty: 'vendor  a' };
    assert.deepEqual(several([RUNNING, again]), [
      ['The same contract as on row 3: same category, title, counterparty and effective date'],
      ['The same contract as on row 2: same category, title, counterparty and effective date'],
    ]);
    assert.deepEqual(several([RUNNING, { ...again, 'Effective date': '2026-04-02' }, { ...again, Category: 'Services' }]), [[], [], []]);
  });

  test('a contract already in the register needs fixing, whatever the capitals and spaces', () => {
    const existing = new Map([[sameKey(SOFTWARE.id, 'ACCOUNTING  software ', 'Vendor   A', '2026-04-01'), 'C-0142']]);
    assert.deepEqual(reasons(RUNNING, [], { existing }), ['Already in the register as C-0142']);
    // The signed date stands in for the effective date here too.
    assert.deepEqual(reasons({ ...RUNNING, 'Effective date': '', 'Signed date': '2026-04-01' }, [], { existing }), ['Already in the register as C-0142']);
  });

  test('two contracts with one row label: both need fixing, and labels match in any case', () => {
    assert.deepEqual(several([{ ...A, 'Row label': 'Lease' }, { ...B, 'Row label': 'LEASE' }]), [['Row label: also used on row 3'], ['Row label: also used on row 2']]);
  });

  test("a row label that is another contract's Reference: both need fixing", () => {
    assert.deepEqual(several([{ ...A, 'Row label': 'X-1' }, { ...B, Reference: 'x-1' }]), [['Row label: row 3 has it as its Reference'], ['Reference: row 2 has it as its Row label']]);
  });

  test('an obligation finds its contract by label in any case, and by Reference', () => {
    const r = checkUpload(
      [contractRow({ ...A, 'Row label': 'Lease' }, 2), contractRow({ ...B, Reference: 'LIC-1' }, 3), contractRow({ ...C, 'Row label': 'L3', Reference: 'LIC-3' }, 4)],
      [obligationRow({ Contract: ' LEASE ' }, 2), obligationRow({ Contract: 'lic-1' }, 3), obligationRow({ Contract: 'LIC-3' }, 4), obligationRow({ Contract: 'l3' }, 5)],
      context(),
    );
    assert.deepEqual(r.contracts.map((c) => c.obligations.map((o) => o.line)), [[2], [3], [4, 5]]);
    assert.deepEqual(r.strays, []);
  });

  test('an obligation of a label used twice is kept once, and not judged by a contract that may not be its own', () => {
    const r = checkUpload(
      [contractRow({ ...A, 'Row label': 'X' }, 2), contractRow({ ...B, 'Row label': 'X', Conditional: 'Yes' }, 3)],
      [obligationRow({ Contract: 'X', Type: 'Condition' })],
      context(),
    );
    assert.deepEqual(r.contracts.map((c) => c.reasons), [['Row label: also used on row 3'], ['Row label: also used on row 2']]);
    assert.deepEqual(r.contracts.map((c) => c.obligations.length), [1, 0]);
    assert.deepEqual(r.strays, []);
  });
});

describe('obligation rows', () => {
  test('a Reference that needs fixing still finds its obligations', () => {
    const long = 'R'.repeat(101);
    assert.deepEqual(reasons({ ...RUNNING, 'Row label': '', Reference: long }, [{ Contract: long }]), ['Reference: the reference can be up to 100 characters']);
  });

  test('an obligation that names its contract clearly is checked against it, whatever else is wrong there', () => {
    const r = checkUpload(
      [contractRow({ ...RUNNING, Title: 'A', Reference: 'R', 'Row label': 'L1' }, 2), contractRow({ ...RUNNING, Title: 'B', Reference: 'R' }, 3)],
      [obligationRow({ Type: 'Condition' })],
      context(),
    );
    assert.deepEqual(r.contracts[0].reasons, ['Reference: also used on row 3', 'Obligations row 14: Type: only a conditional contract can have conditions']);
  });

  const repeat = (cells: Cells) => {
    const c = check(RUNNING, [cells]);
    assert.deepEqual(c.reasons, []);
    return c.obligations[0].fields?.repeat;
  };

  test("a blank Title is the type's name, and a blank PIC is the contract's", () => {
    const c = check({ ...RUNNING, 'PIC email': 'dee@example.org' }, [{ Type: 'stamp duty', Amount: '50' }]);
    assert.deepEqual(c.obligations, [
      { line: 14, fields: { type: 'stamp_duty', title: 'Stamp duty', dueOn: '2027-01-28', picId: DEE.id, amount: '50.00', currency: 'MYR', repeat: null }, overdue: false },
    ]);
    assert.ok(c.filled.includes("Obligations row 14: Title: Stamp duty, PIC: the contract's PIC, Currency: MYR"));
  });

  test('nothing is listed as filled in when nothing was', () => {
    assert.deepEqual(check({ ...RUNNING, 'PIC email': 'ada@example.org', Term: 'Fixed period', Renewal: 'None' }, [{ Title: 'Fee', 'PIC email': 'dee@example.org' }]).filled, []);
  });

  test('an amount on a Review needs fixing, with one reason', () => {
    for (const amount of ['50', '1,200.50']) {
      assert.deepEqual(reasons(RUNNING, [{ Type: 'Review', Amount: amount }], TWO_CURRENCIES), ['Obligations row 14: Amount: only a payment or stamp duty has an amount']);
    }
  });

  test('an amount needs a currency when two are enabled', () => {
    assert.deepEqual(reasons(RUNNING, [{ Amount: '50' }], TWO_CURRENCIES), ['Obligations row 14: Currency: needed with an amount']);
  });

  test('Every month repeats on the last day or on day 1 to 28; any other day needs fixing', () => {
    const monthly = (due: string) => repeat({ 'Due date': due, Repeats: 'Every month' });
    assert.deepEqual(monthly('2027-01-31'), { rule: { every: 'month', day: 'last' } });
    assert.deepEqual(monthly('2027-04-30'), { rule: { every: 'month', day: 'last' } });
    assert.deepEqual(monthly('2028-02-29'), { rule: { every: 'month', day: 'last' } });
    assert.deepEqual(monthly('2027-02-28'), { rule: { every: 'month', day: 28 } });
    assert.deepEqual(monthly('2027-01-05'), { rule: { every: 'month', day: 5 } });
    for (const due of ['2027-01-29', '2027-01-30']) {
      assert.deepEqual(reasons(RUNNING, [{ 'Due date': due, Repeats: 'Every month' }]), ['Obligations row 14: Repeats: the due date must be on day 1 to 28, or on the last day of its month']);
    }
  });

  test('Every week and Every year repeat, until a date when one is given', () => {
    assert.deepEqual(repeat({ Repeats: 'Every week' }), { rule: { every: 'week' } });
    assert.deepEqual(repeat({ Repeats: 'every year', 'Repeat until': '2030-01-28' }), { rule: { every: 'year' }, end: { until: '2030-01-28' } });
  });

  test('Repeat until without Repeats, or before the due date, needs fixing', () => {
    assert.deepEqual(reasons(RUNNING, [{ 'Repeat until': '2027-06-30' }]), ['Obligations row 14: Repeat until: only with Repeats']);
    assert.deepEqual(reasons(RUNNING, [{ Repeats: 'Every week', 'Repeat until': '2027-01-27' }]), ['Obligations row 14: Repeat until: choose an end date on or after the due date']);
  });

  test("a Condition can't repeat", () => {
    assert.deepEqual(reasons({ ...RUNNING, Conditional: 'Yes' }, [{ Type: 'Condition', Repeats: 'Every week' }]), ["Obligations row 14: Repeats: a condition can't repeat"]);
  });

  test('a Renewal decision is refused where Kainow makes one, and only there', () => {
    const decision = [{ Type: 'Renewal decision' }];
    const refusal = 'Obligations row 14: Kainow adds the Renewal decision itself. Remove this row.';
    assert.deepEqual(reasons({ ...RUNNING, Renewal: 'By decision' }, decision), [refusal]);
    assert.deepEqual(reasons({ ...RUNNING, 'Notice period (days)': '30' }, decision), [refusal]);
    assert.deepEqual(reasons({ ...RUNNING, Renewal: 'By decision', Title: '' }, decision), ['Title missing', refusal]);
    // Kainow makes none here: not needed, a Draft, and one that comes in as Expired.
    assert.deepEqual(reasons(RUNNING, decision), []);
    assert.deepEqual(reasons({ ...RUNNING, Renewal: 'By decision', 'Signed date': '' }, decision), []);
    assert.deepEqual(reasons({ ...RUNNING, Renewal: 'By decision', 'End date': '2026-12-01' }, decision), []);
  });

  test('a Review on the Review date is refused, also on a Draft; on another date it is fine', () => {
    const review = [{ Type: 'Review', 'Due date': '2027-06-01' }];
    const refusal = ['Obligations row 14: Kainow adds the Review itself. Remove this row.'];
    assert.deepEqual(reasons({ ...OPEN, 'Review date': '2027-06-01' }, review), refusal);
    assert.deepEqual(reasons({ ...OPEN, 'Signed date': '', 'Review date': '2027-06-01' }, review), refusal);
    assert.deepEqual(reasons({ ...OPEN, 'Review date': '2027-06-02' }, review), []);
  });
});

describe('nothing is dropped', () => {
  test('one faulty obligation makes its contract need fixing', () => {
    const c = check(RUNNING, [{ 'Due date': '' }, {}]);
    assert.equal(c.result, 'needs_fixing');
    assert.deepEqual(c.reasons, ['Obligations row 14: Due date missing']);
    assert.equal(c.fields, null);
    assert.equal(c.comesInAs, null);
    assert.deepEqual(c.obligations.map((o) => [o.line, o.fields === null]), [[14, true], [15, false]]);
  });

  test('an obligation naming no contract in the file is a stray, with all its reasons', () => {
    const r = checkUpload([contractRow(RUNNING)], [obligationRow({ Contract: 'Lease' }, 2), obligationRow({ Contract: '', 'Due date': '' }, 3), obligationRow({ Contract: '#N/A' }, 4)], context());
    assert.deepEqual(r.strays, [
      { line: 2, contract: 'Lease', reason: 'Contract: no contract in the file has this Row label or Reference' },
      { line: 3, contract: '', reason: 'Contract missing; Due date missing' },
      { line: 4, contract: '#N/A', reason: 'Contract: holds the Excel error #N/A' },
    ]);
    assert.deepEqual(r.contracts[0].obligations, []);
  });

  test('two problems in one row are both listed, in column order', () => {
    const cells = { ...RUNNING, Title: '', 'Owner email': 'nobody@example.org', Reference: 'LIC-1', Notes: 'x'.repeat(2001) };
    assert.deepEqual(reasons(cells, [{ Type: 'x', 'Due date': '' }], { takenReferences: new Set(['lic-1']) }), [
      'Title missing',
      'Owner email: not an active user from the organisation',
      'Reference: another contract already has this reference',
      'Notes: notes can be up to 2,000 characters',
      'Obligations row 14: Type: choose Payment, Stamp duty, Deliverable, Condition, Review, Renewal decision, Notice or Other',
      'Obligations row 14: Due date missing',
    ]);
  });

  test('each needed cell left blank gives one reason', () => {
    assert.deepEqual(reasons({ Notes: 'x' }), ['Title missing', 'Category missing', 'Counterparty missing', 'Owner email missing', 'Effective date or Signed date: give at least one']);
  });

  test('an Excel error needs fixing in every column, with one reason', () => {
    for (const heading of CONTRACT_HEADINGS) {
      const [c] = checkUpload([contractRow({ ...RUNNING, [heading]: '#REF!' })], [], context()).contracts;
      assert.deepEqual(c.reasons, [`${heading}: holds the Excel error #REF!`]);
    }
    for (const heading of OBLIGATION_HEADINGS.filter((h) => h !== 'Contract')) {
      assert.deepEqual(reasons(RUNNING, [{ Repeats: 'Every week', [heading]: '#N/A' }]), [`Obligations row 14: ${heading}: holds the Excel error #N/A`]);
    }
  });

  test('the largest file, with everything on one label, is checked quickly and the same way each time', () => {
    const cells = { ...RUNNING, 'Row label': 'X', Reference: 'R', Renewal: 'Renews automatically', 'Effective date': '2023-01-01', 'End date': '2023-01-31' };
    const contracts = Array.from({ length: 500 }, (_, i) => contractRow(cells, i + 2));
    const obligations = Array.from({ length: 2000 }, (_, i) => obligationRow({ Contract: 'x', Repeats: 'Every month' }, i + 2));
    const from = performance.now();
    const first = checkUpload(contracts, obligations, context());
    assert.ok(performance.now() - from < 5000);
    assert.deepEqual(checkUpload(contracts, obligations, context()), first);
    assert.equal(first.contracts[0].obligations.length, 2000);
    assert.equal(first.contracts[499].reasons.length, 3);
  });
});
