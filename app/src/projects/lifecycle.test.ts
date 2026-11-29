import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PARENT_CLOSED, PARENT_DEFERRED, SUB_PROJECTS_OPEN, type TransitionRequest, checkTransition } from './lifecycle';
import { PROJECT_STATUSES } from './matrix';

const ok = { allowed: true };
const base = (over: Partial<TransitionRequest>): TransitionRequest => ({
  from: 'draft', to: 'planned', roles: [], isAdmin: false, reason: 'Because', outcome: null, stage: null,
  stages: ['Initiation', 'Planning', 'Execution', 'Review & Acceptance', 'Closure'], missingAccepted: [], missingActive: [], separationOk: true, ...over,
});

const ALLOWED: Array<[TransitionRequest['from'], TransitionRequest['to'], Partial<TransitionRequest>]> = [
  ['draft', 'planned', { roles: ['pm'], reason: null }],
  ['draft', 'active', { roles: ['pm'] }],
  ['planned', 'active', { roles: ['sponsor'], reason: null }],
  ['active', 'deferred', { roles: ['owner'] }],
  ['deferred', 'active', { isAdmin: true, stage: 'Execution' }],
  ['active', 'closed', { roles: ['owner'], outcome: 'delivered' }],
  ['deferred', 'closed', { roles: ['sponsor'], outcome: 'partially_delivered' }],
  ['planned', 'closed', { roles: ['owner'], outcome: 'abandoned' }],
  ['closed', 'active', { roles: ['sponsor'], stage: 'Review & Acceptance' }],
];

test('each of the nine transitions is allowed for its actor with its inputs', () => {
  for (const [from, to, over] of ALLOWED) assert.deepEqual(checkTransition(base({ from, to, ...over })), ok, `${from} → ${to}`);
});

test('every other status change is refused', () => {
  const allowed = new Set(ALLOWED.map(([f, t]) => `${f}>${t}`));
  for (const from of PROJECT_STATUSES) {
    for (const to of PROJECT_STATUSES) {
      if (allowed.has(`${from}>${to}`)) continue;
      const r = checkTransition(base({ from, to, roles: ['pm', 'owner'], isAdmin: true, outcome: 'abandoned', stage: 'Execution' }));
      assert.deepEqual(r, { allowed: false, reason: 'That status change is not allowed.' }, `${from} → ${to}`);
    }
  }
});

test('the wrong actor is refused with who may do it', () => {
  const cases: Array<[TransitionRequest, string]> = [
    [base({ from: 'draft', to: 'planned', roles: ['member'] }), 'Only the Project Manager, the Owner or a Sponsor can move the project to Planned.'],
    [base({ from: 'draft', to: 'active', roles: ['owner'] }), 'Only the Project Manager can fast-track the project to Active.'],
    [base({ from: 'active', to: 'deferred', roles: ['deputy_pm'] }), 'Only the Project Manager, the Owner or a Sponsor can defer the project.'],
    [base({ from: 'deferred', to: 'active', roles: ['member'], stage: 'Execution' }), 'Only an Enterprise Administrator, the Project Manager, the Owner or a Sponsor can resume the project.'],
    [base({ from: 'active', to: 'closed', roles: ['pm'], outcome: 'delivered' }), 'Only the Owner or a Sponsor can close the project.'],
    [base({ from: 'active', to: 'closed', isAdmin: true, outcome: 'delivered' }), 'Only the Owner or a Sponsor can close the project.'],
    [base({ from: 'closed', to: 'active', isAdmin: true, stage: 'Execution' }), 'Only the Owner or a Sponsor can reopen the project.'],
  ];
  for (const [req, reason] of cases) assert.deepEqual(checkTransition(req), { allowed: false, reason }, `${req.from} → ${req.to}`);
});

test('a small-team Project Manager who is also the Owner may close and reopen', () => {
  assert.deepEqual(checkTransition(base({ from: 'active', to: 'closed', roles: ['pm', 'owner'], outcome: 'abandoned' })), ok);
  assert.deepEqual(checkTransition(base({ from: 'closed', to: 'active', roles: ['pm', 'owner'], stage: 'Execution' })), ok);
});

test('missing inputs and unmet gates are refused with the reason', () => {
  const cases: Array<[TransitionRequest, string]> = [
    [base({ from: 'active', to: 'deferred', roles: ['pm'], reason: '  ' }), 'A reason is required.'],
    [base({ from: 'draft', to: 'active', roles: ['pm'], reason: null }), 'A reason is required.'],
    [base({ from: 'active', to: 'closed', roles: ['owner'] }), 'Choose a closure outcome.'],
    [base({ from: 'planned', to: 'closed', roles: ['owner'], outcome: 'delivered' }), 'A project closed from Planned can only be Abandoned.'],
    [base({ from: 'deferred', to: 'active', roles: ['pm'] }), 'Choose the stage to continue in.'],
    [base({ from: 'closed', to: 'active', roles: ['owner'], stage: 'Somewhere' }), 'Choose the stage to continue in.'],
    [base({ from: 'draft', to: 'planned', roles: ['pm'], missingAccepted: ['an Owner or a Sponsor'] }), 'The required roles are not all accepted yet. Still needed: an Owner or a Sponsor.'],
    [base({ from: 'planned', to: 'active', roles: ['pm'], missingActive: ['a Project Manager', 'an Owner or a Sponsor'] }), 'The required roles are not all active yet. Still needed: a Project Manager, an Owner or a Sponsor.'],
    [base({ from: 'draft', to: 'active', roles: ['pm'], missingActive: ['a Project Manager', 'an Owner or a Sponsor'] }), 'The required roles are not all active yet. Still needed: a Project Manager, an Owner or a Sponsor.'],
    [base({ from: 'closed', to: 'active', roles: ['owner'], stage: 'Execution', separationOk: false }), 'With seven or more people, the Project Manager, Owner and Sponsors must be different people.'],
  ];
  for (const [req, reason] of cases) assert.deepEqual(checkTransition(req), { allowed: false, reason }, reason);
});

test('moving to Planned needs accepted roles, not active ones; deferring and closing need neither', () => {
  assert.deepEqual(checkTransition(base({ from: 'draft', to: 'planned', roles: ['pm'], missingActive: ['a Project Manager'] })), ok);
  assert.deepEqual(checkTransition(base({ from: 'active', to: 'deferred', roles: ['pm'], missingAccepted: ['a Project Manager'], missingActive: ['a Project Manager'] })), ok);
  assert.deepEqual(checkTransition(base({ from: 'active', to: 'closed', roles: ['owner'], outcome: 'abandoned', missingActive: ['a Project Manager'] })), ok);
});

test("resuming or reopening continues in one of the project's own active stages (D131)", () => {
  const stages = ['Proposal', 'Literature review', 'Data collection'];
  assert.deepEqual(checkTransition(base({ from: 'closed', to: 'active', roles: ['owner'], stage: 'Data collection', stages })), ok);
  assert.deepEqual(checkTransition(base({ from: 'deferred', to: 'active', roles: ['pm'], stage: 'Execution', stages })), {
    allowed: false,
    reason: 'Choose the stage to continue in.',
  });
});

test('a sub-project moves forward only while its parent is not Deferred or Closed; it may still be deferred or closed (D144)', () => {
  const forward: Array<[TransitionRequest['from'], TransitionRequest['to'], Partial<TransitionRequest>]> = [
    ['draft', 'planned', { roles: ['pm'] }],
    ['draft', 'active', { roles: ['pm'] }],
    ['planned', 'active', { roles: ['pm'] }],
    ['deferred', 'active', { roles: ['pm'], stage: 'Execution' }],
    ['closed', 'active', { roles: ['owner'], stage: 'Execution' }],
  ];
  for (const [from, to, over] of forward) {
    assert.deepEqual(checkTransition(base({ from, to, ...over, parentStatus: 'deferred' })), { allowed: false, reason: PARENT_DEFERRED }, `${from} → ${to}`);
    assert.deepEqual(checkTransition(base({ from, to, ...over, parentStatus: 'closed' })), { allowed: false, reason: PARENT_CLOSED }, `${from} → ${to}`);
    assert.deepEqual(checkTransition(base({ from, to, ...over, parentStatus: 'active' })), ok, `${from} → ${to}`);
  }
  assert.deepEqual(checkTransition(base({ from: 'planned', to: 'closed', roles: ['owner'], outcome: 'abandoned', parentStatus: 'deferred' })), ok);
  assert.deepEqual(checkTransition(base({ from: 'active', to: 'deferred', roles: ['pm'], parentStatus: 'deferred' })), ok);
  // Who may act is said first.
  assert.match((checkTransition(base({ from: 'planned', to: 'active', roles: ['member'], parentStatus: 'deferred' })) as { reason: string }).reason, /^Only /);
});

test('a parent closes only when no sub-project is Draft, Planned or Active (D144)', () => {
  for (const from of ['active', 'deferred'] as const) {
    assert.deepEqual(checkTransition(base({ from, to: 'closed', roles: ['owner'], outcome: 'delivered', openSubProjects: 1 })), { allowed: false, reason: SUB_PROJECTS_OPEN });
    assert.deepEqual(checkTransition(base({ from, to: 'closed', roles: ['owner'], outcome: 'delivered', openSubProjects: 0 })), ok);
  }
  assert.deepEqual(checkTransition(base({ from: 'active', to: 'deferred', roles: ['pm'], openSubProjects: 3 })), ok);
});

test("a transition carried by the parent's own one does not ask who may act again (D144)", () => {
  assert.deepEqual(checkTransition(base({ from: 'active', to: 'deferred', roles: [], byParent: true })), ok);
  assert.deepEqual(checkTransition(base({ from: 'active', to: 'deferred', roles: [], byParent: true, reason: null })), { allowed: false, reason: 'A reason is required.' });
  // Only the deferral: any other move carried by a parent still asks who may act.
  for (const [from, to, over] of ALLOWED) {
    if (from === 'active' && to === 'deferred') continue;
    const r = checkTransition(base({ from, to, ...over, roles: [], isAdmin: false, byParent: true }));
    assert.equal(r.allowed, false, `${from} → ${to}`);
    assert.match((r as { reason: string }).reason, /^Only /, `${from} → ${to}`);
  }
});
