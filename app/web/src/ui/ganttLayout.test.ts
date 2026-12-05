import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ScheduleReply, ScheduleRow } from '../dashboard.ts';
import { ZOOM_REM, ganttLayout, slackLabel } from './ganttLayout.ts';

const TODAY = '2026-11-25';

function row(id: string, over: Partial<ScheduleRow> = {}): ScheduleRow {
  const dueOn = over.dueOn ?? '2026-12-10';
  const plannedStart = over.plannedStart === undefined ? '2026-12-01' : over.plannedStart;
  return {
    id,
    parentId: null,
    depth: 0,
    title: `Task ${id}`,
    assignee: null,
    status: 'not_started',
    plannedStart,
    dueOn,
    completedOn: null,
    noStartDate: plannedStart === null,
    forecastStart: plannedStart ?? dueOn,
    forecastFinish: dueOn,
    lateDays: 0,
    slack: 3,
    critical: false,
    startsAfter: [],
    warnings: [],
    pushedBy: null,
    overdueDays: 0,
    ownDates: false,
    sharedItemId: null,
    isMilestone: false,
    effortHours: null,
    ...over,
  };
}

function reply(rows: ScheduleRow[], over: Partial<ScheduleReply> = {}): ScheduleReply {
  const finishes = rows.filter((r) => r.status !== 'completed').map((r) => r.forecastFinish).sort();
  return {
    today: TODAY,
    plannedEnd: null,
    forecastFinish: finishes.length ? finishes[finishes.length - 1] : null,
    criticalShown: true,
    stagePeriods: [],
    rows,
    summary: { lateCount: rows.filter((r) => r.lateDays > 0).length, criticalCount: rows.filter((r) => r.critical).length, warningCount: rows.reduce((n, r) => n + r.warnings.length, 0) },
    mayReschedule: false,
    rescheduleCount: 0,
    ...over,
  };
}

const flat = (l: ReturnType<typeof ganttLayout>) => l.groups.flatMap((g) => g.rows);

test('rows grouped by stage with subtasks under their parent', () => {
  const r = reply(
    [
      row('b', { title: 'Build', dueOn: '2027-01-20', plannedStart: '2027-01-05', forecastStart: '2027-01-05', forecastFinish: '2027-01-20' }),
      row('s1', { title: 'Sub one', parentId: 'a', depth: 1, dueOn: '2026-12-09', plannedStart: '2026-12-08', forecastStart: '2026-12-08', forecastFinish: '2026-12-09' }),
      row('a', { title: 'Survey', dueOn: '2026-12-10', plannedStart: '2026-12-02', forecastStart: '2026-12-02' }),
      row('c', { title: 'Alpha', dueOn: '2026-12-12', plannedStart: '2026-12-02', forecastStart: '2026-12-02', forecastFinish: '2026-12-12' }),
      row('x', { title: 'Before stages', dueOn: '2026-01-05', plannedStart: null, forecastStart: '2026-01-05', forecastFinish: '2026-01-05', status: 'completed', completedOn: '2026-01-05' }),
      // A subtask whose parent was cancelled arrives with no parent: a top-level row.
      row('o', { title: 'Orphan', parentId: null, depth: 1, dueOn: '2026-12-15', plannedStart: '2026-12-14', forecastStart: '2026-12-14', forecastFinish: '2026-12-15' }),
    ],
    {
      stagePeriods: [
        { stage: 'Planning', substage: null, startedOn: '2026-10-01', endedOn: '2026-12-31', stopped: null },
        { stage: 'Execution', substage: 'In Progress', startedOn: '2026-12-31', endedOn: null, stopped: null },
      ],
    },
  );
  const l = ganttLayout(r, 'month');
  assert.deepEqual(l.groups.map((g) => g.stage), ['Planning', 'Execution', 'No stage']);
  // Inside a group: by forecast start, then title; a subtask right after its parent, indented.
  assert.deepEqual(l.groups[0].rows.map((x) => x.id), ['c', 'a', 's1', 'o']);
  assert.equal(l.groups[0].rows.find((x) => x.id === 's1')!.depth, 1);
  assert.equal(l.groups[0].rows.find((x) => x.id === 'o')!.depth, 0, 'no parent among the rows: top level');
  assert.deepEqual(l.groups[1].rows.map((x) => x.id), ['b']);
  assert.deepEqual(l.groups[2].rows.map((x) => x.id), ['x']);
  // Each group heading and each row takes one line of the drawing.
  assert.deepEqual(flat(l).map((x) => x.line), [1, 2, 3, 4, 6, 8]);
  assert.equal(l.lines, 9);
  // Status: symbol and word; Completed with its date.
  const x = flat(l).find((y) => y.id === 'x')!;
  assert.deepEqual([x.status.symbol, x.status.word], ['✓', 'Completed 5 Jan 2026']);
  const c = flat(l).find((y) => y.id === 'c')!;
  assert.deepEqual([c.status.symbol, c.status.word, c.status.meaning], ['○', 'Not started', 'draft']);
});

test('an open task past its due date shows Overdue', () => {
  const l = ganttLayout(reply([row('a', { dueOn: '2026-11-20', plannedStart: '2026-11-18', forecastStart: '2026-11-18', forecastFinish: TODAY, lateDays: 3, status: 'in_progress' })]), 'week');
  const a = flat(l)[0];
  assert.deepEqual([a.status.symbol, a.status.word, a.status.meaning], ['⚠', 'Overdue', 'overdue']);
});

test('a forecast bar appears only when the forecast differs, labelled with late days', () => {
  const l = ganttLayout(
    reply([
      row('on', { plannedStart: '2026-12-01', dueOn: '2026-12-10' }),
      row('late', { plannedStart: '2026-12-01', dueOn: '2026-12-10', forecastStart: '2026-12-07', forecastFinish: '2026-12-16', lateDays: 4 }),
      row('one', { plannedStart: '2026-12-01', dueOn: '2026-12-10', forecastStart: '2026-12-01', forecastFinish: '2026-12-11', lateDays: 1 }),
    ]),
    'week',
  );
  const by = new Map(flat(l).map((x) => [x.id, x]));
  assert.equal(by.get('on')!.forecast, null);
  assert.ok(!by.get('on')!.labels.some((s) => s.startsWith('Forecast')));
  const late = by.get('late')!;
  assert.ok(late.forecast);
  assert.ok(late.labels.includes('Forecast: 4 working days late'));
  assert.ok(by.get('one')!.labels.includes('Forecast: 1 working day late'));
  // Positions in rem: week zoom is 9rem a week; the approved bar runs from its start to its due date, both days drawn.
  const perDay = ZOOM_REM.week / 7;
  assert.ok(Math.abs(late.approved.width - 10 * perDay) < 1e-9);
  assert.ok(Math.abs(late.forecast!.x - late.approved.x - 6 * perDay) < 1e-9);
  assert.ok(Math.abs(late.forecast!.width - 10 * perDay) < 1e-9);
});

test('critical rows carry ◆ Critical and heavy arrows; others Can slip n working days', () => {
  const l = ganttLayout(
    reply([
      row('a', { title: 'Survey', critical: true, slack: 0, dueOn: '2026-12-05', plannedStart: '2026-12-01', forecastStart: '2026-12-01', forecastFinish: '2026-12-05' }),
      row('b', { title: 'Design', critical: true, slack: 0, startsAfter: [{ id: 'a', state: 'open' }], plannedStart: '2026-12-07', forecastStart: '2026-12-07' }),
      row('c', { title: 'Order', slack: 1, startsAfter: [{ id: 'a', state: 'open' }], plannedStart: '2026-12-07', forecastStart: '2026-12-07' }),
      row('d', { title: 'Note', slack: 5, plannedStart: '2026-12-01', forecastStart: '2026-12-01' }),
    ]),
    'month',
  );
  const by = new Map(flat(l).map((x) => [x.id, x]));
  assert.ok(by.get('a')!.labels.includes('◆ Critical'));
  assert.ok(by.get('b')!.critical);
  assert.ok(by.get('c')!.labels.includes('Can slip 1 working day'));
  assert.ok(by.get('d')!.labels.includes('Can slip 5 working days'));
  assert.ok(!by.get('a')!.labels.some((s) => s.startsWith('Can slip')));
  assert.equal(l.arrows.length, 2);
  const ab = l.arrows.find((x) => x.to === 'b')!;
  const ac = l.arrows.find((x) => x.to === 'c')!;
  assert.deepEqual([ab.from, ab.heavy], ['a', true]);
  assert.deepEqual([ac.from, ac.heavy], ['a', false]);
  // From the end of Survey's bar to the start of Design's.
  const a = by.get('a')!;
  assert.ok(Math.abs(ab.x1 - (a.approved.x + a.approved.width)) < 1e-9);
  assert.ok(Math.abs(ab.x2 - by.get('b')!.approved.x) < 1e-9);
  assert.ok(ab.y2 > ab.y1);
});

test('criticalShown false shows neither', () => {
  const l = ganttLayout(
    reply(
      [
        row('a', { critical: true, slack: null }),
        row('b', { slack: null, startsAfter: [{ id: 'a', state: 'open' }] }),
      ],
      { criticalShown: false },
    ),
    'month',
  );
  for (const r of flat(l)) {
    assert.ok(!r.labels.includes('◆ Critical'));
    assert.ok(!r.labels.some((s) => s.startsWith('Can slip')));
    assert.equal(r.critical, false);
  }
  assert.equal(l.arrows[0].heavy, false);
  assert.doesNotMatch(l.summary, /Critical/);
});

test('no start date gives a one-day bar and the label', () => {
  const l = ganttLayout(reply([row('a', { plannedStart: null, noStartDate: true, dueOn: '2026-12-10', forecastStart: '2026-12-10', forecastFinish: '2026-12-10' })]), 'quarter');
  const a = flat(l)[0];
  assert.ok(a.labels.includes('No start date'));
  assert.ok(Math.abs(a.approved.width - ZOOM_REM.quarter / 7) < 1e-9);
  assert.equal(a.forecast, null);
});

test('links to tasks not among the rows: never a title', () => {
  const l = ganttLayout(
    reply([
      row('a', { startsAfter: [{ id: 'gone', state: 'cancelled' }] }),
      row('b', { startsAfter: [{ id: 'hidden', state: 'open' }], warnings: [{ kind: 'starts_before', afterId: 'hidden' }] }),
    ]),
    'month',
  );
  const by = new Map(flat(l).map((x) => [x.id, x]));
  assert.ok(by.get('a')!.labels.includes('Starts after a cancelled task'));
  assert.ok(by.get('b')!.labels.includes('⚠ Starts before a task you cannot see ends'));
  assert.equal(l.arrows.length, 0);
  assert.doesNotMatch(JSON.stringify(l), /hidden|gone/);
});

test('the window and its marks follow the zoom', () => {
  const r = reply([row('a', { plannedStart: '2026-12-01', dueOn: '2027-01-20', forecastStart: '2026-12-01', forecastFinish: '2027-01-20' })]);
  const w = ganttLayout(r, 'week');
  // From the earliest start or today (25 Nov), less a week, to the latest finish plus two weeks.
  assert.equal(w.from, '2026-11-18');
  assert.equal(w.to, '2027-02-03');
  const days = 77;
  assert.ok(Math.abs(w.widthRem - (days / 7) * 9) < 1e-9);
  assert.ok(Math.abs(ganttLayout(r, 'month').widthRem - (days / 7) * 2.5) < 1e-9);
  assert.ok(Math.abs(ganttLayout(r, 'quarter').widthRem - (days / 7) * 0.9) < 1e-9);
  assert.deepEqual(w.months.map((m) => m.label), ['Dec 2026', 'Jan 2027', 'Feb']);
  assert.ok(Math.abs(w.todayX - 7 * (9 / 7)) < 1e-9);
});

test('the summary names the forecast finish, the number late, the critical tasks and warnings', () => {
  const l = ganttLayout(
    reply(
      [
        row('s', { title: 'Survey', critical: true, slack: 0, lateDays: 2, forecastFinish: '2027-03-14', dueOn: '2027-03-10', plannedStart: '2027-03-01', forecastStart: '2027-03-03' }),
        row('d', { title: 'Design', startsAfter: [{ id: 's', state: 'open' }], warnings: [{ kind: 'starts_before', afterId: 's' }], plannedStart: '2027-03-05', dueOn: '2027-03-09', forecastStart: '2027-03-05', forecastFinish: '2027-03-09' }),
      ],
      { plannedEnd: '2027-02-28', forecastFinish: '2027-03-14' },
    ),
    'month',
  );
  assert.equal(l.summary, 'Forecast finish 14 Mar 2027, planned end 28 Feb 2027. 1 task late. Critical task: Survey. 1 warning: Design starts before Survey ends.');
  assert.equal(ganttLayout(reply([]), 'month').summary, 'No tasks to show yet.');
});

test('500 rows and 1,000 links lay out in under 200 ms', () => {
  const rows: ScheduleRow[] = [];
  for (let i = 0; i < 500; i++) {
    const startsAfter = i >= 2 ? [{ id: `t${i - 1}`, state: 'open' as const }, { id: `t${i - 2}`, state: 'open' as const }] : [];
    const day = new Date(Date.UTC(2026, 11, 1) + i * 86_400_000).toISOString().slice(0, 10);
    rows.push(row(`t${i}`, { title: `Task ${i}`, plannedStart: day, forecastStart: day, dueOn: day, forecastFinish: day, startsAfter, critical: i % 3 === 0 }));
  }
  const r = reply(rows);
  ganttLayout(r, 'month');
  const t0 = performance.now();
  const l = ganttLayout(r, 'month');
  const ms = performance.now() - t0;
  assert.equal(l.arrows.length, 996);
  assert.ok(ms < 200, `${ms} ms`);
});

const milestone = (id: string, over: Partial<ScheduleRow> = {}) =>
  row(id, { title: 'Go live', isMilestone: true, plannedStart: null, dueOn: '2026-12-10', forecastStart: '2026-12-10', forecastFinish: '2026-12-10', ...over });

test('a milestone row is labelled with the word Milestone, its title and its date', () => {
  const g = flat(ganttLayout(reply([milestone('m'), row('t')]), 'month'));
  const m = g.find((x) => x.id === 'm')!;
  assert.equal(m.milestone, true);
  assert.equal(m.labelPrefix, '◆ Milestone');
  assert.ok(m.labels[0].startsWith('◆ Milestone'));
  assert.equal(m.labels[0], '◆ Milestone · Go live · 10 Dec 2026');
  const t = g.find((x) => x.id === 't')!;
  assert.equal(t.milestone, false);
  assert.equal(t.labelPrefix, null);
  assert.ok(!t.labels.some((l) => l.includes('Milestone')));
});

test('an open milestone past its date shows Missed and no Can slip or late text', () => {
  const late = milestone('m', { dueOn: '2026-11-20', forecastStart: TODAY, forecastFinish: TODAY, lateDays: 3, slack: 2, status: 'in_progress' });
  const m = flat(ganttLayout(reply([late]), 'month'))[0];
  assert.ok(!m.labels.includes('Missed'), 'said once, as the status word');
  assert.ok(!m.labels.some((l) => l.includes('Can slip') || l.startsWith('Forecast')));
  assert.equal(m.slackText, 'Missed');
  assert.equal(m.status.word, 'Missed');
});

test('a completed milestone past its date is not Missed', () => {
  const done = milestone('m', { dueOn: '2026-11-20', forecastStart: '2026-11-20', forecastFinish: '2026-11-20', status: 'completed', completedOn: '2026-11-20' });
  const m = flat(ganttLayout(reply([done]), 'month'))[0];
  assert.ok(!m.labels.includes('Missed'));
  assert.ok(m.labels[0].startsWith('◆ Milestone'));
});

test('an open milestone not yet due keeps its slack text', () => {
  const m = flat(ganttLayout(reply([milestone('m', { slack: 4 })]), 'month'))[0];
  assert.ok(m.labels.includes('Can slip 4 working days'));
});

test('a row label carries the estimate when one is set', () => {
  const l = ganttLayout(reply([row('a', { effortHours: 12 }), row('b', { effortHours: 6 }), row('c')]), 'month', 8);
  const labels = (id: string) => l.groups.flatMap((g) => g.rows).find((x) => x.id === id)!.labels;
  assert.ok(labels('a').includes('Estimate: 1.5 d (12 h)'));
  assert.ok(labels('b').includes('Estimate: 6 h'));
  assert.ok(!labels('c').some((x) => x.startsWith('Estimate')));
});

test('an overdue open task says Overdue by N working days, not slack or Critical; a completed late task says nothing', () => {
  const late = { dueOn: '2026-11-20', plannedStart: '2026-11-16', forecastStart: '2026-11-16', forecastFinish: '2026-11-20', overdueDays: 11 };
  const r = reply([row('a', { ...late, slack: 30 }), row('b', { ...late, critical: true, slack: 0 }), row('c', { ...late, status: 'completed' })]);
  const by = new Map(flat(ganttLayout(r, 'month')).map((x) => [x.id, x]));
  assert.equal(by.get('a')!.slackText, 'Overdue by 11 working days');
  assert.ok(!by.get('a')!.labels.some((s) => s.startsWith('Can slip')));
  assert.equal(by.get('b')!.slackText, 'Overdue by 11 working days');
  assert.equal(by.get('c')!.slackText, null);
  assert.equal(slackLabel(row('d', { ...late, overdueDays: 1 }), true, TODAY), 'Overdue by 1 working day');
});
