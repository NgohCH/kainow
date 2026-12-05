import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Calendar } from '../notifications/calendar';
import { type ScheduleLink, type ScheduleTask, forecastProject } from './forecast';

const working: Calendar = { dayCounting: 'working', weekdays: [1, 2, 3, 4, 5], holidays: new Set(['2026-11-20']) };
const noHoliday: Calendar = { ...working, holidays: new Set() };

const open = (id: string, plannedStart: string | null, dueOn: string, status: ScheduleTask['status'] = 'not_started'): ScheduleTask =>
  ({ id, status, plannedStart, dueOn, completedOn: null });
const after = (taskId: string, afterId: string): ScheduleLink => ({ taskId, afterId });
const run = (tasks: ScheduleTask[], links: ScheduleLink[], today: string, calendar: Calendar = noHoliday) =>
  forecastProject({ tasks, links, calendar, today });

test('a chain A→B→C with A 4 working days late pushes B and C by 4, keeping their durations', () => {
  // A due Mon 9 Nov, today Fri 13 Nov: A is forecast today, 4 working days late.
  const r = run(
    [open('A', '2026-11-09', '2026-11-09'), open('B', '2026-11-10', '2026-11-12'), open('C', '2026-11-13', '2026-11-16')],
    [after('B', 'A'), after('C', 'B')],
    '2026-11-13',
  );
  const [a, b, c] = ['A', 'B', 'C'].map((id) => r.tasks.get(id)!);
  assert.equal(a.forecastFinish, '2026-11-13');
  assert.equal(a.lateDays, 4);
  assert.deepEqual([b.forecastStart, b.forecastFinish, b.lateDays, b.pushedBy], ['2026-11-16', '2026-11-18', 4, 'A']);
  assert.equal(b.durationDays, 3);
  assert.deepEqual([c.forecastStart, c.forecastFinish, c.lateDays, c.pushedBy], ['2026-11-19', '2026-11-20', 4, 'B']);
  assert.equal(c.durationDays, 2);
  assert.equal(r.forecastFinish, '2026-11-20');
});

test('a task without a start lasts one working day and is marked noStartDate', () => {
  const r = run([open('A', null, '2026-11-18'), open('B', '2026-11-16', '2026-11-18')], [], '2026-11-10');
  const a = r.tasks.get('A')!;
  assert.equal(a.noStartDate, true);
  assert.equal(a.durationDays, 1);
  assert.deepEqual([a.forecastStart, a.forecastFinish], ['2026-11-18', '2026-11-18']);
  assert.equal(r.tasks.get('B')!.noStartDate, false);
  // A due date that is not a working day is not an error: the single day is the due date itself.
  const sat = run([open('S', null, '2026-11-21')], [], '2026-11-10');
  assert.deepEqual([sat.tasks.get('S')!.forecastStart, sat.tasks.get('S')!.forecastFinish], ['2026-11-21', '2026-11-21']);
});

test('a Completed task finishes on its completed-on date, even if late, and its successors start the next working day', () => {
  const done: ScheduleTask = { id: 'A', status: 'completed', plannedStart: '2026-11-09', dueOn: '2026-11-11', completedOn: '2026-11-17' };
  const r = run([done, open('B', '2026-11-12', '2026-11-18')], [after('B', 'A')], '2026-11-17');
  const a = r.tasks.get('A')!;
  assert.equal(a.forecastFinish, '2026-11-17');
  assert.equal(a.lateDays, 4);
  assert.equal(a.slack, null);
  assert.equal(a.critical, false);
  const b = r.tasks.get('B')!;
  assert.equal(b.forecastStart, '2026-11-18');
  assert.equal(b.pushedBy, 'A');
  assert.equal(r.forecastFinish, b.forecastFinish);
});

test('a Cancelled predecessor is ignored and listed in ignoredLinks', () => {
  const cancelled = open('X', '2026-11-16', '2026-11-30', 'cancelled');
  const r = run([cancelled, open('B', '2026-11-10', '2026-11-12')], [after('B', 'X'), after('B', 'GONE')], '2026-11-10');
  assert.equal(r.tasks.has('X'), false);
  const b = r.tasks.get('B')!;
  assert.deepEqual(b.ignoredLinks, ['X']); // the missing task is dropped silently
  assert.equal(b.pushedBy, null);
  assert.equal(b.forecastFinish, '2026-11-12');
});

test('an overdue open task is forecast today; with a later predecessor it is forecast after it', () => {
  const alone = run([open('C', null, '2026-11-10')], [], '2026-11-13');
  const c = alone.tasks.get('C')!;
  assert.deepEqual([c.forecastStart, c.forecastFinish, c.lateDays], ['2026-11-13', '2026-11-13', 3]);
  const withPred = run([open('P', null, '2026-11-18'), open('C', null, '2026-11-10')], [after('C', 'P')], '2026-11-13');
  const c2 = withPred.tasks.get('C')!;
  assert.deepEqual([c2.forecastStart, c2.forecastFinish, c2.pushedBy], ['2026-11-19', '2026-11-19', 'P']);
});

test('an overdue open task on a Saturday is forecast on the next working day, late by the working days to it', () => {
  // Due Thu 19 Nov; today Sat 21 Nov: forecast Mon 23 Nov, 2 working days late (Fri 20, Mon 23).
  const r = run([open('C', null, '2026-11-19'), open('S', '2026-11-19', '2026-11-20'), open('N', '2026-11-24', '2026-11-25')], [after('N', 'C')], '2026-11-21');
  const c = r.tasks.get('C')!;
  assert.deepEqual([c.forecastStart, c.forecastFinish, c.lateDays], ['2026-11-23', '2026-11-23', 2]);
  // A task with a start keeps its own start and ends on that working day.
  const s = r.tasks.get('S')!;
  assert.deepEqual([s.forecastStart, s.forecastFinish, s.lateDays], ['2026-11-19', '2026-11-23', 1]);
  // Its successor is pushed from the Monday, and slack is counted from it.
  const n = r.tasks.get('N')!;
  assert.deepEqual([n.forecastStart, n.forecastFinish, n.pushedBy], ['2026-11-24', '2026-11-25', null]);
  assert.equal(c.slack, 0, 'C ends the day before N starts');
  assert.equal(r.forecastFinish, '2026-11-25');
  // A pushed overdue task whose finish is set by today ends on a working day too.
  // P finished Tue 17, so Q (3 working days) is pushed to start Wed 18; today, Sun 22, sets its finish: Mon 23.
  const p: ScheduleTask = { id: 'P', status: 'completed', plannedStart: null, dueOn: '2026-11-12', completedOn: '2026-11-17' };
  const pushed = run([p, open('Q', '2026-11-16', '2026-11-18')], [after('Q', 'P')], '2026-11-22').tasks.get('Q')!;
  assert.deepEqual([pushed.forecastStart, pushed.forecastFinish, pushed.lateDays], ['2026-11-19', '2026-11-23', 3]);
});

test('an overdue open task on a holiday is forecast on the next working day; calendar days keep today', () => {
  // Due Wed 18 Nov; today Fri 20 Nov, an organisation holiday: forecast Mon 23 Nov, 2 working days late (Thu 19, Mon 23).
  const c = run([open('C', null, '2026-11-18')], [], '2026-11-20', working).tasks.get('C')!;
  assert.deepEqual([c.forecastStart, c.forecastFinish, c.lateDays], ['2026-11-23', '2026-11-23', 2]);
  const calendar: Calendar = { ...working, dayCounting: 'calendar' };
  const plain = run([open('C', null, '2026-11-18')], [], '2026-11-21', calendar).tasks.get('C')!;
  assert.deepEqual([plain.forecastFinish, plain.lateDays], ['2026-11-21', 3]);
});

test('two equal-length chains ending together are both critical (ties)', () => {
  const r = run(
    [open('A1', null, '2026-11-10'), open('A2', '2026-11-11', '2026-11-12'), open('B1', null, '2026-11-10'), open('B2', '2026-11-11', '2026-11-12')],
    [after('A2', 'A1'), after('B2', 'B1')],
    '2026-11-02',
  );
  for (const id of ['A1', 'A2', 'B1', 'B2']) {
    assert.equal(r.tasks.get(id)!.critical, true, id);
    assert.equal(r.tasks.get(id)!.slack, 0, id);
  }
});

test('slack of an unlinked short task equals the working days to the project finish', () => {
  const r = run([open('X', null, '2026-11-13'), open('Y', null, '2026-11-19')], [], '2026-11-02', working);
  assert.equal(r.forecastFinish, '2026-11-19');
  assert.equal(r.tasks.get('X')!.slack, 4);
  assert.equal(r.tasks.get('X')!.critical, false);
  assert.equal(r.tasks.get('Y')!.slack, 0);
  assert.equal(r.tasks.get('Y')!.critical, true);
});

test('slack passes back along a link: the earlier task can slip as far as the later one allows', () => {
  const r = run(
    [open('A', null, '2026-11-09'), open('B', null, '2026-11-16'), open('Z', null, '2026-11-23')],
    [after('B', 'A')],
    '2026-11-02',
  );
  // Z finishes last. B can slip 5 working days (16 to 23); A can slip until the day before B's latest start: 9.
  assert.equal(r.tasks.get('B')!.slack, 5);
  assert.equal(r.tasks.get('A')!.slack, 9);
});

test('startsBeforeWarnings when a planned start falls on or before a predecessor forecast finish', () => {
  const r = run(
    [open('P', '2026-11-12', '2026-11-18'), open('Q', '2026-11-17', '2026-11-19'), open('R', '2026-11-18', '2026-11-20')],
    [after('Q', 'P'), after('R', 'P')],
    '2026-11-10',
  );
  assert.deepEqual(r.tasks.get('Q')!.startsBeforeWarnings, ['P']);
  assert.deepEqual(r.tasks.get('R')!.startsBeforeWarnings, ['P']); // starts on the day P finishes
  const fine = run([open('P', '2026-11-12', '2026-11-18'), open('Q', '2026-11-19', '2026-11-20')], [after('Q', 'P')], '2026-11-10');
  assert.deepEqual(fine.tasks.get('Q')!.startsBeforeWarnings, []);
});

test('no open tasks gives forecastFinish null', () => {
  const done: ScheduleTask = { id: 'A', status: 'completed', plannedStart: null, dueOn: '2026-11-11', completedOn: '2026-11-11' };
  assert.equal(run([done, open('B', null, '2026-11-12', 'cancelled')], [], '2026-11-13').forecastFinish, null);
  assert.equal(run([], [], '2026-11-13').forecastFinish, null);
});

test('a holiday inside a duration moves the finish one working day', () => {
  const tasks = [open('A', '2026-11-16', '2026-11-17'), open('B', '2026-11-18', '2026-11-19')];
  const links = [after('B', 'A')];
  // A is overdue on Thu 19 Nov, so B (2 working days) starts Fri 20 Nov, a holiday in one calendar.
  const plain = run(tasks, links, '2026-11-19', noHoliday).tasks.get('B')!;
  const holiday = run(tasks, links, '2026-11-19', working).tasks.get('B')!;
  assert.equal(plain.forecastStart, '2026-11-20');
  assert.equal(plain.forecastFinish, '2026-11-23');
  assert.equal(holiday.forecastStart, '2026-11-23');
  assert.equal(holiday.forecastFinish, '2026-11-24');
});

test('links in a stored loop are skipped instead of hanging', () => {
  const r = run(
    [open('A', null, '2026-11-12'), open('B', null, '2026-11-13'), open('S', null, '2026-11-16')],
    [after('A', 'B'), after('B', 'A'), after('S', 'S'), after('S', 'B')],
    '2026-11-02',
  );
  assert.equal(r.tasks.get('A')!.forecastFinish, '2026-11-12');
  assert.equal(r.tasks.get('S')!.forecastFinish, '2026-11-16'); // S after B (13th) starts the 16th, its own day
});

test('500 tasks with 1,000 links compute in under 500 ms', () => {
  const tasks: ScheduleTask[] = [];
  const links: ScheduleLink[] = [];
  const dayAt = (n: number) => new Date(Date.UTC(2026, 10, 2 + n)).toISOString().slice(0, 10);
  for (let i = 0; i < 500; i += 1) {
    const n = Math.floor(i / 2);
    tasks.push(open(`t${i}`, i % 5 === 0 ? null : dayAt(n - 3), dayAt(n), i % 7 === 0 ? 'in_progress' : 'not_started'));
    if (i >= 1) links.push(after(`t${i}`, `t${i - 1}`));
    if (i >= 3) links.push(after(`t${i}`, `t${i - 3}`));
  }
  for (let i = 4; links.length < 1000; i += 1) links.push(after(`t${i}`, `t${i - 4}`));
  assert.equal(links.length, 1000);
  const t0 = performance.now();
  const r = run(tasks, links, '2026-11-10', working);
  const ms = performance.now() - t0;
  assert.equal(r.tasks.size, 500);
  assert.ok(r.forecastFinish);
  assert.ok(ms < 500, `took ${ms} ms`);
});

const milestone = (id: string, dueOn: string, status: ScheduleTask['status'] = 'not_started'): ScheduleTask =>
  ({ id, status, plannedStart: null, dueOn, completedOn: null, isMilestone: true });

test('a milestone is zero-length on its due date', () => {
  const r = run([milestone('M', '2026-11-18')], [], '2026-11-10');
  const m = r.tasks.get('M')!;
  assert.equal(m.forecastStart, '2026-11-18');
  assert.equal(m.forecastFinish, '2026-11-18');
  assert.equal(m.durationDays, 0);
});

test('a task starting after a milestone starts the next working day', () => {
  const r = run([milestone('M', '2026-11-13'), open('B', '2026-11-16', '2026-11-17')], [after('B', 'M')], '2026-11-10');
  assert.equal(r.tasks.get('B')!.forecastStart, '2026-11-16');
  const r2 = run([milestone('M', '2026-11-12'), open('B', '2026-11-10', '2026-11-13')], [after('B', 'M')], '2026-11-10');
  assert.equal(r2.tasks.get('B')!.forecastStart, '2026-11-13');
  assert.equal(r2.tasks.get('B')!.pushedBy, 'M');
});

test('critical path through a milestone: on the chain it has no slack, off the chain it has slack', () => {
  // A (Mon 9 to Wed 11, 3 days) -> M (Wed 11) -> B (Thu 12 to Fri 13).
  const on = run(
    [open('A', '2026-11-09', '2026-11-11'), milestone('M', '2026-11-11'), open('B', '2026-11-12', '2026-11-13')],
    [after('M', 'A'), after('B', 'M')],
    '2026-11-09',
  );
  const m = on.tasks.get('M')!;
  assert.equal(m.critical, true);
  assert.equal(m.slack, 0);
  assert.equal(on.tasks.get('A')!.critical, true);
  assert.equal(on.tasks.get('A')!.slack, 0);
  // Milestone on a short side branch: the project runs to Fri 20 Nov, so it can slip.
  const off = run(
    [open('A', '2026-11-09', '2026-11-11'), milestone('M', '2026-11-11'), open('L', '2026-11-09', '2026-11-20')],
    [after('M', 'A')],
    '2026-11-09',
  );
  assert.ok((off.tasks.get('M')!.slack as number) > 0);
  assert.equal(off.tasks.get('M')!.critical, false);
});

test('a milestone after a late task moves to the predecessor finish day', () => {
  // A due Mon 9 Nov, today Wed 11 Nov: A is forecast Wed 11. M due Tue 10 follows A on the same day.
  const r = run([open('A', '2026-11-09', '2026-11-09'), milestone('M', '2026-11-10')], [after('M', 'A')], '2026-11-11');
  const m = r.tasks.get('M')!;
  assert.equal(m.forecastFinish, '2026-11-11');
  assert.equal(m.forecastStart, '2026-11-11');
  assert.equal(m.durationDays, 0);
});

test('a milestone that starts after a task not yet overdue moves to the predecessor finish day', () => {
  // Today Mon 9 Nov; A planned Mon 9 to Fri 13; M due Wed 11 and starts after A: M falls on Fri 13, two working days late.
  const r = run([open('A', '2026-11-09', '2026-11-13'), milestone('M', '2026-11-11')], [after('M', 'A')], '2026-11-09');
  const m = r.tasks.get('M')!;
  assert.deepEqual([m.forecastStart, m.forecastFinish, m.pushedBy, m.lateDays], ['2026-11-13', '2026-11-13', 'A', 2]);
});
