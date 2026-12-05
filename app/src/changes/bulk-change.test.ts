import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Calendar } from '../notifications/calendar';
import { type BulkTask, bulkLabel, planBulk, readBulkChange, shiftWorking } from './bulk-change';

const cal: Calendar = { dayCounting: 'working', weekdays: [1, 2, 3, 4, 5], holidays: new Set(['2026-11-16']) };
const task = (over: Partial<BulkTask> = {}): BulkTask => ({
  id: 't1', title: 'Task', status: 'not_started', isMilestone: false, dueOn: '2026-11-12', plannedStart: null, hasChangeWaiting: false, ...over,
});
const plan = (t: BulkTask, change: Parameters<typeof planBulk>[1]) => planBulk([t], change, cal)[0];

describe('planBulk', () => {
  test('a due shift counts the project\'s working days over a weekend and a holiday', () => {
    // Thu 12 Nov + 5: Fri 13 (1), Tue 17 (2, Monday 16 is a holiday), Wed 18, Thu 19, Fri 20.
    assert.deepEqual(plan(task(), { kind: 'due', shift: 5 }), { taskId: 't1', ok: true, terms: { dueOn: '2026-11-20' } });
    assert.deepEqual(plan(task({ dueOn: '2026-11-20' }), { kind: 'due', shift: -5 }), { taskId: 't1', ok: true, terms: { dueOn: '2026-11-12' } });
  });

  test('a calendar-day project shifts by plain days', () => {
    const plain: Calendar = { dayCounting: 'calendar', weekdays: [1], holidays: new Set() };
    assert.deepEqual(planBulk([task()], { kind: 'due', shift: 3 }, plain)[0], { taskId: 't1', ok: true, terms: { dueOn: '2026-11-15' } });
  });

  test('a date that is not a working day moves to the next one in the direction of the shift', () => {
    assert.equal(shiftWorking(cal, '2026-11-14', 1), '2026-11-17'); // Saturday + 1, Monday being a holiday
    assert.equal(shiftWorking(cal, '2026-11-14', -1), '2026-11-13');
    assert.equal(shiftWorking(cal, '2026-11-15', 2), '2026-11-18');
  });

  test('each left-out reason', () => {
    assert.equal((plan(task({ status: 'completed' }), { kind: 'cancel' }) as { reason: string }).reason, 'Finished');
    assert.equal((plan(task({ status: 'cancelled' }), { kind: 'due', shift: 1 }) as { reason: string }).reason, 'Finished');
    assert.equal((plan(task({ hasChangeWaiting: true }), { kind: 'cancel' }) as { reason: string }).reason, 'Has a change waiting already');
    assert.equal((plan(task({ plannedStart: '2026-11-10' }), { kind: 'due', set: '2026-11-09' }) as { reason: string }).reason, 'Planned start would be after the due date');
    assert.equal((plan(task({ plannedStart: '2026-11-12' }), { kind: 'start', set: '2026-11-13' }) as { reason: string }).reason, 'Planned start would be after the due date');
    assert.equal((plan(task({ isMilestone: true }), { kind: 'start', set: '2026-11-10' }) as { reason: string }).reason, 'Milestones have no planned start');
    assert.equal((plan(task(), { kind: 'start', shift: 2 }) as { reason: string }).reason, 'Has no planned start to move');
  });

  test('a start shift moves the planned start and a milestone may still have its due date changed', () => {
    assert.deepEqual(plan(task({ plannedStart: '2026-11-09' }), { kind: 'start', shift: 2 }), { taskId: 't1', ok: true, terms: { plannedStart: '2026-11-11' } });
    assert.equal(plan(task({ isMilestone: true }), { kind: 'due', shift: 1 }).ok, true);
  });

  test('assignee and cancel keep every open task', () => {
    assert.deepEqual(plan(task(), { kind: 'assignee', assigneeId: 'u1' }), { taskId: 't1', ok: true, terms: { assigneeId: 'u1' } });
    assert.deepEqual(plan(task(), { kind: 'assignee', inviteEmail: 'new@example.test' }), { taskId: 't1', ok: true, terms: { inviteEmail: 'new@example.test' } });
    assert.deepEqual(plan(task(), { kind: 'cancel' }), { taskId: 't1', ok: true, terms: {} });
  });
});

describe('bulkLabel', () => {
  test('the four lines', () => {
    assert.equal(bulkLabel({ kind: 'due', shift: 5 }, 12), 'Change 12 tasks: due date +5 working days');
    assert.equal(bulkLabel({ kind: 'assignee', assigneeId: 'u' }, 3, 'Ann Lee'), 'Change 3 tasks: assignee to Ann Lee');
    assert.equal(bulkLabel({ kind: 'start', set: '2026-12-10' }, 4), 'Change 4 tasks: planned start set to 10 Dec 2026');
    assert.equal(bulkLabel({ kind: 'cancel' }, 5), 'Cancel 5 tasks');
    assert.equal(bulkLabel({ kind: 'due', shift: -1 }, 1), 'Change 1 task: due date -1 working day');
  });
});

describe('readBulkChange', () => {
  test('accepts the shapes and refuses the rest', () => {
    assert.deepEqual(readBulkChange({ kind: 'due', shift: 5 }), { change: { kind: 'due', shift: 5 } });
    assert.deepEqual(readBulkChange({ kind: 'start', set: '2026-12-10' }), { change: { kind: 'start', set: '2026-12-10' } });
    for (const bad of [null, {}, { kind: 'due' }, { kind: 'due', shift: 0 }, { kind: 'due', shift: 261 }, { kind: 'due', shift: 1.5 }, { kind: 'due', set: '2026-02-30' }, { kind: 'due', set: '2026-12-10', shift: 1 }, { kind: 'assignee' }]) {
      assert.ok('error' in readBulkChange(bad), JSON.stringify(bad));
    }
  });
});
