import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_FILTERS } from './analytics.ts';
import { REFUSED_LEADERSHIP, REFUSED_PAGE, analyticsFilter, isDay, isHomeAddress, filterChip, leadershipFilter, myTasksFilter, myTasksChip, needsYouFilter, parseRoute, projectsChip, projectsFilter, refusedPageText } from './route.ts';

const P = '0b7a6c1e-2f4d-4a8b-9c3e-5d6f7a8b9c0d';
const q = (s: string) => parseRoute(`#/x?${s}`).query;

test('parseRoute splits the path from the query; no query and an empty hash still work', () => {
  const r = parseRoute('#/my-tasks?show=overdue');
  assert.equal(r.path, '#/my-tasks');
  assert.equal(r.query.get('show'), 'overdue');
  assert.equal(parseRoute('#/my-tasks').path, '#/my-tasks');
  assert.equal([...parseRoute('#/my-tasks').query].length, 0);
  assert.equal(parseRoute('').path, '#/');
  assert.equal(parseRoute('#').path, '#/');
  assert.equal(parseRoute(`#/projects/${P}/tasks`).path, `#/projects/${P}/tasks`);
});

test('myTasksFilter reads show, status, due and project; anything else is ignored', () => {
  assert.deepEqual(myTasksFilter(q('show=overdue')), { show: 'overdue' });
  assert.deepEqual(myTasksFilter(q('show=due-soon')), { show: 'due-soon' });
  assert.deepEqual(myTasksFilter(q('show=completed')), { show: 'completed' });
  assert.deepEqual(myTasksFilter(q('status=blocked')), { status: 'blocked' });
  assert.deepEqual(myTasksFilter(q('status=nonsense')), {});
  assert.deepEqual(myTasksFilter(q('status=completed')), {});
  assert.deepEqual(myTasksFilter(q('show=everything')), {});
  assert.deepEqual(myTasksFilter(q('due=2026-12-07..2026-12-13')), { due: { from: '2026-12-07', to: '2026-12-13' } });
  assert.deepEqual(myTasksFilter(q('due=2026-13-40..x')), {});
  assert.deepEqual(myTasksFilter(q('due=2026-12-13..2026-12-07')), {});
  assert.deepEqual(myTasksFilter(q('due=2026-02-30..2026-03-01')), {});
  assert.deepEqual(myTasksFilter(q(`project=${P}`)), { project: P });
  assert.deepEqual(myTasksFilter(q('project=<script>')), {});
  assert.deepEqual(myTasksFilter(new URLSearchParams()), {});
});

test('needsYouFilter accepts each Needs you kind only', () => {
  for (const kind of ['approval', 'minutes', 'question', 'copies', 'deadline_review', 'resources', 'overdue', 'blocked', 'due_soon', 'risk_review', 'proposal'])
    assert.deepEqual(needsYouFilter(q(`kind=${kind}`)), { kind });
  assert.deepEqual(needsYouFilter(q('kind=nonsense')), {});
  assert.deepEqual(needsYouFilter(q('kind=toString')), {});
  assert.deepEqual(needsYouFilter(new URLSearchParams()), {});
});

test('projectsFilter reads has (with from and to for due), status and sort', () => {
  assert.deepEqual(projectsFilter(q('has=overdue')), { has: 'overdue' });
  assert.deepEqual(projectsFilter(q('has=in_progress')), { has: 'in_progress' });
  assert.deepEqual(projectsFilter(q('has=nonsense')), {});
  assert.deepEqual(projectsFilter(q('has=due&from=2026-12-07&to=2026-12-13')), { has: 'due', from: '2026-12-07', to: '2026-12-13' });
  assert.deepEqual(projectsFilter(q('has=due&from=overdue&to=overdue')), { has: 'due', from: 'overdue', to: 'overdue' });
  assert.deepEqual(projectsFilter(q('has=due&from=2026-12-13&to=2026-12-07')), {});
  assert.deepEqual(projectsFilter(q('has=due')), {});
  assert.deepEqual(projectsFilter(q('has=blocked&from=2026-12-07&to=2026-12-13')), { has: 'blocked' });
  assert.deepEqual(projectsFilter(q('sort=onTime')), { sort: 'onTime' });
  assert.deepEqual(projectsFilter(q('sort=name')), {});
  assert.deepEqual(projectsFilter(q('status=active')), { status: 'active' });
  assert.deepEqual(projectsFilter(q('status=nope')), {});
});

test('leadershipFilter reads a comma list of statuses, a department and sort=overdue', () => {
  assert.deepEqual(leadershipFilter(q('status=draft,planned,active,deferred,closed')), { statuses: ['draft', 'planned', 'active', 'deferred', 'closed'] });
  assert.deepEqual(leadershipFilter(q('status=closed')), { statuses: ['closed'] });
  assert.deepEqual(leadershipFilter(q('status=closed,nope')), { statuses: ['closed'] });
  assert.deepEqual(leadershipFilter(q('status=nope')), {});
  assert.deepEqual(leadershipFilter(q(`sort=overdue&department=${P}`)), { department: P, sort: 'overdue' });
  assert.deepEqual(leadershipFilter(q('department=x y&sort=size')), {});
});

test('analyticsFilter reads the panel and the filters; with none it gives the defaults', () => {
  assert.deepEqual(analyticsFilter(new URLSearchParams()), { filters: DEFAULT_FILTERS });
  const a = analyticsFilter(q(`panel=progress&status=draft,planned,active,deferred,closed&department=${P}&ownership=owned`));
  assert.equal(a.panel, 'progress');
  assert.deepEqual(a.filters.status, ['draft', 'planned', 'active', 'deferred', 'closed']);
  assert.equal(a.filters.department, P);
  assert.equal(a.filters.ownership, 'owned');
  assert.equal(analyticsFilter(q('panel=trends')).panel, 'trends');
  assert.equal(analyticsFilter(q('panel=nonsense')).panel, undefined);
});

test('a chip names the filter and clears back to the bare page', () => {
  assert.deepEqual(filterChip('overdue', '#/my-tasks'), { text: 'Showing: overdue', clearHref: '#/my-tasks', clearLabel: 'Remove the filter: overdue' });
  assert.equal(myTasksChip({})?.text, undefined);
  assert.equal(myTasksChip({ show: 'overdue' })?.text, 'Showing: overdue');
  assert.equal(myTasksChip({ show: 'due-soon' })?.text, 'Showing: due soon');
  assert.equal(myTasksChip({ show: 'completed' })?.text, 'Showing: completed in the last 30 days');
  assert.equal(myTasksChip({ status: 'blocked' })?.text, 'Showing: blocked');
  assert.equal(myTasksChip({ due: { from: '2026-12-07', to: '2026-12-13' } })?.text, 'Showing: due 7 Dec 2026 to 13 Dec 2026');
  assert.equal(myTasksChip({ show: 'overdue' })?.clearHref, '#/my-tasks');
  assert.equal(projectsChip({ has: 'overdue' })?.text, 'Showing: projects with overdue tasks');
  assert.equal(projectsChip({ has: 'due', from: 'overdue', to: 'overdue' })?.text, 'Showing: projects with overdue tasks');
  assert.equal(projectsChip({ has: 'due', from: '2026-12-07', to: '2026-12-13' })?.text, 'Showing: projects with tasks due 7 Dec 2026 to 13 Dec 2026');
  assert.equal(projectsChip({ sort: 'onTime' })?.text, 'Showing: current projects by on-time completion');
  assert.equal(projectsChip({ has: 'risks' })?.clearHref, '#/projects');
});

test('isDay rejects year 0000 but accepts real days', () => {
  assert.equal(isDay('0000-01-01'), false);
  assert.equal(isDay('0001-01-01'), true);
  assert.equal(isDay('2026-02-28'), true);
  assert.equal(isDay('2026-02-30'), false);
  assert.equal(isDay(null), false);
});

test('isHomeAddress: Home and the sign-in landing places are Home; any other address on Home is a refused page (D166 item 17)', () => {
  for (const h of ['#/', '', '#', '#/?arrange=1', '#/signed-in?returnTo=x', '#/signed-in', '#/sign-in?failed=x', '#/setup/abc123']) assert.equal(isHomeAddress(h), true, h);
  for (const h of ['#/settings', '#/people', '#/leadership', '#/nonsense', '#/projects/x/y/z']) assert.equal(isHomeAddress(h), false, h);
  assert.equal(REFUSED_PAGE, "You can't open that page. Ask the project's Project Manager if you need it.");
});

test('refusedPageText: Leadership is refused with the Administrator, not the project PM, as the one to ask (audit L8)', () => {
  assert.equal(refusedPageText('#/leadership'), REFUSED_LEADERSHIP);
  assert.equal(refusedPageText('#/leadership?x=1'), REFUSED_LEADERSHIP);
  assert.match(REFUSED_LEADERSHIP, /Administrator/);
  assert.equal(refusedPageText('#/people'), REFUSED_PAGE);
  assert.equal(refusedPageText('#/nonsense'), REFUSED_PAGE);
});
