import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dayLabel } from './dashboard.ts';
import { taskFacts } from './taskFacts.ts';
import type { TaskView } from './views/Work.tsx';

const base = {
  id: 't1', parentId: null, depth: 0, title: 'Order the pipes', assignee: { id: 'u1', displayName: 'Aisyah Rahman' },
  ownerAsWritten: null, dueOn: '2026-12-08', status: 'in_progress', overdue: false, dueSoon: false, completedOn: null,
  blockedReason: null, awaitingMembership: false, invitation: null, dueAfterParent: false, mayAct: [], source: null,
  changeWaiting: false, parentCancelled: false, deadlineReviewRequired: false, follows: null, followedBy: null, reviewFlags: [],
} as unknown as TaskView;
const TODAY = '2026-12-07';
const terms = (t: TaskView, extra = {}) => taskFacts(t, TODAY, extra).map((f) => f.term);
const value = (t: TaskView, term: string, extra = {}) => taskFacts(t, TODAY, extra).find((f) => f.term === term)?.value;

test('a task due tomorrow with no start shows Due in words and no Planned start', () => {
  assert.equal(value(base, 'Due'), dayLabel('2026-12-08'));
  assert.ok(!terms(base).includes('Planned start'));
});

test('a completed task says what completed means', () => {
  assert.equal(value({ ...base, status: 'completed' }, 'What it means'), 'Completed: the work is finished.');
});

test('the facts come in the order of the panel, empty ones dropped', () => {
  const full = {
    ...base, plannedStart: '2026-12-01', isMilestone: true, series: { id: 's1', title: 'Weekly', description: 'Every Monday' },
    startsAfter: [{ id: 'a', title: 'Dig', state: 'open' as const }],
  } as TaskView;
  const extra = { forecastFinish: '2026-12-09', lateDays: 1, slack: 'Can slip 2 working days', estimate: '6 h', authorisedBy: 'Hana Lim, 1 Dec 2026' };
  assert.deepEqual(terms(full, extra), [
    'What it means', 'Assignee', 'Due', 'Planned start', 'Starts after', 'Forecast finish', 'Slack', 'Estimate', 'Authorised by', 'Milestone', 'Series',
  ]);
  assert.deepEqual(terms(base), ['What it means', 'Assignee', 'Due']);
  assert.equal(value(full, 'Forecast finish', extra), `${dayLabel('2026-12-09')} (1 working day late)`);
  assert.equal(value(full, 'Planned start', extra), dayLabel('2026-12-01'));
});

test('an unassigned task says so, and an overdue open task says it is overdue', () => {
  assert.equal(value({ ...base, notAssigned: true, assignee: { id: null, displayName: 'Not assigned' } } as TaskView, 'Assignee'), 'Not assigned');
  assert.equal(value({ ...base, dueOn: '2026-12-01' }, 'Due'), `${dayLabel('2026-12-01')} (overdue)`);
  assert.equal(value({ ...base, dueOn: '2026-12-01', status: 'completed' }, 'Due'), dayLabel('2026-12-01'));
});
