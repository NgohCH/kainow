import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_STATES, PAGE_SIZE, SORT_FIELDS, type SubProjectFigures, cellLabels, pageOf, parseViewQuery, progressOf, sortSubProjects, utc8Iso,
} from './parent-views';

const sub = (over: Partial<SubProjectFigures> & { name: string }): SubProjectFigures => ({
  id: `id-${over.name}`,
  state: 'active',
  progress: 50,
  overdue: 0,
  blocked: 0,
  dueSoon: 0,
  lastActivity: '2026-11-09T10:00:00+08:00',
  ...over,
});

const names = (list: SubProjectFigures[]) => list.map((s) => s.name);

test('progress is the % of shared copies Completed among those not Cancelled, rounded down; none counted is empty', () => {
  assert.equal(progressOf([{ status: 'completed' }, { status: 'in_progress' }, { status: 'cancelled' }]), 50);
  assert.equal(progressOf([{ status: 'completed' }, { status: 'completed' }, { status: 'not_started' }]), 66);
  assert.equal(progressOf([{ status: 'completed' }, { status: 'cancelled' }]), 100);
  assert.equal(progressOf([{ status: 'blocked' }]), 0);
  assert.equal(progressOf([{ status: 'cancelled' }]), null, 'only cancelled copies: nothing to measure');
  assert.equal(progressOf([]), null);
});

test('sorting by each field, both directions; ties go by name', () => {
  const list = [
    sub({ name: 'Cedar', progress: 10, overdue: 3, blocked: 0, dueSoon: 5, lastActivity: '2026-11-08T09:00:00+08:00' }),
    sub({ name: 'aster', progress: 90, overdue: 1, blocked: 2, dueSoon: 0, lastActivity: '2026-11-09T09:00:00+08:00' }),
    sub({ name: 'Birch', progress: 40, overdue: 3, blocked: 1, dueSoon: 2, lastActivity: '2026-11-07T09:00:00+08:00' }),
  ];
  assert.deepEqual(names(sortSubProjects(list, 'name', 'asc')), ['aster', 'Birch', 'Cedar'], 'names ignore case');
  assert.deepEqual(names(sortSubProjects(list, 'name', 'desc')), ['Cedar', 'Birch', 'aster']);
  assert.deepEqual(names(sortSubProjects(list, 'progress', 'asc')), ['Cedar', 'Birch', 'aster']);
  assert.deepEqual(names(sortSubProjects(list, 'progress', 'desc')), ['aster', 'Birch', 'Cedar']);
  assert.deepEqual(names(sortSubProjects(list, 'overdue', 'desc')), ['Birch', 'Cedar', 'aster'], 'equal counts by name');
  assert.deepEqual(names(sortSubProjects(list, 'overdue', 'asc')), ['aster', 'Birch', 'Cedar']);
  assert.deepEqual(names(sortSubProjects(list, 'blocked', 'desc')), ['aster', 'Birch', 'Cedar']);
  assert.deepEqual(names(sortSubProjects(list, 'blocked', 'asc')), ['Cedar', 'Birch', 'aster']);
  assert.deepEqual(names(sortSubProjects(list, 'dueSoon', 'desc')), ['Cedar', 'Birch', 'aster']);
  assert.deepEqual(names(sortSubProjects(list, 'dueSoon', 'asc')), ['aster', 'Birch', 'Cedar']);
  assert.deepEqual(names(sortSubProjects(list, 'activity', 'desc')), ['aster', 'Cedar', 'Birch']);
  assert.deepEqual(names(sortSubProjects(list, 'activity', 'asc')), ['Birch', 'Cedar', 'aster']);
  assert.deepEqual(names(list), ['Cedar', 'aster', 'Birch'], 'the list given is not changed');
  assert.deepEqual([...SORT_FIELDS], ['name', 'progress', 'overdue', 'blocked', 'dueSoon', 'activity']);
});

test('an empty progress or no activity sorts last in either direction', () => {
  const list = [sub({ name: 'Empty', progress: null, lastActivity: null }), sub({ name: 'Low', progress: 5 }), sub({ name: 'High', progress: 95 })];
  assert.deepEqual(names(sortSubProjects(list, 'progress', 'asc')), ['Low', 'High', 'Empty']);
  assert.deepEqual(names(sortSubProjects(list, 'progress', 'desc')), ['High', 'Low', 'Empty']);
  assert.deepEqual(names(sortSubProjects(list, 'activity', 'asc')).at(-1), 'Empty');
  assert.deepEqual(names(sortSubProjects(list, 'activity', 'desc')).at(-1), 'Empty');
});

test('paging: 10 per page, the last page holds the rest, a page past the end shows the last', () => {
  assert.equal(PAGE_SIZE, 10);
  const list = Array.from({ length: 23 }, (_x, i) => i);
  assert.deepEqual(pageOf(list, 1), { items: list.slice(0, 10), page: 1, pages: 3 });
  assert.deepEqual(pageOf(list, 3), { items: [20, 21, 22], page: 3, pages: 3 });
  assert.deepEqual(pageOf(list, 9), { items: [20, 21, 22], page: 3, pages: 3 });
  assert.deepEqual(pageOf([], 1), { items: [], page: 1, pages: 1 });
});

test('the query: default overdue first, states Draft, Planned and Active; bad values refused', () => {
  assert.deepEqual(parseViewQuery({}), { page: 1, sort: 'overdue', dir: 'desc', states: [...DEFAULT_STATES], statuses: null });
  assert.deepEqual(DEFAULT_STATES, ['draft', 'planned', 'active']);
  assert.deepEqual(parseViewQuery({ sort: 'name' }).dir, 'asc', 'names read A to Z by default');
  assert.deepEqual(parseViewQuery({ sort: 'progress' }).dir, 'asc', 'the least progress first by default');
  assert.deepEqual(parseViewQuery({ sort: 'activity', dir: 'asc', page: '2', states: 'closed,deferred', statuses: 'blocked,completed' }), {
    page: 2, sort: 'activity', dir: 'asc', states: ['deferred', 'closed'], statuses: ['blocked', 'completed'],
  });
  for (const bad of [{ sort: 'title' }, { dir: 'up' }, { page: '0' }, { page: 'two' }, { states: 'archived' }, { statuses: 'done' }]) {
    assert.throws(() => parseViewQuery(bad), (e: { status?: number }) => e.status === 400, JSON.stringify(bad));
  }
});

test("a cell's labels: Overdue, Due soon, Own due date and Blocked by today's rules", () => {
  const today = '2026-11-09';
  const soonEnd = '2026-11-18';
  const cell = (over: Partial<Parameters<typeof cellLabels>[0]>) =>
    cellLabels({ status: 'in_progress', dueOn: '2026-11-30', ownDates: false, deadlineReviewRequired: false, ...over }, today, soonEnd);
  assert.deepEqual(cell({}), []);
  assert.deepEqual(cell({ dueOn: '2026-11-05' }), ['Overdue']);
  assert.deepEqual(cell({ dueOn: '2026-11-05', status: 'blocked', ownDates: true }), ['Overdue', 'Own due date', 'Blocked']);
  assert.deepEqual(cell({ dueOn: '2026-11-12' }), ['Due soon']);
  assert.deepEqual(cell({ dueOn: '2026-11-05', status: 'completed' }), [], 'a finished copy is not overdue');
  assert.deepEqual(cell({ dueOn: '2026-11-05', deadlineReviewRequired: true }), [], 'waiting for a deadline review, not overdue');
});

test('times are shown in UTC+8', () => {
  assert.equal(utc8Iso(new Date('2026-11-09T02:00:00.123Z')), '2026-11-09T10:00:00+08:00');
  assert.equal(utc8Iso(new Date('2026-11-09T20:30:05Z')), '2026-11-10T04:30:05+08:00');
});
