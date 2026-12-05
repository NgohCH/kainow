import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { type CategoryRow, type ContractPeople, type RightRow, type Viewer, effectiveLevels, handles, visibilityFor, visibilityOf } from './access';
import { CONTRACT_DEFAULTS, validateContractSettings } from './settings';

// Visibility matrix (contract register design §7, §17, §22.1). Three categories: moa (not Financial), soft (Financial), corp.
const MOA = 'cat-moa';
const SOFT = 'cat-soft';
const CORP = 'cat-corp';
const CATEGORIES: CategoryRow[] = [
  { id: MOA, financial: false },
  { id: SOFT, financial: true },
  { id: CORP, financial: false },
];

const OWNER = 'u-owner';
const PIC = 'u-pic';
const OBLIGATION_PIC = 'u-obl';

const contract = (categoryId: string): ContractPeople => ({ categoryId, ownerId: OWNER, picId: PIC, obligationPicIds: [OBLIGATION_PIC] });

const see = (userId: string, rights: RightRow[], categoryId: string, categories = CATEGORIES) =>
  visibilityOf(userId, effectiveLevels(rights, categories), contract(categoryId));

describe('contract visibility matrix', () => {
  test('a Handle holder on moa sees a moa contract in full with handle, and nothing of a soft contract', () => {
    const rights: RightRow[] = [{ scope: 'category', categoryId: MOA, level: 'handle' }];
    assert.deepEqual(see('u-h', rights, MOA), { kind: 'full', level: 'handle' });
    assert.equal(see('u-h', rights, SOFT), null);
  });

  test('a Read holder on moa sees a moa contract in full with read', () => {
    const rights: RightRow[] = [{ scope: 'category', categoryId: MOA, level: 'read' }];
    assert.deepEqual(see('u-r', rights, MOA), { kind: 'full', level: 'read' });
    assert.equal(see('u-r', rights, CORP), null);
  });

  test('an all-category Read holder sees every category in full', () => {
    const rights: RightRow[] = [{ scope: 'all', categoryId: null, level: 'read' }];
    for (const c of [MOA, SOFT, CORP]) assert.deepEqual(see('u-a', rights, c), { kind: 'full', level: 'read' });
  });

  test('a Financial-scope Read holder sees soft while it is marked Financial, and loses it when unmarked', () => {
    const rights: RightRow[] = [{ scope: 'financial', categoryId: null, level: 'read' }];
    assert.deepEqual(see('u-f', rights, SOFT), { kind: 'full', level: 'read' });
    assert.equal(see('u-f', rights, MOA), null);
    const unmarked = CATEGORIES.map((c) => (c.id === SOFT ? { ...c, financial: false } : c));
    assert.equal(see('u-f', rights, SOFT, unmarked), null);
  });

  test('the strongest right wins: Read on all plus Handle on moa', () => {
    const rights: RightRow[] = [
      { scope: 'all', categoryId: null, level: 'read' },
      { scope: 'category', categoryId: MOA, level: 'handle' },
    ];
    const levels = effectiveLevels(rights, CATEGORIES);
    assert.equal(levels.get(MOA), 'handle');
    assert.equal(levels.get(CORP), 'read');
    assert.equal(levels.get(SOFT), 'read');
    // Order does not matter.
    assert.equal(effectiveLevels([...rights].reverse(), CATEGORIES).get(MOA), 'handle');
  });

  test('the owner and the PIC with no rights see the contract in full with no level', () => {
    assert.deepEqual(see(OWNER, [], CORP), { kind: 'full', level: null });
    assert.deepEqual(see(PIC, [], CORP), { kind: 'full', level: null });
  });

  test('an owner who also holds Read on the category keeps that level', () => {
    assert.deepEqual(see(OWNER, [{ scope: 'category', categoryId: CORP, level: 'read' }], CORP), { kind: 'full', level: 'read' });
  });

  test('an obligation PIC sees the summary only', () => {
    assert.deepEqual(see(OBLIGATION_PIC, [], CORP), { kind: 'summary' });
  });

  test('an unrelated user and an Administrator with no group see nothing', () => {
    assert.equal(see('u-unrelated', [], MOA), null);
    assert.equal(see('u-admin', [], SOFT), null);
  });

  test('a right on a category not in the list gives nothing else', () => {
    const levels = effectiveLevels([{ scope: 'category', categoryId: 'cat-gone', level: 'handle' }], CATEGORIES);
    assert.equal(visibilityOf('u-x', levels, contract(MOA)), null);
  });

  test('handles is true only for a Handle level on that category', () => {
    const viewer = (levels: Map<string, 'read' | 'handle'>): Viewer => ({ userId: 'u', active: true, outside: false, levels, anyRight: levels.size > 0 });
    const v = viewer(effectiveLevels([{ scope: 'category', categoryId: MOA, level: 'handle' }, { scope: 'all', categoryId: null, level: 'read' }], CATEGORIES));
    assert.equal(handles(v, MOA), true);
    assert.equal(handles(v, CORP), false);
    assert.equal(handles(viewer(new Map()), MOA), false);
  });
});

describe('visibilityFor', () => {
  const viewer = (userId: string, active: boolean, outside: boolean, levels = new Map<string, 'read' | 'handle'>()): Viewer =>
    ({ userId, active, outside, levels, anyRight: levels.size > 0 });

  test('an outside owner sees nothing', () => {
    assert.equal(visibilityFor(viewer(OWNER, true, true), contract(CORP)), null);
  });

  test('a disabled PIC sees nothing', () => {
    assert.equal(visibilityFor(viewer(PIC, false, false), contract(CORP)), null);
  });

  test('an active owner, an active holder and an active obligation PIC see as visibilityOf says', () => {
    assert.deepEqual(visibilityFor(viewer(OWNER, true, false), contract(CORP)), { kind: 'full', level: null });
    assert.deepEqual(visibilityFor(viewer('u-r', true, false, new Map([[MOA, 'read']])), contract(MOA)), { kind: 'full', level: 'read' });
    assert.deepEqual(visibilityFor(viewer(OBLIGATION_PIC, true, false), contract(CORP)), { kind: 'summary' });
  });
});

describe('contract settings validation', () => {
  test('defaults are Off, 30/7/1, 90/30/7, 90 and 7', () => {
    assert.deepEqual(CONTRACT_DEFAULTS, { enabled: false, obligationDays: [30, 7, 1], noticeDays: [90, 30, 7], expiringDays: 90, overdueHandlerDays: 7 });
  });

  test('accepts the defaults and edge values', () => {
    assert.deepEqual(validateContractSettings(CONTRACT_DEFAULTS), { ok: true, value: CONTRACT_DEFAULTS });
    const edge = { enabled: true, obligationDays: [365], noticeDays: [1, 365], expiringDays: 7, overdueHandlerDays: 60 };
    assert.deepEqual(validateContractSettings(edge), { ok: true, value: edge });
  });

  const DAYS = 'Reminder days must be 1 to 3 different whole numbers from 1 to 365.';
  test('refuses bad reminder days', () => {
    for (const bad of [[], [1, 2, 3, 4], [0], [366], [7, 7], [1.5], ['7'], undefined, 'x']) {
      for (const key of ['obligationDays', 'noticeDays']) {
        const r = validateContractSettings({ ...CONTRACT_DEFAULTS, [key]: bad });
        assert.deepEqual(r, { ok: false, message: DAYS }, `${key} ${JSON.stringify(bad)}`);
      }
    }
  });

  test('refuses a bad expiring window', () => {
    for (const bad of [6, 366, 30.5, '90', undefined]) {
      assert.deepEqual(validateContractSettings({ ...CONTRACT_DEFAULTS, expiringDays: bad }), { ok: false, message: 'The expiring window must be 7 to 365 days.' });
    }
  });

  test('refuses bad overdue days', () => {
    for (const bad of [0, 61, 2.5, null]) {
      assert.deepEqual(validateContractSettings({ ...CONTRACT_DEFAULTS, overdueHandlerDays: bad }), { ok: false, message: 'Overdue days before handlers are told must be 1 to 60.' });
    }
  });

  test('refuses a non-boolean On/Off and a non-object', () => {
    assert.deepEqual(validateContractSettings({ ...CONTRACT_DEFAULTS, enabled: 'yes' }), { ok: false, message: 'The contract register must be On or Off.' });
    assert.equal(validateContractSettings(null).ok, false);
  });
});
