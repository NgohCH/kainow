import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askableRoles, beforePlanned, opensGuide, parseSetupHash, requestStateText, resumeStep, ROLE_BOTH, ROLE_EXPLAINED } from './projectSetup.ts';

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

test('askableRoles: nothing for an Administrator, a Member, a sub-project, or a closed or deferred project', () => {
  assert.deepEqual(askableRoles({ roles: ['pm'], isAdmin: true, status: 'draft', isSubProject: false }), []);
  assert.deepEqual(askableRoles({ roles: ['member'], isAdmin: false, status: 'draft', isSubProject: false }), []);
  assert.deepEqual(askableRoles({ roles: ['pm'], isAdmin: false, status: 'draft', isSubProject: true }), []);
  assert.deepEqual(askableRoles({ roles: ['pm'], isAdmin: false, status: 'closed', isSubProject: false }), []);
  assert.deepEqual(askableRoles({ roles: ['pm'], isAdmin: false, status: 'deferred', isSubProject: false }), []);
});
