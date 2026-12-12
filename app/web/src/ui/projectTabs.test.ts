import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAIN_TAB_KEYS, PARENT_MAIN_TAB_KEYS, moreBadge, moreLabel, parseProjectHash, projectTabs, projectViewFor, splitTabs, tabForHash, type ProjectTabsContext } from './projectTabs.ts';

const member: ProjectTabsContext = {
  roles: ['member'],
  isAdmin: false,
  contentAllowed: true,
  inspectDeleted: false,
  status: 'active',
  closingNeeded: false,
  deadlineReview: false,
  mayViewAi: false,
  waiting: 0,
  overdue: 0,
};
const keys = (ctx: ProjectTabsContext) => projectTabs(ctx).map((t) => t.key);
const texts = (ctx: ProjectTabsContext) => projectTabs(ctx).map((t) => t.text);

test('a Member with content access gets the tabs of spec 6.3 in order, without the AI or Assist review tabs', () => {
  assert.deepEqual(texts(member), [
    'Overview', 'Discussion', 'Notes', 'Proposals', 'Work', 'Timeline', 'Resources', 'Outputs', 'People', 'Settings', 'Drafts', 'Feedback', 'History',
  ]);
  assert.deepEqual(keys(member), [
    'overview', 'discussion', 'notes', 'proposals', 'work', 'timeline', 'resources', 'outputs', 'people', 'settings', 'drafts', 'feedback', 'history',
  ]);
});

test('a summary-only viewer gets no content tabs (the contentAllowed rule of today)', () => {
  assert.deepEqual(keys({ ...member, roles: [], contentAllowed: false }), ['overview', 'resources', 'people', 'settings', 'history']);
});

test('a Project Manager also gets AI and Assist review; Deleted items only with inspectDeleted', () => {
  const pm = { ...member, roles: ['pm'], mayViewAi: true };
  assert.deepEqual(keys(pm).slice(10), ['ai', 'drafts', 'review', 'feedback', 'history']);
  assert.equal(projectTabs(pm).find((t) => t.key === 'review')?.text, 'Assist review');
  assert.ok(keys({ ...pm, inspectDeleted: true }).includes('deleted'));
  assert.ok(!keys(pm).includes('deleted'));
  // An Owner reviews summaries; a Deputy reviews answers: both see Assist review, as today.
  assert.ok(keys({ ...member, roles: ['owner'] }).includes('review'));
  assert.ok(keys({ ...member, roles: ['deputy_pm'] }).includes('review'));
  // Assist review is content: not for a summary-only Administrator.
  assert.deepEqual(keys({ ...member, roles: [], isAdmin: true, contentAllowed: false, mayViewAi: true }), ['overview', 'resources', 'people', 'settings', 'ai', 'history']);
});

test('Closing shows only while closingNeeded, Deadline review only while deadlineReview', () => {
  assert.ok(!keys(member).includes('closing'));
  assert.ok(!keys(member).includes('deadline-review'));
  assert.deepEqual(keys({ ...member, closingNeeded: true, deadlineReview: true }).slice(-2), ['closing', 'deadline-review']);
});

test('badges: Proposals when items wait (for those who review them), Work when tasks are overdue, none at zero', () => {
  assert.ok(projectTabs(member).every((t) => t.badge === undefined));
  const tabs = projectTabs({ ...member, roles: ['owner'], waiting: 3, overdue: 2 });
  assert.deepEqual(tabs.find((t) => t.key === 'proposals')?.badge, { count: 3, meaning: 'review' });
  assert.deepEqual(tabs.find((t) => t.key === 'work')?.badge, { count: 2, meaning: 'overdue' });
  assert.equal(tabs.filter((t) => t.badge).length, 2);
  assert.deepEqual(projectTabs({ ...member, roles: ['sponsor'], waiting: 3 }).find((t) => t.key === 'proposals')?.badge, { count: 3, meaning: 'review' });
  // A Member or the Project Manager reads the proposals but does not review them: no "needs review" count for them.
  for (const roles of [['member'], ['pm'], ['deputy_pm']]) {
    assert.equal(projectTabs({ ...member, roles, waiting: 3 }).find((t) => t.key === 'proposals')?.badge, undefined, roles[0]);
  }
  const review = projectTabs({ ...member, deadlineReview: true, deadlineTasks: 4 }).find((t) => t.key === 'deadline-review');
  assert.deepEqual(review?.badge, { count: 4, meaning: 'review' });
});

test('a summary-only viewer gets no Proposals or Work badge even if counts arrive', () => {
  const tabs = projectTabs({ ...member, contentAllowed: false, waiting: 3, overdue: 2 });
  assert.ok(tabs.every((t) => t.badge === undefined));
});

test('tabForHash: old addresses keep their place', () => {
  assert.equal(tabForHash('notes'), 'notes');
  assert.equal(tabForHash(undefined), 'overview');
  assert.equal(tabForHash('run'), 'proposals');
  assert.equal(tabForHash('resources/report'), 'resources');
  assert.equal(tabForHash('discussion'), 'discussion');
  assert.equal(tabForHash('deadline-review'), 'deadline-review');
  // A person's proposal was linked as notes/<id>: it now lives on the Proposals tab.
  assert.equal(tabForHash('notes', '0f8fad5b-d9cb-469f-a165-70867728950e'), 'proposals');
});

test('a parent of sub-projects has its own tabs: the seven of the design, then People and Outputs (D144)', () => {
  const leader = { ...member, roles: ['pm'], isParent: true };
  assert.deepEqual(texts(leader), ['Overview', 'Grid', 'Sub-projects', 'Shared items', 'Announcements', 'Timeline', 'People', 'Settings', 'Outputs', 'History']);
  assert.deepEqual(keys(leader).slice(0, 5), ['overview', 'grid', 'sub-projects', 'shared-items', 'announcements']);
  // The lifecycle tabs still come when they call for action.
  assert.deepEqual(keys({ ...leader, closingNeeded: true }).slice(-1), ['closing']);
  // No Work, Proposals, Notes or Discussion: a parent has no tasks of its own; its space is Announcements.
  for (const k of ['work', 'proposals', 'notes', 'discussion', 'drafts', 'feedback']) assert.ok(!keys(leader).includes(k), k);
});

test('someone who reaches a parent only through a sub-project gets Announcements and the shared items only', () => {
  const child = { ...member, roles: [], contentAllowed: false, isParent: true, childMember: true };
  assert.deepEqual(keys(child), ['announcements', 'shared-items']);
});

test('the new tabs have addresses; the old ones keep working, with or without a page in the address', () => {
  const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
  for (const tab of ['grid', 'sub-projects', 'shared-items', 'announcements']) {
    assert.deepEqual(parseProjectHash(`#/projects/${id}/${tab}`), { projectId: id, tab, itemId: undefined });
  }
  assert.deepEqual(parseProjectHash(`#/projects/${id}/grid?page=2&sort=name`), { projectId: id, tab: 'grid', itemId: undefined });
  assert.deepEqual(parseProjectHash(`#/projects/${id}/work`), { projectId: id, tab: 'work', itemId: undefined });
  assert.deepEqual(parseProjectHash(`#/projects/${id}`), { projectId: id, tab: 'overview', itemId: undefined });
  assert.equal(parseProjectHash(`#/projects/${id}/gridiron`), null);
  // On a parent the old Discussion address is its announcements space.
  assert.equal(tabForHash('discussion', undefined, true), 'announcements');
  assert.equal(tabForHash('discussion'), 'discussion');
});

test('on a parent a run keeps its review view under the Shared items tab; the old Discussion and Proposals addresses move (D144)', () => {
  const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
  assert.equal(projectViewFor('run', id, true), 'run');
  assert.equal(tabForHash('run', id, true), 'shared-items');
  assert.equal(projectViewFor('discussion', undefined, true), 'announcements');
  assert.equal(projectViewFor('proposals', id, true), 'shared-items');
  assert.equal(projectViewFor('notes', id, true), 'shared-items');
  // An ordinary project is as before.
  assert.equal(projectViewFor('run', id, false), 'run');
  assert.equal(projectViewFor('notes', id, false), 'proposals');
  assert.equal(projectViewFor('notes', undefined, false), 'notes');
  assert.equal(projectViewFor('discussion', undefined, false), 'discussion');
});

const everything: ProjectTabsContext = { ...member, roles: ['pm'], mayViewAi: true, inspectDeleted: true, closingNeeded: true };
const split = (ctx: ProjectTabsContext) => splitTabs(projectTabs(ctx), ctx.isParent === true);
const k = (tabs: { key: string }[]) => tabs.map((t) => t.key);

test('History is a tab for everyone who may open the Overview, on ordinary projects and parents', () => {
  assert.ok(keys({ ...member, roles: [], contentAllowed: false }).includes('history'));
  assert.equal(keys(member).at(-1), 'history');
  assert.deepEqual(keys({ ...member, isParent: true, roles: ['pm'] }).slice(-2), ['outputs', 'history']);
  assert.ok(!keys({ ...member, roles: [], contentAllowed: false, isParent: true, childMember: true }).includes('history'));
});

test('an ordinary project with every tab: the main eight, the rest under More', () => {
  const { main, more } = split(everything);
  assert.deepEqual(k(main), [...MAIN_TAB_KEYS]);
  assert.deepEqual(k(more), ['resources', 'outputs', 'ai', 'drafts', 'review', 'feedback', 'history', 'deleted', 'closing']);
});

test('a person without content access: Overview, People, Settings; Resources and History under More', () => {
  const { main, more } = split({ ...member, roles: [], contentAllowed: false });
  assert.deepEqual(k(main), ['overview', 'people', 'settings']);
  assert.deepEqual(k(more), ['resources', 'history']);
});

test('a parent: its own main eight', () => {
  const { main, more } = split({ ...everything, isParent: true });
  assert.deepEqual(k(main), [...PARENT_MAIN_TAB_KEYS]);
  assert.deepEqual(k(more), ['outputs', 'ai', 'history', 'deleted', 'closing']);
});

test('an external partner keeps the two tabs and More is empty', () => {
  const { main, more } = split({ ...member, roles: [], contentAllowed: false, isParent: true, childMember: true });
  assert.deepEqual(k(main), ['announcements', 'shared-items']);
  assert.deepEqual(more, []);
});

test('moreBadge sums the counts and takes the first badge meaning', () => {
  assert.equal(moreBadge(split(everything).more), undefined);
  const more = split({ ...everything, deadlineReview: true, deadlineTasks: 3 }).more;
  assert.deepEqual(moreBadge(more), { count: 3, meaning: 'review' });
  assert.deepEqual(moreBadge([{ key: 'a', text: 'A', badge: { count: 2, meaning: 'review' } }, { key: 'b', text: 'B', badge: { count: 1, meaning: 'overdue' } }]), { count: 3, meaning: 'review' });
});

test('moreLabel names the open tab when it is under More', () => {
  const { more } = split(everything);
  assert.equal(moreLabel(more, 'outputs'), 'More: Outputs');
  assert.equal(moreLabel(more, 'overview'), 'More');
  assert.equal(moreLabel(split({ ...everything, deadlineReview: true }).more, 'deadline-review'), 'More: Deadline review');
});

test('the History address opens the History tab', () => {
  const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
  assert.deepEqual(parseProjectHash(`#/projects/${id}/history`), { projectId: id, tab: 'history', itemId: undefined });
  assert.equal(tabForHash('history'), 'history');
});
