import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MILESTONE_BOX_HELP, MILESTONE_BOX_LABEL, milestoneBoxBlocked, overviewMilestoneLines, filterTasks, milestoneDateLine, milestoneLabel, milestoneText, missedMilestonesLine, nextMilestoneLine, readTaskFilter } from './milestones.ts';

const m = (status: string, dueOn: string, isMilestone = true) => ({ isMilestone, status, dueOn });

test('an open milestone past its date is Missed; a finished, cancelled or future one, or an ordinary task, is not', () => {
  assert.equal(milestoneLabel(m('not_started', '2026-11-02'), '2026-11-09'), 'Missed');
  assert.equal(milestoneLabel(m('in_progress', '2026-11-08'), '2026-11-09'), 'Missed');
  assert.equal(milestoneLabel(m('not_started', '2026-11-09'), '2026-11-09'), null);
  assert.equal(milestoneLabel(m('completed', '2026-11-02'), '2026-11-09'), null);
  assert.equal(milestoneLabel(m('cancelled', '2026-11-02'), '2026-11-09'), null);
  assert.equal(milestoneLabel(m('not_started', '2026-11-02', false), '2026-11-09'), null);
});

test('the words', () => {
  assert.equal(milestoneText('Go live', '2026-11-13'), '◆ Milestone · Go live · 13 Nov 2026');
  assert.equal(nextMilestoneLine({ milestones: { next: { id: 'a', title: 'Go live', dueOn: '2026-11-13', workingDaysAway: 4 }, missed: 0 } }), 'Next milestone: Go live, 13 Nov 2026 (in 4 working days)');
  assert.equal(nextMilestoneLine({ milestones: { next: { id: 'a', title: 'Go live', dueOn: '2026-11-10', workingDaysAway: 1 }, missed: 0 } }), 'Next milestone: Go live, 10 Nov 2026 (in 1 working day)');
  assert.equal(nextMilestoneLine({ milestones: { next: null, missed: 0 } }), 'No milestones');
  // On its own due day it is today, never "in 0 working days".
  assert.equal(nextMilestoneLine({ milestones: { next: { id: 'a', title: 'Go live', dueOn: '2026-11-09', workingDaysAway: 0 }, missed: 0 } }), 'Next milestone: Go live, 9 Nov 2026 (today)');
  assert.equal(missedMilestonesLine(2), 'Missed milestones: 2');
});

test('filterTasks: milestones only, missed milestones, and all', () => {
  const tasks = [m('not_started', '2026-11-02'), m('completed', '2026-11-02'), m('not_started', '2026-11-20'), m('not_started', '2026-11-01', false)];
  assert.equal(filterTasks(tasks, 'all', '2026-11-09').length, 4);
  assert.deepEqual(filterTasks(tasks, 'milestones', '2026-11-09'), tasks.slice(0, 3));
  assert.deepEqual(filterTasks(tasks, 'missed-milestones', '2026-11-09'), [tasks[0]]);
});

test('the filter named in the address', () => {
  assert.equal(readTaskFilter('missed-milestones'), 'missed-milestones');
  assert.equal(readTaskFilter('milestones'), 'milestones');
  assert.equal(readTaskFilter('nonsense'), 'all');
  assert.equal(readTaskFilter(null), 'all');
});

test('a leadership line names the milestone and says Missed when it is', () => {
  assert.equal(milestoneDateLine({ title: 'Gate one', dueOn: '2026-11-12', state: 'upcoming' }), '◆ Milestone · Gate one · 12 Nov 2026');
  assert.equal(milestoneDateLine({ title: 'Kick-off', dueOn: '2026-11-02', state: 'missed' }), '◆ Milestone · Kick-off · 2 Nov 2026 · Missed');
});

test('the Overview never says No milestones beside a missed count', () => {
  const next = { id: 'a', title: 'Go live', dueOn: '2026-11-13', workingDaysAway: 4 };
  assert.deepEqual(overviewMilestoneLines({ milestones: { next: null, missed: 0 } }), { next: 'No milestones', missed: null });
  assert.deepEqual(overviewMilestoneLines({ milestones: { next: null, missed: 2 } }), { next: null, missed: 'Missed milestones: 2' });
  assert.deepEqual(overviewMilestoneLines({ milestones: { next, missed: 0 } }), { next: 'Next milestone: Go live, 13 Nov 2026 (in 4 working days)', missed: null });
  assert.deepEqual(overviewMilestoneLines({ milestones: { next, missed: 1 } }).missed, 'Missed milestones: 1');
});

test('the milestone tick box: the spec words, and why it cannot be ticked', () => {
  assert.equal(MILESTONE_BOX_LABEL, 'This is a milestone');
  assert.equal(MILESTONE_BOX_HELP, 'A milestone marks a point in the project, such as a hand-over or a go-live. It has a date and no length.');
  assert.equal(milestoneBoxBlocked({ depth: 0 }), null);
  assert.equal(milestoneBoxBlocked({ depth: 1 }), 'A subtask cannot be a milestone.');
  assert.equal(milestoneBoxBlocked({ depth: 0, sharedItemId: 's' }), "A shared task from the parent project can't be a milestone.");
  assert.equal(milestoneBoxBlocked({ depth: 0, series: { id: 'x' } }), "A repeating task can't be a milestone.");
  assert.match(milestoneBoxBlocked({ depth: 0, hasOpenSubtasks: true }) ?? '', /subtasks/);
  assert.equal(milestoneBoxBlocked({ depth: 0, isMilestone: true, hasOpenSubtasks: true }), null, 'a milestone can always be unmarked');
});

test('Mine keeps the tasks assigned to me (U13)', () => {
  const t = [
    { id: 'a', status: 'in_progress', dueOn: '2026-12-01', assignee: { id: 'me' } },
    { id: 'b', status: 'in_progress', dueOn: '2026-12-01', assignee: { id: 'other' } },
    { id: 'c', status: 'in_progress', dueOn: '2026-12-01', assignee: { id: null } },
  ];
  assert.deepEqual(filterTasks(t, 'mine', '2026-11-09', 'me').map((x) => x.id), ['a']);
  assert.deepEqual(filterTasks(t, 'mine', '2026-11-09'), []);
  assert.equal(readTaskFilter('mine'), 'mine');
});
