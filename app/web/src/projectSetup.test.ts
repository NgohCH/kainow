import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askableRoles, beforePlanned, clearSetupNotice, finishedNotice, inviteRoles, leaveSetupNotice, mayUseGuide, opensGuide, parseSetupHash, peekSetupNotice, pendingProposals, requestStateText, resumeFrom, resumeStep, setupHref, showsSetupBox, SETUP_STEPS, ROLE_BOTH, ROLE_EXPLAINED } from './projectSetup.ts';

const ID = '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e';

test('parseSetupHash: new project is step 1', () => {
  assert.deepEqual(parseSetupHash('#/projects/new/setup'), { projectId: null, step: 1 });
});

test('parseSetupHash: an id starts at step 2, step 3 and 4 honoured, step 1 with an id is 2', () => {
  assert.deepEqual(parseSetupHash(`#/projects/${ID}/setup`), { projectId: ID, step: 2 });
  assert.deepEqual(parseSetupHash(`#/projects/${ID}/setup?step=3`), { projectId: ID, step: 3 });
  assert.deepEqual(parseSetupHash(`#/projects/${ID}/setup?step=4`), { projectId: ID, step: 4 });
  assert.deepEqual(parseSetupHash(`#/projects/${ID}/setup?step=1`), { projectId: ID, step: 2 });
  assert.deepEqual(parseSetupHash(`#/projects/${ID}/setup?step=9`), { projectId: ID, step: 2 });
});

test('parseSetupHash: uppercase uuid accepted; anything else is null', () => {
  assert.deepEqual(parseSetupHash(`#/projects/${ID.toUpperCase()}/setup`), { projectId: ID.toUpperCase(), step: 2 });
  assert.equal(parseSetupHash('#/projects/abc/setup'), null);
  assert.equal(parseSetupHash(`#/projects/${ID}`), null);
  assert.equal(parseSetupHash(`#/projects/${ID}/people`), null);
  assert.equal(parseSetupHash(''), null);
});

test('resumeStep', () => {
  assert.equal(resumeStep({ invitations: 0, roleRequests: 0, proposals: 0 }), 2);
  assert.equal(resumeStep({ invitations: 1, roleRequests: 0, proposals: 0 }), 3);
  assert.equal(resumeStep({ invitations: 0, roleRequests: 1, proposals: 0 }), 3);
  assert.equal(resumeStep({ invitations: 0, roleRequests: 0, proposals: 2 }), 2);
  assert.equal(resumeStep({ invitations: 1, roleRequests: 0, proposals: 1 }), 4);
});

test('beforePlanned: held, invited and missing', () => {
  const none = beforePlanned([], []);
  assert.deepEqual(none, [
    { label: 'An Owner or Sponsor holds a role', done: false },
    { label: 'A Member holds a role', done: false },
  ]);
  const held = beforePlanned([{ role: 'sponsor', state: 'scheduled' }, { role: 'member', state: 'active' }], []);
  assert.deepEqual(held.map((l) => l.done), [true, true]);
  const invited = beforePlanned([{ role: 'owner', state: 'expired' }], [{ role: 'member', status: 'invited' }, { role: 'owner', status: 'accepted' }]);
  assert.deepEqual(invited, [
    { label: 'An Owner or Sponsor holds a role', done: false },
    { label: 'A Member holds a role', done: false, note: 'Invited, not yet accepted' },
  ]);
});

test('opensGuide only when neither admin nor ever PM', () => {
  assert.equal(opensGuide({ isAdmin: false, hasBeenProjectManager: false }), true);
  assert.equal(opensGuide({ isAdmin: true, hasBeenProjectManager: false }), false);
  assert.equal(opensGuide({ isAdmin: false, hasBeenProjectManager: true }), false);
});

test('copy', () => {
  assert.deepEqual(ROLE_EXPLAINED, [
    { role: 'owner', word: 'Owner', text: 'accountable for the project; there is one at a time. Appointed by an Enterprise Administrator.' },
    { role: 'sponsor', word: 'Sponsor', text: 'backs the project; there may be several. Appointed by an Enterprise Administrator or the Owner.' },
  ]);
  assert.equal(ROLE_BOTH, 'Both review and authorise proposals and changes. The project needs at least one of them before it can be Planned.');
});

test('requestStateText', () => {
  assert.equal(requestStateText('owner', 'waiting'), 'Waiting for an Enterprise Administrator to invite someone');
  assert.equal(requestStateText('sponsor', 'waiting'), 'Waiting for an Enterprise Administrator or the Owner to invite someone');
  assert.equal(requestStateText('owner', 'invited'), 'Invitation sent, waiting for them to accept');
  assert.equal(requestStateText('sponsor', 'invited'), 'Invitation sent, waiting for them to accept');
});

test('askableRoles: a PM or Deputy asks for both the Owner and the Sponsor', () => {
  assert.deepEqual(askableRoles({ roles: ['pm'], isAdmin: false, status: 'draft', isSubProject: false }), ['owner', 'sponsor']);
  assert.deepEqual(askableRoles({ roles: ['deputy_pm'], isAdmin: false, status: 'active', isSubProject: false }), ['owner', 'sponsor']);
});

test('askableRoles: someone who is also Owner asks only for the Owner-less role they cannot invite', () => {
  assert.deepEqual(askableRoles({ roles: ['pm', 'owner'], isAdmin: false, status: 'planned', isSubProject: false }), ['owner']);
});

test('askableRoles: no Owner when one is held or invited, and no role already requested', () => {
  const base = { roles: ['pm'] as ('pm')[], isAdmin: false, status: 'draft' as const, isSubProject: false };
  assert.deepEqual(askableRoles({ ...base, hasOwner: true }), ['sponsor']);
  assert.deepEqual(askableRoles({ ...base, requested: ['owner'] }), ['sponsor']);
  assert.deepEqual(askableRoles({ ...base, requested: ['sponsor'] }), ['owner']);
  assert.deepEqual(askableRoles({ ...base, hasOwner: true, requested: ['sponsor'] }), []);
});

test('askableRoles: nothing for an Administrator, a Member, a sub-project, or a closed or deferred project', () => {
  assert.deepEqual(askableRoles({ roles: ['pm'], isAdmin: true, status: 'draft', isSubProject: false }), []);
  assert.deepEqual(askableRoles({ roles: ['member'], isAdmin: false, status: 'draft', isSubProject: false }), []);
  assert.deepEqual(askableRoles({ roles: ['pm'], isAdmin: false, status: 'draft', isSubProject: true }), []);
  assert.deepEqual(askableRoles({ roles: ['pm'], isAdmin: false, status: 'closed', isSubProject: false }), []);
  assert.deepEqual(askableRoles({ roles: ['pm'], isAdmin: false, status: 'deferred', isSubProject: false }), []);
});

test('SETUP_STEPS and setupHref', () => {
  assert.deepEqual(SETUP_STEPS.map((s) => s.name), ['Define the project', 'Assign responsibility', 'First commitments', 'Review']);
  assert.equal(setupHref(ID, 3), `#/projects/${ID}/setup?step=3`);
  assert.deepEqual(parseSetupHash(setupHref(ID, 4)), { projectId: ID, step: 4 });
});

test('mayUseGuide: the PM while Draft, Planned or Active', () => {
  assert.equal(mayUseGuide({ myRoles: ['pm'], status: 'draft' }), true);
  assert.equal(mayUseGuide({ myRoles: ['pm', 'owner'], status: 'active' }), true);
  assert.equal(mayUseGuide({ myRoles: ['pm'], status: 'planned' }), true);
  assert.equal(mayUseGuide({ myRoles: ['pm'], status: 'deferred' }), false);
  assert.equal(mayUseGuide({ myRoles: ['pm'], status: 'closed' }), false);
  assert.equal(mayUseGuide({ myRoles: ['deputy_pm'], status: 'draft' }), false);
  assert.equal(mayUseGuide({ myRoles: [], status: 'draft' }), false);
});

test('showsSetupBox: PM, Draft, guided, not closed', () => {
  const open = { myRoles: ['pm'] as const, status: 'draft' as const, setup: { guided: true, closed: null } };
  assert.equal(showsSetupBox({ ...open, myRoles: ['pm'] }), true);
  assert.equal(showsSetupBox({ ...open, myRoles: ['deputy_pm'] }), false);
  assert.equal(showsSetupBox({ ...open, myRoles: ['pm'], status: 'planned' }), false);
  assert.equal(showsSetupBox({ ...open, myRoles: ['pm'], setup: { guided: false, closed: null } }), false);
  assert.equal(showsSetupBox({ ...open, myRoles: ['pm'], setup: { guided: true, closed: 'hidden' } }), false);
  assert.equal(showsSetupBox({ ...open, myRoles: ['pm'], setup: { guided: true, closed: 'finished' } }), false);
  assert.equal(showsSetupBox({ myRoles: ['pm'], status: 'draft' }), false);
});

test('inviteRoles: a PM invites Deputy and Member; an Administrator also Owner and Sponsor', () => {
  assert.deepEqual(inviteRoles({ myRoles: ['pm'], isAdmin: false, status: 'draft' }), ['deputy_pm', 'member']);
  assert.ok(inviteRoles({ myRoles: ['pm'], isAdmin: true, status: 'draft' }).includes('owner'));
  assert.ok(inviteRoles({ myRoles: ['pm'], isAdmin: true, status: 'draft' }).includes('sponsor'));
});

test('inviteRoles: no Member on a parent; only Deputy and Member on a sub-project', () => {
  assert.ok(!inviteRoles({ myRoles: ['pm'], isAdmin: true, status: 'draft', isParent: true }).includes('member'));
  const sub = inviteRoles({ myRoles: ['pm'], isAdmin: true, status: 'draft', parent: { id: 'x' } });
  assert.ok(sub.every((r) => r === 'deputy_pm' || r === 'member'));
  assert.ok(sub.length > 0);
});

test('pendingProposals and resumeFrom', () => {
  const ps = [{ reviewStatus: 'pending' }, { reviewStatus: 'approved' }, { reviewStatus: 'pending', importBatchId: 'b' }];
  assert.equal(pendingProposals(ps).length, 1);
  assert.equal(resumeFrom({ invitations: [{ status: 'declined' }, { status: 'revoked' }], roleRequests: [], proposals: [] }), 2);
  assert.equal(resumeFrom({ invitations: [{ status: 'accepted' }], roleRequests: [], proposals: [{ reviewStatus: 'approved' }] }), 3);
  assert.equal(resumeFrom({ invitations: [], roleRequests: [{}], proposals: [{ reviewStatus: 'pending' }] }), 4);
});

test('finishedNotice names what is missing', () => {
  assert.equal(finishedNotice([{ label: 'An Owner or Sponsor holds a role', done: true }, { label: 'A Member holds a role', done: true }]), 'Setup finished. Nothing is missing before the project can be made Planned.');
  assert.equal(
    finishedNotice(beforePlanned([], [{ role: 'member', status: 'invited' }])),
    'Setup finished. Before the project can be made Planned, it still needs an Owner or Sponsor and a Member (invited, not yet accepted) to hold a role.',
  );
});

test('setup notice is kept for one project until cleared', () => {
  leaveSetupNotice(ID, 'Setup finished.');
  assert.equal(peekSetupNotice('other'), null);
  assert.equal(peekSetupNotice(ID), 'Setup finished.');
  assert.equal(peekSetupNotice(ID), 'Setup finished.');
  clearSetupNotice();
  assert.equal(peekSetupNotice(ID), null);
});
