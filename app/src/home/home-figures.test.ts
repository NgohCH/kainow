import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  dueWeeksChart,
  leadTile,
  myDueSoonTile,
  myOverdueTile,
  onTimeTile,
  progressChart,
  projCountTile,
  REVIEW_KINDS,
  stateCounts,
  stateChart,
  weekBuckets,
} from './home-figures';

describe('home figures', () => {
  test('weekBuckets: Monday weeks from the week holding today, overdue first, beyond six weeks dropped', () => {
    const b = weekBuckets('2026-11-30', ['2026-11-28', '2026-11-30', '2026-12-06', '2026-12-07', '2027-01-11']);
    assert.equal(b.overdue, 1);
    assert.equal(b.weeks.length, 6);
    assert.deepEqual(b.weeks[0], { from: '2026-11-30', to: '2026-12-06', count: 2 });
    assert.deepEqual(b.weeks[1], { from: '2026-12-07', to: '2026-12-13', count: 1 });
    assert.equal(b.weeks[5].to, '2027-01-10');
    assert.equal(b.weeks.reduce((s, w) => s + w.count, 0), 3, '2027-01-11 is past the sixth week');
  });

  test('weekBuckets: a mid-week today starts at that Monday', () => {
    const b = weekBuckets('2026-11-11', ['2026-11-09', '2026-11-11', '2026-11-15']);
    assert.equal(b.overdue, 1, 'Monday 9 November is before today');
    assert.deepEqual(b.weeks[0], { from: '2026-11-09', to: '2026-11-15', count: 2 });
  });

  test('stateCounts counts each status and leaves Cancelled out', () => {
    assert.deepEqual(stateCounts(['not_started', 'blocked', 'in_progress', 'blocked', 'completed', 'cancelled', 'not_started', 'not_started']), {
      not_started: 3,
      in_progress: 1,
      blocked: 2,
      completed: 1,
    });
    assert.deepEqual(stateCounts([]), { not_started: 0, in_progress: 0, blocked: 0, completed: 0 });
  });

  test('my overdue tile: the oldest lateness, or nothing late', () => {
    assert.deepEqual(myOverdueTile([{ overdueDays: 2 }, { overdueDays: 9 }]), { kind: 'tile', value: 2, note: 'Oldest 9 working days late', link: '#/my-tasks?show=overdue', tone: 'overdue' });
    assert.equal(myOverdueTile([{ overdueDays: 1 }]).note, 'Oldest 1 working day late');
    assert.deepEqual(myOverdueTile([]), { kind: 'tile', value: 0, note: 'Nothing late', link: '#/my-tasks?show=overdue', tone: 'none' });
  });

  test('my due-soon tile: how many are due today', () => {
    const v = myDueSoonTile([{ dueOn: '2026-11-09' }, { dueOn: '2026-11-12' }, { dueOn: '2026-11-09' }], '2026-11-09');
    assert.deepEqual(v, { kind: 'tile', value: 3, note: '2 due today', link: '#/my-tasks?show=due-soon', tone: 'dueSoon' });
    assert.equal(myDueSoonTile([], '2026-11-09').note, '0 due today');
  });

  test('on-time tile: done of due so far, or nothing due yet', () => {
    assert.deepEqual(onTimeTile(97, 115), { kind: 'tile', value: 84, unit: 'percent', note: '97 of 115 tasks due so far are done', link: '#/projects?sort=onTime', tone: 'none' });
    assert.deepEqual(onTimeTile(0, 0), { kind: 'tile', value: 0, unit: 'percent', note: 'Nothing due yet', link: '#/projects?sort=onTime', tone: 'none' });
  });

  test('management tiles say how many projects the person leads', () => {
    assert.equal(leadTile('risks', 4, 3).note, 'in the 3 projects you manage, own or sponsor');
    assert.equal(leadTile('questions', 1, 1).note, 'in the 1 project you manage, own or sponsor');
    assert.equal(leadTile('risks', 4, 3).link, '#/projects?has=risks');
    assert.equal(leadTile('questions', 0, 1).link, '#/projects?has=questions');
  });

  test('project count tile names the states', () => {
    assert.equal(projCountTile(['active', 'planned', 'active', 'draft', 'active', 'planned']).note, '3 Active, 2 Planned, 1 Draft');
    assert.equal(projCountTile(['active']).value, 1);
  });

  test('state chart: one stack with a link per segment, empty text when all zero', () => {
    const c = stateChart({
      title: 'My tasks by state', period: 'Open now', rowLabel: 'My tasks', counts: { not_started: 1, in_progress: 0, blocked: 2, completed: 3 },
      link: (s) => `#/x?status=${s}`, empty: 'Nothing',
    });
    assert.equal(c.shape, 'stack');
    assert.deepEqual(c.series.map((s) => s.key), ['not_started', 'in_progress', 'blocked', 'completed']);
    assert.deepEqual(c.rows[0].cells.map((x) => x.value), [1, 0, 2, 3]);
    assert.equal(c.rows[0].cells[2].link, '#/x?status=blocked');
    assert.equal(c.empty, undefined);
    assert.equal(stateChart({ title: 'T', period: 'P', rowLabel: 'R', counts: stateCounts([]), link: () => '#', empty: 'Nothing' }).empty, 'Nothing');
  });

  test('due weeks chart: Overdue first, the current week links from today', () => {
    const c = dueWeeksChart({
      title: 'T', period: 'P', today: '2026-11-11', buckets: weekBuckets('2026-11-11', ['2026-11-02', '2026-11-12']),
      overdueLink: '#/o', weekLink: (from, to) => `#/w?${from}..${to}`, empty: 'Nothing',
    });
    assert.equal(c.shape, 'columns');
    assert.equal(c.rows.length, 7);
    assert.deepEqual(c.rows[0], { label: 'Overdue', cells: [{ value: 1, link: '#/o' }] });
    assert.deepEqual(c.rows[1].cells[0], { value: 1, link: '#/w?2026-11-11..2026-11-15' });
    assert.equal(c.rows[1].label, '9–15 Nov');
    assert.equal(c.rows[2].cells[0].link, '#/w?2026-11-16..2026-11-22');
  });

  test('progress chart: most overdue first, at most 8, not measurable written out', () => {
    const units = Array.from({ length: 10 }, (_, i) => ({ id: `p${i}`, name: `Project ${i}`, isParent: false, overdue: i % 3, completion: i === 2 ? null : { done: i, total: 10 } }));
    const c = progressChart(units);
    assert.equal(c.rows.length, 8);
    assert.equal(c.more, 2);
    assert.deepEqual(c.rows.slice(0, 3).map((r) => r.label), ['Project 2', 'Project 5', 'Project 8']);
    assert.deepEqual(c.rows[0].cells[0], { value: null, text: 'Progress not yet measurable', link: '#/projects/p2' });
    assert.deepEqual(c.rows[1].cells[0], { value: 50, link: '#/projects/p5' });
    assert.equal(progressChart([]).empty, 'No project figures to show yet.');
  });
});

/** The same list is asserted in web/src/ui/attention.test.ts (the web's Review and decisions group), so the two cannot drift (U01). */
test('Home counts as waiting for review exactly the kinds the Reviews page and menu badge list', () => {
  assert.deepEqual([...REVIEW_KINDS].sort(), ['approval', 'deadline_review', 'minutes', 'proposal', 'question', 'role_request']);
});

test('significant risks show as needing attention, not as overdue; on time shows no tone (U02)', () => {
  assert.equal(leadTile('risks', 3, 1).tone, 'attention');
  assert.equal(onTimeTile(4, 10).tone, 'none');
  assert.equal(onTimeTile(0, 0).tone, 'none');
});
