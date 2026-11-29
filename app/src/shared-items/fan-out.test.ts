import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { type CommonPart, type CopyState, changedByParent, planCopy, refusalOf, sharedChangedDetail } from './fan-out';

const MARKER = '[credential removed]';
const item: CommonPart = { title: 'Submit the report', description: 'Use the template.', plannedStart: null, dueOn: '2026-12-01', removed: false, textHeld: false };
const copy = (over: Partial<CopyState> = {}): CopyState => ({
  status: 'not_started', title: 'Submit the report', description: 'Use the template.', plannedStart: null, dueOn: '2026-12-01', ownDates: false, unavailable: null,
  sent: { title: true, description: true }, ...over,
});

describe('the plan of changes for one copy (D144, spec §6)', () => {
  test('a live item with no copy is created; a removed one is not', () => {
    assert.deepEqual(planCopy(item, null), { action: 'create' });
    assert.deepEqual(planCopy({ ...item, removed: true }, null), { action: 'none' });
  });

  test('a copy that already matches needs nothing (a repeated or late run changes nothing)', () => {
    for (const status of ['not_started', 'in_progress', 'blocked'] as const) assert.deepEqual(planCopy(item, copy({ status })), { action: 'none' });
  });

  test('an open copy takes the new wording, description and due date, each from and to', () => {
    assert.deepEqual(planCopy({ ...item, title: 'Submit the final report', description: null, dueOn: '2026-12-08' }, copy({ status: 'in_progress' })), {
      action: 'update',
      fields: {
        title: { from: 'Submit the report', to: 'Submit the final report' },
        description: { from: 'Use the template.', to: null },
        dueOn: { from: '2026-12-01', to: '2026-12-08' },
      },
    });
  });

  test('a copy with own dates keeps its due date and still takes the wording', () => {
    assert.deepEqual(planCopy({ ...item, dueOn: '2026-12-08' }, copy({ ownDates: true, dueOn: '2026-12-20' })), { action: 'none' });
    assert.deepEqual(planCopy({ ...item, title: 'New', dueOn: '2026-12-08' }, copy({ ownDates: true, dueOn: '2026-12-20' })), {
      action: 'update',
      fields: { title: { from: 'Submit the report', to: 'New' } },
    });
  });

  test('planCopy copies plannedStart with dueOn', () => {
    // The planned start is part of the common part (11a.4): it goes out with the due date, each from and to.
    assert.deepEqual(planCopy({ ...item, plannedStart: '2026-11-25', dueOn: '2026-12-08' }, copy()), {
      action: 'update',
      fields: { plannedStart: { from: null, to: '2026-11-25' }, dueOn: { from: '2026-12-01', to: '2026-12-08' } },
    });
    // A start alone, and a start removed.
    assert.deepEqual(planCopy({ ...item, plannedStart: '2026-11-25' }, copy()), { action: 'update', fields: { plannedStart: { from: null, to: '2026-11-25' } } });
    assert.deepEqual(planCopy(item, copy({ plannedStart: '2026-11-25' })), { action: 'update', fields: { plannedStart: { from: '2026-11-25', to: null } } });
    // A finished copy keeps its dates.
    assert.deepEqual(planCopy({ ...item, plannedStart: '2026-11-25' }, copy({ status: 'completed' })), { action: 'none' });
    // The copy's history names it, with its from and to, as for the due date.
    const fields = { plannedStart: { from: null, to: '2026-11-25' }, dueOn: { from: '2026-12-01', to: '2026-12-08' } };
    assert.deepEqual(sharedChangedDetail(fields), { fields: ['plannedStart', 'dueOn'], plannedStart: fields.plannedStart, dueOn: fields.dueOn });
    assert.equal(changedByParent(['title', 'plannedStart', 'dueOn']), 'Changed by the parent project: title, planned start, due date');
  });

  test('own dates keep both', () => {
    // Plan call 3: own dates cover the planned start as well as the due date, a start of none included.
    assert.deepEqual(planCopy({ ...item, plannedStart: '2026-11-25', dueOn: '2026-12-08' }, copy({ ownDates: true, plannedStart: '2026-12-10', dueOn: '2026-12-20' })), { action: 'none' });
    assert.deepEqual(planCopy({ ...item, plannedStart: '2026-11-25', dueOn: '2026-12-08' }, copy({ ownDates: true, plannedStart: null, dueOn: '2026-12-20' })), { action: 'none' });
    assert.deepEqual(planCopy({ ...item, title: 'New', plannedStart: '2026-11-25' }, copy({ ownDates: true, plannedStart: '2026-12-10', dueOn: '2026-12-20' })), {
      action: 'update',
      fields: { title: { from: 'Submit the report', to: 'New' } },
    });
  });

  test('a Completed or Cancelled copy keeps what it had, for a change and for a removal', () => {
    for (const status of ['completed', 'cancelled'] as const) {
      assert.deepEqual(planCopy({ ...item, title: 'New' }, copy({ status })), { action: 'none' });
      assert.deepEqual(planCopy({ ...item, removed: true }, copy({ status })), { action: 'none' });
    }
  });

  test('removal cancels every copy that is not finished', () => {
    for (const status of ['not_started', 'in_progress', 'blocked'] as const) {
      assert.deepEqual(planCopy({ ...item, removed: true }, copy({ status })), { action: 'cancel', fields: {} });
    }
  });

  test('a copy out of view (Deleted, or held uncleaned) waits for a change or a removal, and is never recreated', () => {
    assert.deepEqual(planCopy({ ...item, title: 'New' }, copy({ unavailable: 'deleted' })), { action: 'wait', reason: 'copy_deleted' });
    assert.deepEqual(planCopy({ ...item, removed: true }, copy({ unavailable: 'deleted' })), { action: 'wait', reason: 'copy_deleted' });
    assert.deepEqual(planCopy({ ...item, dueOn: '2026-12-08' }, copy({ unavailable: 'held' })), { action: 'wait', reason: 'copy_held' });
    // Nothing to do: nothing to wait for.
    assert.deepEqual(planCopy(item, copy({ unavailable: 'held' })), { action: 'none' });
  });
});

describe('flagged text never travels (D144, quarantine)', () => {
  const secret = 'vault code K7#q9-Lm2';
  test("while the item's text is held, only its due date goes out, and no copy is made", () => {
    const held = { ...item, title: `Rotate ${secret}`, dueOn: '2026-12-08', textHeld: true };
    assert.deepEqual(planCopy(held, copy()), { action: 'update', fields: { dueOn: { from: '2026-12-01', to: '2026-12-08' } } });
    assert.deepEqual(planCopy({ ...held, dueOn: '2026-12-01' }, copy()), { action: 'none' });
    assert.deepEqual(planCopy(held, null), { action: 'wait', reason: 'item_held' });
  });

  test('text held only as a masked possible copy sends its cleaning at once, and nothing else of its wording', () => {
    const masked = { ...item, title: `Rotate ${MARKER}`, description: 'New wording', textHeld: true, textMasked: true };
    for (const status of ['not_started', 'completed'] as const) {
      assert.deepEqual(planCopy(masked, copy({ status, title: `Rotate ${secret}` })), { action: 'update', fields: { title: { from: null, to: `Rotate ${MARKER}` } } });
    }
    // Held and not yet cleaned, nothing of its wording goes, whatever its markers.
    assert.deepEqual(planCopy({ ...masked, textMasked: false }, copy({ title: `Rotate ${secret}` })), { action: 'none' });
  });

  test('cleaned text replaces the raw text, keeping no "from", in open and finished copies alike', () => {
    const clean = { ...item, title: `Rotate ${MARKER}` };
    for (const status of ['not_started', 'completed', 'cancelled'] as const) {
      assert.deepEqual(planCopy(clean, copy({ status, title: `Rotate ${secret}` })), { action: 'update', fields: { title: { from: null, to: `Rotate ${MARKER}` } } });
    }
    // A removal of a cleaned item cleans the copy as it cancels it.
    assert.deepEqual(planCopy({ ...clean, removed: true }, copy({ title: `Rotate ${secret}` })), { action: 'cancel', fields: { title: { from: null, to: `Rotate ${MARKER}` } } });
  });

  test('a copy cleaned in its own sub-project keeps its cleaning against an item that was not cleaned, and says so', () => {
    const local = copy({ title: `Rotate ${MARKER}`, sent: { title: false, description: true } });
    assert.deepEqual(planCopy({ ...item, title: `Rotate ${secret}` }, local), { action: 'none', keptCleaning: true });
    assert.deepEqual(planCopy({ ...item, title: `Rotate ${secret}`, dueOn: '2026-12-08' }, local), {
      action: 'update', fields: { dueOn: { from: '2026-12-01', to: '2026-12-08' } }, keptCleaning: true,
    });
    // A further cleaning on the parent still reaches it.
    assert.deepEqual(planCopy({ ...item, title: `Rotate ${MARKER} ${MARKER}` }, local), { action: 'update', fields: { title: { from: null, to: `Rotate ${MARKER} ${MARKER}` } } });
    // A finished copy takes no change anyway: nothing is kept against one.
    assert.deepEqual(planCopy({ ...item, title: 'New' }, { ...local, status: 'completed' }), { action: 'none' });
  });

  test("a copy holding the parent's cleaned text takes the parent's later wording, whatever its markers", () => {
    const sent = copy({ title: `Rotate ${MARKER}` });
    assert.deepEqual(planCopy({ ...item, title: 'Rotate the keys' }, sent), { action: 'update', fields: { title: { from: `Rotate ${MARKER}`, to: 'Rotate the keys' } } });
    // A finished one does not.
    assert.deepEqual(planCopy({ ...item, title: 'Rotate the keys' }, { ...sent, status: 'completed' }), { action: 'none' });
  });
});

describe('when a sub-project refuses a change', () => {
  test('only a Planned or Active sub-project with its required roles takes it', () => {
    assert.equal(refusalOf({ status: 'planned', missingRoles: false }), null);
    assert.equal(refusalOf({ status: 'active', missingRoles: false }), null);
    // A Planned project is not yet held to its required roles (as everywhere: missing accountability is an Active rule).
    assert.equal(refusalOf({ status: 'planned', missingRoles: true }), null);
    assert.equal(refusalOf({ status: 'active', missingRoles: true }), 'missing_accountability');
    assert.equal(refusalOf({ status: 'draft', missingRoles: false }), 'draft');
    assert.equal(refusalOf({ status: 'deferred', missingRoles: false }), 'deferred');
    assert.equal(refusalOf({ status: 'closed', missingRoles: false }), 'closed');
  });
});
