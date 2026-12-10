import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DAYS_MESSAGE, contractNo, daysText, historyLine, levelLabel, offWarning, parseDaysList, reasonProblem, scopeLabel } from './contracts.ts';

test('contract numbers are padded to four digits', () => {
  assert.equal(contractNo(1), 'C-0001');
  assert.equal(contractNo(142), 'C-0142');
  assert.equal(contractNo(12345), 'C-12345');
});

test('reminder days: 1 to 3 different whole numbers from 1 to 365', () => {
  assert.deepEqual(parseDaysList('90, 30, 7'), [90, 30, 7]);
  assert.deepEqual(parseDaysList('30 7'), [30, 7]);
  assert.deepEqual(parseDaysList('365'), [365]);
  for (const bad of ['', ' ', '0', '366', '1,2,3,4', '5,5', '1.5', 'a', '-3', '7;30']) assert.equal(parseDaysList(bad), DAYS_MESSAGE, bad);
  assert.equal(daysText([90, 30, 7]), '90, 30, 7');
});

test('scope and level labels', () => {
  assert.equal(scopeLabel('all', null), 'All categories');
  assert.equal(scopeLabel('financial', null), 'All Financial categories');
  assert.equal(scopeLabel('category', 'Purchasing'), 'Purchasing');
  assert.equal(levelLabel('handle'), 'Handle');
  assert.equal(levelLabel('read'), 'Read');
});

test('the Off warning counts open contracts and obligations', () => {
  assert.equal(offWarning({ contracts: 12, obligations: 40 }), 'Turning the register Off stops reminders for 12 open contracts and 40 open obligations. Nothing is deleted.');
  assert.equal(offWarning({ contracts: 1, obligations: 1 }), 'Turning the register Off stops reminders for 1 open contract and 1 open obligation. Nothing is deleted.');
});

test('a reason is needed and capped', () => {
  assert.equal(reasonProblem('  '), 'Give a reason (up to 1,000 characters).');
  assert.equal(reasonProblem('Needed'), null);
  assert.notEqual(reasonProblem('x'.repeat(1001)), null);
});

test('history lines say what changed', () => {
  assert.equal(historyLine({ kind: 'category_created', previous: null, next: { name: 'Purchasing' } }), 'Category added: Purchasing');
  assert.equal(historyLine({ kind: 'category_changed', previous: { status: 'active' }, next: { name: 'Legal', status: 'retired' } }), 'Category retired: Legal');
  assert.equal(historyLine({ kind: 'group_changed', previous: { name: 'A' }, next: { name: 'B' } }), 'Group renamed: A to B');
  assert.equal(
    historyLine({ kind: 'right_added', previous: null, next: { groupId: 'g', scope: 'financial', categoryId: null, level: 'read' } }, { group: () => 'Finance' }),
    'Right added for Finance: Read on All Financial categories',
  );
  assert.equal(
    historyLine({ kind: 'settings_changed', previous: { enabled: false, expiringDays: 90 }, next: { enabled: true, expiringDays: 90 } }),
    'Settings changed: Register',
  );
});

import {
  OBLIGATION_TYPES, VIEW_BUTTONS, contractBody, endsText, filtersFromHash, hashFromFilters, hasValueColumn, nextActionText, queryFromFilters,
  amountText, reasonNeeded, startsText, statusText, termText, valueText,
} from './contracts.ts';

test('filters live in the address and come back from it', () => {
  assert.deepEqual(filtersFromHash('#/contracts'), { view: 'all', status: 'open', category: '', owner: '', pic: '', department: '', upload: '', q: '' });
  const f = filtersFromHash('#/contracts?view=expiring&category=0190aaaa-0000-7000-8000-000000000001&q=cloud%20erp&status=all&bogus=1');
  assert.deepEqual(f, { view: 'expiring', status: 'all', category: '0190aaaa-0000-7000-8000-000000000001', owner: '', pic: '', department: '', upload: '', q: 'cloud erp' });
  assert.equal(hashFromFilters(f), '#/contracts?view=expiring&status=all&category=0190aaaa-0000-7000-8000-000000000001&q=cloud+erp');
  assert.equal(hashFromFilters(filtersFromHash('#/contracts')), '#/contracts');
  assert.equal(filtersFromHash('#/contracts?view=nonsense&status=nonsense').view, 'all');
  assert.equal(filtersFromHash('#/contracts?view=nonsense&status=nonsense').status, 'open');
  assert.equal(queryFromFilters(f), 'view=expiring&status=all&category=0190aaaa-0000-7000-8000-000000000001&q=cloud+erp');
});

test('the next action says when it is overdue', () => {
  assert.equal(nextActionText({ nextAction: { title: 'Stamp duty', dueOn: '2026-12-02', overdueDays: 3 } }), 'Stamp duty (overdue 3 d)');
  assert.equal(nextActionText({ nextAction: { title: 'Annual review', dueOn: '2027-01-15', overdueDays: 0 } }), 'Annual review');
  assert.equal(nextActionText({ nextAction: null }), 'None');
});

test('ends and notice, start and status read as words', () => {
  assert.equal(endsText({ endOn: '2027-03-31', noticeDeadline: '2027-02-02' }), '31 Mar 27 / 02 Feb 27');
  assert.equal(endsText({ endOn: '2027-03-31', noticeDeadline: null }), '31 Mar 27');
  assert.equal(endsText({ endOn: null, noticeDeadline: null }), 'None');
  assert.equal(startsText('2027-03-01'), 'Starts 1 Mar 2027');
  assert.equal(statusText({ status: 'active', expiring: true, startsLater: false }), 'Expiring');
  assert.equal(statusText({ status: 'active', expiring: false, startsLater: true }, '2027-03-01'), 'Active, starts 1 Mar 2027');
  assert.equal(statusText({ status: 'active', expiring: false, startsLater: true }), 'Active, not started yet');
  assert.equal(statusText({ status: 'pending_conditions', expiring: false, startsLater: false }), 'Pending conditions');
});

test('the view buttons use the expiring setting', () => {
  assert.deepEqual(VIEW_BUTTONS(90).map((b) => b.text), ['All', 'Expiring in 90 days', 'Obligations overdue', 'Pending conditions', 'Closed']);
  assert.equal(VIEW_BUTTONS(30)[1].text, 'Expiring in 30 days');
});

test('the Value column shows only when a row carries a value key', () => {
  assert.equal(hasValueColumn([{}, {}]), false);
  assert.equal(hasValueColumn([{}, { value: null }]), true);
  assert.equal(valueText({ amount: '1200.00', currency: 'MYR' }), 'MYR 1,200.00');
  assert.equal(valueText({ amount: '48000', currency: 'SGD' }), 'SGD 48,000.00');
  assert.equal(amountText('12000.00', 'MYR'), 'MYR 12,000.00');
  assert.equal(amountText(null, 'MYR'), 'None');
  assert.equal(amountText('5.00', null), 'None');
  assert.equal(valueText(null), 'Not provided');
});

test('the term in words', () => {
  assert.equal(termText({ termKind: 'fixed', startOn: '2026-04-01', endOn: '2027-03-31', reviewOn: null }), 'Fixed period, 1 Apr 2026 to 31 Mar 2027');
  assert.equal(termText({ termKind: 'open', startOn: '2026-04-01', endOn: null, reviewOn: '2027-04-01' }), 'Open-ended from 1 Apr 2026, review on 1 Apr 2027');
  assert.equal(termText({ termKind: 'open', startOn: '2026-04-01', endOn: null, reviewOn: null }), 'Open-ended from 1 Apr 2026');
  assert.equal(termText({ termKind: 'one_off', startOn: '2026-04-01', endOn: null, reviewOn: null }), 'One-off on 1 Apr 2026');
});

const form = {
  reference: ' R-1 ', title: ' Cloud ERP ', categoryId: 'cat', counterparty: 'Vendor A', departmentId: '', ownerId: 'o', picId: 'p', termKind: 'fixed' as const,
  startOn: '2026-04-01', endOn: '2027-03-31', reviewOn: '', renewal: 'decision', noticeDays: '56', conditional: false, valueAmount: '1,200.50', valueCurrency: 'MYR',
  documentRef: '', notes: '',
};

test('the contract form becomes the request body, never carrying signedOn', () => {
  const b = contractBody(form);
  assert.equal('signedOn' in b, false);
  assert.deepEqual(b, {
    reference: 'R-1', title: 'Cloud ERP', categoryId: 'cat', counterparty: 'Vendor A', departmentId: null, ownerId: 'o', picId: 'p', termKind: 'fixed',
    startOn: '2026-04-01', endOn: '2027-03-31', reviewOn: null, renewal: 'decision', noticeDays: 56, conditional: false, valueAmount: '1200.50',
    valueCurrency: 'MYR', documentRef: null, notes: null,
  });
  const open = contractBody({ ...form, termKind: 'open', endOn: '2030-01-01', renewal: 'auto', noticeDays: '9', reviewOn: '2027-04-01' });
  assert.equal(open.endOn, null);
  assert.equal(open.renewal, null);
  assert.equal(open.noticeDays, null);
  assert.equal(open.reviewOn, '2027-04-01');
  const half = contractBody({ ...form, valueAmount: ' ', valueCurrency: 'MYR' });
  assert.equal(half.valueAmount, null);
  assert.equal(half.valueCurrency, 'MYR'); // not dropped: the form refuses it first
  const neither = contractBody({ ...form, valueAmount: '', valueCurrency: '' });
  assert.equal(neither.valueAmount, null);
  assert.equal(neither.valueCurrency, null);
});

test('only the changed fields need a reason, and only after the draft', () => {
  assert.deepEqual(reasonNeeded(['title', 'notes'], 'active'), false);
  assert.equal(reasonNeeded(['title', 'ownerId'], 'active'), true);
  assert.equal(reasonNeeded(['endOn'], 'pending_conditions'), true);
  assert.equal(reasonNeeded(['ownerId', 'valueAmount'], 'draft'), false);
});

test('obligation types are the design list', () => {
  assert.deepEqual(OBLIGATION_TYPES.map((t) => t.text), ['Payment', 'Stamp duty', 'Deliverable', 'Condition', 'Review', 'Renewal decision', 'Notice', 'Other']);
});

import { NO_REPEAT, repeatBody, repeatForm, repeatText } from './contracts.ts';

test('a repeat goes to the server in its shape and comes back into the boxes', () => {
  assert.equal(repeatBody(NO_REPEAT), null);
  assert.deepEqual(repeatBody({ every: 'week', day: '1', end: 'never', until: '', count: '' }), { rule: { every: 'week' } });
  assert.deepEqual(repeatBody({ every: 'month', day: '15', end: 'count', until: '', count: '12' }), { rule: { every: 'month', day: 15 }, end: { count: 12 } });
  assert.deepEqual(repeatBody({ every: 'month', day: 'last', end: 'until', until: '2027-12-31', count: '' }), { rule: { every: 'month', day: 'last' }, end: { until: '2027-12-31' } });
  const stored = { rule: { every: 'month', day: 15 }, end: { until: '2027-12-31' } };
  assert.deepEqual(repeatBody(repeatForm(stored)), stored);
  assert.deepEqual(repeatForm(null), NO_REPEAT);
});

test('a repeat in words', () => {
  assert.equal(repeatText(null), 'Does not repeat');
  assert.equal(repeatText({ rule: { every: 'month', day: 22 }, end: { until: '2027-12-31' } }), 'Every month on the 22nd, until 31 Dec 2027');
  assert.equal(repeatText({ rule: { every: 'month', day: 'last' } }), 'Every month on the last day');
  assert.equal(repeatText({ rule: { every: 'year' }, end: { count: 3 } }), 'Every year, 3 times');
  assert.equal(repeatText({ rule: { every: 'week' } }), 'Every week');
});

import { AMOUNT_BOTH, NOTICE_PROBLEM, VALUE_BOTH, isSigned, mergeNamed, noticeProblem, pairProblem, signedText, startLabel, termNoText, todayText } from './contracts.ts';

test('a half-filled value is refused in words', () => {
  assert.equal(pairProblem('100', ''), VALUE_BOTH);
  assert.equal(pairProblem('', 'MYR'), VALUE_BOTH);
  assert.equal(pairProblem(' ', 'MYR'), VALUE_BOTH);
  assert.equal(pairProblem('1,200', 'MYR'), null);
  assert.equal(pairProblem('', ''), null);
  assert.equal(pairProblem('5', '', AMOUNT_BOTH), AMOUNT_BOTH);
});

test('the notice period must be a whole number from 1 to 3,650', () => {
  for (const ok of ['', ' ', '1', '3650', '56']) assert.equal(noticeProblem(ok), null, ok);
  for (const bad of ['0', '3651', 'abc', '1.5', '-2', '5 days']) assert.equal(noticeProblem(bad), NOTICE_PROBLEM, bad);
});

test('the signed-in person stays in the people list under their real name', () => {
  const merged = mergeNamed([{ id: 'a', name: 'Ada' }], [{ id: 'me', name: '' }], [{ id: 'me', name: 'Cy' }]);
  assert.deepEqual(merged.map((p) => p.name), ['Ada', 'Cy']);
  assert.deepEqual(mergeNamed([{ id: 'me', name: 'Cy' }], [{ id: 'me', name: 'Other' }]), [{ id: 'me', name: 'Cy' }]);
});

test('the status says the start date once, from the row when it has one', () => {
  assert.equal(statusText({ status: 'active', expiring: false, startsLater: true, startOn: '2027-03-01' }), 'Active, starts 1 Mar 2027');
  assert.equal(statusText({ status: 'active', expiring: false, startsLater: false, startOn: '2027-03-01' }), 'Active');
});

test('signed in words: the date, signed without one, or not signed', () => {
  assert.equal(signedText({ signedOn: '2026-03-20', signed: true }), '20 Mar 2026');
  assert.equal(signedText({ signedOn: null, signed: true }), 'Signed, date not recorded');
  assert.equal(signedText({ signedOn: null, signed: false }), 'Not signed yet'); // a draft, also once withdrawn: it has no term
});

test('the start is the effective date, or just the date of a one-off', () => {
  assert.equal(startLabel(false), 'Effective date');
  assert.equal(startLabel(true), 'Date');
});

test('a contract is signed when it has at least one term', () => {
  assert.equal(isSigned({ terms: [] }), false);
  assert.equal(isSigned({ terms: [{}] }), true);
});

test('a term from before the register says so', () => {
  assert.equal(termNoText({ termNo: 1, kind: 'before' }), '1 (Before Kainow)');
  for (const kind of ['initial', 'renewal', 'automatic']) assert.equal(termNoText({ termNo: 2, kind }), '2', kind);
});

test('today is the UTC+8 day', () => {
  assert.equal(todayText(Date.parse('2026-12-06T17:00:00Z')), '2026-12-07');
  assert.equal(todayText(Date.parse('2026-12-06T15:59:00Z')), '2026-12-06');
});

import { cancelHint, hasContractDate, nextReviewBody, nextReviewHint } from './contracts.ts';

test("the contract's review offers the next review date, and says what leaving it empty means", () => {
  const review = { contractReview: true, repeat: null };
  assert.equal(nextReviewHint(review), 'Leave empty if no further review is needed. No further review will be reminded.');
  assert.equal(nextReviewHint({ contractReview: true, repeat: { rule: { every: 'year' } } }), 'Leave empty to use the next repeat, if there is one.');
  assert.deepEqual(nextReviewBody(review, '2028-04-01'), { nextReviewOn: '2028-04-01' });
  assert.deepEqual(nextReviewBody(review, ''), {});
  assert.deepEqual(nextReviewBody({ contractReview: false }, '2028-04-01'), {}, 'never sent for another obligation');
});

test('cancelling says it clears the Review date, only for the review made by Kainow', () => {
  assert.equal(cancelHint({ type: 'review', auto: true }), "This also clears the contract's Review date. No further review will be reminded.");
  assert.equal(cancelHint({ type: 'review', auto: false }), null);
  assert.equal(cancelHint({ type: 'renewal_decision', auto: true }), null);
  assert.equal(cancelHint({ type: 'payment', auto: false }), null);
});

test("only a review made by Kainow takes its due date from the contract", () => {
  assert.equal(hasContractDate({ type: 'review', auto: true }), true);
  assert.equal(hasContractDate({ type: 'review', auto: false }), false);
  assert.equal(hasContractDate({ type: 'renewal_decision', auto: true }), false);
  assert.equal(hasContractDate(undefined), false);
});

import { newLinkFor, newProjectContractBody, proposalPrefill, readSectionOpen, referenceProblem, relationLabel, requestText, sectionKey, sectionOpen, subProjectDefault, writeSectionOpen } from './contracts.ts';

test('the Contract section is open unless it was left closed', () => {
  assert.equal(sectionOpen(null), true);
  assert.equal(sectionOpen(undefined), true);
  assert.equal(sectionOpen('open'), true);
  assert.equal(sectionOpen('rubbish'), true);
  assert.equal(sectionOpen('closed'), false);
  assert.equal(sectionKey('p1'), 'kainow.contractSection.p1');
});

test('the remembered state is kept per project and survives unreadable storage', () => {
  const data = new Map<string, string>();
  const store = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
  assert.equal(readSectionOpen('a', store), true);
  writeSectionOpen('a', false, store);
  assert.equal(readSectionOpen('a', store), false);
  assert.equal(readSectionOpen('b', store), true);
  writeSectionOpen('a', true, store);
  assert.equal(readSectionOpen('a', store), true);
  const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
  assert.equal(readSectionOpen('a', broken), true);
  assert.doesNotThrow(() => writeSectionOpen('a', false, broken));
  assert.equal(readSectionOpen('a', null), true);
});

test('link request words and relationship labels', () => {
  assert.equal(requestText({ notFoundYet: false }), 'Link requested');
  assert.equal(requestText({ notFoundYet: true }), 'Not found yet: check the reference with your contract team');
  assert.equal(relationLabel('delivers'), 'Delivers this contract');
  assert.equal(relationLabel('prerequisite'), 'Prerequisite for this contract');
  assert.equal(referenceProblem('  '), 'Enter the contract number or reference (up to 100 characters).');
  assert.equal(referenceProblem('x'.repeat(101)) !== null, true);
  assert.equal(referenceProblem('C-0142'), null);
});

test('Propose as task is filled from the next obligation', () => {
  assert.deepEqual(proposalPrefill({ title: 'Give notice', dueOn: '2027-02-02' }), { text: 'Give notice', due: '2027-02-02' });
  assert.equal(proposalPrefill(null), null);
});

test('the New project step', () => {
  assert.deepEqual(newProjectContractBody(true, true), { contract: { required: true } });
  assert.deepEqual(newProjectContractBody(true, false), { contract: { required: false } });
  assert.deepEqual(newProjectContractBody(false, true), {});
  assert.equal(subProjectDefault({ required: true }), true);
  assert.equal(subProjectDefault(null), false);
  assert.deepEqual(newLinkFor(false, true, 'k', '', 'delivers'), { kind: 'none' });
  assert.deepEqual(newLinkFor(true, true, 'k', 'ignored', 'delivers'), { kind: 'link', contractId: 'k', relation: 'delivers' });
  assert.deepEqual(newLinkFor(true, true, '', '', 'delivers'), { kind: 'none' });
  assert.deepEqual(newLinkFor(true, false, '', ' C-0142 ', 'prerequisite'), { kind: 'request', reference: 'C-0142', relation: 'prerequisite' });
  assert.deepEqual(newLinkFor(true, false, '', ' ', 'prerequisite'), { kind: 'none' });
});

import { sectionControls } from './contracts.ts';

test('the section offers Unlink and Link contract only as the server allows', () => {
  const own = { inherited: false } as never;
  const inherited = { inherited: true } as never;
  const base = { mayEdit: true, mayUnlink: false, mayLink: false, section: null, request: null };
  assert.deepEqual(sectionControls({ ...base, section: own }), { unlink: false, link: false, requestLink: false, withdraw: false });
  assert.equal(sectionControls({ ...base, mayUnlink: true, section: own }).unlink, true);
  assert.equal(sectionControls({ ...base, mayUnlink: true, section: inherited }).unlink, false);
  assert.equal(sectionControls({ ...base, mayLink: true }).link, true);
  assert.equal(sectionControls({ ...base, mayLink: false }).link, false);
  assert.equal(sectionControls({ ...base, mayLink: true, section: own }).link, false);
  // A sub-project showing its parent's contract may still link or request its own.
  assert.equal(sectionControls({ ...base, mayLink: true, section: inherited }).link, true);
  assert.equal(sectionControls({ ...base, section: inherited }).requestLink, true);
  assert.equal(sectionControls({ ...base, request: { id: 'r' } as never }).requestLink, false);
  assert.equal(sectionControls({ ...base, request: { id: 'r' } as never }).withdraw, true);
  assert.equal(sectionControls({ ...base, mayEdit: false }).requestLink, false);
});
