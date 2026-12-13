import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { NeedsYouItem, PersonalProject } from '../dashboard.ts';
import { menuProjects } from './menu.ts';
import {
  type GridCell,
  type SubProjectFigures,
  cellLabelList,
  foldSubProjects,
  gridAddress,
  leadText, standInText,
  parseGridQuery,
  pickerChoices,
  progressShown,
  underParent,
} from './parentGrid.ts';

const P = '0f8fad5b-d9cb-469f-a165-70867728950e';
const A = '1b4e28ba-2fa1-11d2-883f-0016d3cca427';
const B = '2c5ea4c0-4067-11e9-8bad-9b1deb4d3b7d';

test('page and sort come from the address; the default is most overdue first, page 1', () => {
  assert.deepEqual(parseGridQuery(`#/projects/${P}/grid`), { page: 1, sort: 'overdue', dir: 'desc' });
  assert.deepEqual(parseGridQuery(`#/projects/${P}/grid?page=3&sort=name&dir=desc`), { page: 3, sort: 'name', dir: 'desc' });
  // A sort with no direction reads in its own default direction, as the server's.
  assert.deepEqual(parseGridQuery(`#/projects/${P}/sub-projects?sort=name`), { page: 1, sort: 'name', dir: 'asc' });
  assert.deepEqual(parseGridQuery(`#/projects/${P}/grid?sort=progress`), { page: 1, sort: 'progress', dir: 'asc' });
  assert.deepEqual(parseGridQuery(`#/projects/${P}/grid?sort=dueSoon`), { page: 1, sort: 'dueSoon', dir: 'desc' });
  // Anything else falls back to the default, never to a refusal on screen.
  assert.deepEqual(parseGridQuery(`#/projects/${P}/grid?page=0&sort=size&dir=up`), { page: 1, sort: 'overdue', dir: 'desc' });
  assert.deepEqual(parseGridQuery(`#/projects/${P}/grid?page=2.5`), { page: 1, sort: 'overdue', dir: 'desc' });
});

test('the address of a page and sort leaves the defaults out, and reads back the same', () => {
  assert.equal(gridAddress(P, 'grid', { page: 1, sort: 'overdue', dir: 'desc' }), `#/projects/${P}/grid`);
  assert.equal(gridAddress(P, 'grid', { page: 2, sort: 'overdue', dir: 'desc' }), `#/projects/${P}/grid?page=2`);
  const state = { page: 4, sort: 'activity', dir: 'asc' } as const;
  assert.deepEqual(parseGridQuery(gridAddress(P, 'sub-projects', state)), state);
});

const cell = (status: GridCell['status'], labels: string[] = [], evidenceCount = 0): GridCell => ({ subProjectId: A, taskId: status ? B : null, status, labels, evidenceCount });

test('a cell shows its status as symbol and word, then each label with its own symbol', () => {
  assert.deepEqual(cellLabelList(cell('not_started')), [{ meaning: 'draft', symbol: '○', word: 'Not started' }]);
  assert.deepEqual(cellLabelList(cell('in_progress', ['Overdue', 'Own due date'], 2)), [
    { meaning: 'dueSoon', symbol: '◷', word: 'In progress' },
    { meaning: 'overdue', symbol: '⚠', word: 'Overdue' },
    { meaning: 'review', symbol: '◆', word: 'Own due date' },
    { meaning: 'ok', symbol: '✓', word: '2 files' },
  ]);
  // Blocked is the status already: it is said once.
  assert.deepEqual(cellLabelList(cell('blocked', ['Due soon', 'Blocked'], 1)).map((l) => l.word), ['Blocked', 'Due soon', '1 file']);
  assert.deepEqual(cellLabelList(cell('completed')).map((l) => [l.symbol, l.word]), [['✓', 'Completed']]);
  assert.deepEqual(cellLabelList(cell('cancelled')).map((l) => [l.symbol, l.word]), [['–', 'Cancelled']]);
  // No copy here (not received yet, or held).
  assert.deepEqual(cellLabelList(cell(null)), [{ meaning: 'off', symbol: '–', word: 'No copy' }]);
  // Every entry has a symbol and a word: colour is never the only sign.
  for (const l of cellLabelList(cell('in_progress', ['Overdue', 'Due soon', 'Own due date', 'Blocked'], 3))) assert.ok(l.symbol && l.word);
});

const sub = (id: string, name: string, progress: number | null, overdue: number): SubProjectFigures => ({
  id, name, state: 'active', progress, overdue, blocked: 0, dueSoon: 0, lastActivity: null,
});

test('progress shows "—" with words for screen readers when there is nothing to count', () => {
  assert.deepEqual(progressShown(null), { text: '—', spoken: 'No shared items yet' });
  assert.deepEqual(progressShown(0), { text: '0%', spoken: '0% of shared items completed' });
  assert.deepEqual(progressShown(75), { text: '75%', spoken: '75% of shared items completed' });
});

test('the narrow-screen picker names each sub-project with its progress and overdue count', () => {
  assert.deepEqual(pickerChoices([sub(A, 'Programme A', 40, 3), sub(B, 'Programme B', null, 0)]), [
    { id: A, label: 'Programme A: 40% done, 3 overdue' },
    { id: B, label: 'Programme B: no shared items yet, 0 overdue' },
  ]);
  assert.deepEqual(pickerChoices([sub(A, 'Programme A', 100, 1)])[0].label, 'Programme A: 100% done, 1 overdue');
});

test('the lead column says who leads, or who stands in while there is no lead', () => {
  assert.equal(leadText({ lead: { userId: A, displayName: 'Siti Example', marked: true }, vacancy: false }), 'Siti Example');
  assert.equal(leadText({ lead: { userId: A, displayName: 'Ali Example', marked: false }, vacancy: true }), 'No lead — Ali Example stands in');
  assert.equal(leadText({ lead: null, vacancy: true }), 'No lead');
});

test('a vacancy names who stands in on its own short line; a marked lead has none', () => {
  assert.equal(standInText({ lead: { userId: A, displayName: 'Ali Example', marked: false }, vacancy: true }), 'Ali Example stands in');
  assert.equal(standInText({ lead: null, vacancy: true }), null);
  assert.equal(standInText({ lead: { userId: A, displayName: 'Siti Example', marked: true }, vacancy: false }), null);
});

type Row = { id: string; name: string; status: 'active' | 'deferred'; isParent?: boolean; parent?: { id: string; name: string } | null; subProjectCount?: number };

test('Projects list: sub-projects fold under their parent; one whose parent is not listed stands alone', () => {
  const rows: Row[] = [
    { id: 'x', name: 'Ordinary', status: 'active' },
    { id: 'b', name: 'Programme B', status: 'deferred', parent: { id: P, name: 'Full accreditation' } },
    { id: P, name: 'Full accreditation', status: 'active', isParent: true, subProjectCount: 2 },
    { id: 'a', name: 'Programme A', status: 'active', parent: { id: P, name: 'Full accreditation' } },
    { id: 'm', name: 'Branch North', status: 'active', parent: { id: 'other', name: 'Roll-out' } },
  ];
  const { top, children } = foldSubProjects(rows);
  assert.deepEqual(top.map((r) => r.id), ['x', P, 'm']);
  // Under the parent by name, whatever their state.
  assert.deepEqual(children.get(P)?.map((r) => r.id), ['a', 'b']);
  assert.equal(children.get('other'), undefined);
  assert.deepEqual(foldSubProjects([]), { top: [], children: new Map() });
});

const project = (id: string, name: string): PersonalProject => ({ id, name, onHold: false, header: { status: 'active' } as PersonalProject['header'] });

test('side menu: the leadership sees the parent, not each sub-project; a member sees their own sub-project', () => {
  const family = new Map([
    [P, { parentId: null }],
    [A, { parentId: P }],
    [B, { parentId: P }],
  ]);
  const leader = menuProjects([project(P, 'Full accreditation'), project(A, 'Programme A'), project(B, 'Programme B'), project('x', 'Ordinary')], family);
  assert.deepEqual(leader.items.map((i) => i.text), ['Full accreditation', 'Ordinary']);
  const member = menuProjects([project(A, 'Programme A')], new Map([[A, { parentId: P }]]));
  assert.deepEqual(member.items.map((i) => [i.text, i.href]), [['Programme A', `#/projects/${A}`]]);
  // Without the family (it could not be read) the menu lists what it has, as today.
  assert.equal(menuProjects([project(P, 'Full accreditation'), project(A, 'Programme A')]).items.length, 2);
});

const item = (projectId: string, projectName: string, label: string, parent?: { id: string; name: string }): NeedsYouItem => ({
  kind: 'approval', projectId, projectName, label, since: null, link: `#/projects/${projectId}/proposals`, ...(parent ? { parent } : {}),
});

test('Needs you and Reviews: a sub-project item stands under its parent, named with its sub-project, by sub-project', () => {
  const parent = { id: P, name: 'Full accreditation' };
  const out = underParent([item(B, 'Programme B', 'Approve a change', parent), item('x', 'Ordinary', 'Approve'), item(A, 'Programme A', 'Review minutes', parent)]);
  assert.deepEqual(out.map((i) => [i.projectId, i.projectName, i.label]), [
    ['x', 'Ordinary', 'Approve'],
    [P, 'Full accreditation', 'Programme A: Review minutes'],
    [P, 'Full accreditation', 'Programme B: Approve a change'],
  ]);
  // Each still opens in its own sub-project.
  assert.equal(out[1].link, `#/projects/${A}/proposals`);
  // A member's items carry no parent and are unchanged.
  const own = [item(A, 'Programme A', 'Overdue task')];
  assert.deepEqual(underParent(own), own);
});
