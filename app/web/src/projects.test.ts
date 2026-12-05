import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatExpiry, membershipStateLabel, proposalsStopped, roleLabel, rolesText, showNewProject, transitionsFor } from './projects.ts';

test('where nothing can be authorised the Proposals tab says why and what to do', () => {
  assert.match(proposalsStopped('draft')!, /^Nothing can be authorised while the project is a Draft\. Start the project to authorise proposals/);
  assert.match(proposalsStopped('deferred')!, /Deferred\. Resume the project/);
  assert.match(proposalsStopped('closed')!, /Closed\. Reopen the project/);
  assert.deepEqual([proposalsStopped('planned'), proposalsStopped('active')], [null, null]);
});

test('roles and membership states read as words', () => {
  assert.equal(roleLabel('pm'), 'Project Manager');
  assert.equal(roleLabel('deputy_pm'), 'Deputy Project Manager');
  assert.equal(roleLabel('sponsor'), 'Sponsor');
  assert.equal(membershipStateLabel('scheduled'), 'Starts later');
  assert.equal(membershipStateLabel('active'), 'Active');
  assert.equal(membershipStateLabel('expired'), 'Expired');
  assert.equal(membershipStateLabel('revoked'), 'Revoked');
});

test('an invitation expiry is shown exactly, in UTC+8', () => {
  assert.equal(formatExpiry('2026-11-16T06:30:00.000Z'), 'Expires 16 Nov 2026, 2:30 pm');
  assert.equal(formatExpiry('2026-11-15T16:05:00.000Z'), 'Expires 16 Nov 2026, 12:05 am');
});

test('lifecycle buttons follow who may make each change', () => {
  const ids = (s: Parameters<typeof transitionsFor>[0], roles: Parameters<typeof transitionsFor>[1], admin = false) =>
    transitionsFor(s, roles, admin).map((t) => t.to + (t.fastTrack ? ' (fast track)' : ''));
  assert.deepEqual(ids('draft', ['pm']), ['planned', 'active (fast track)']);
  assert.deepEqual(ids('draft', ['owner']), ['planned']);
  assert.deepEqual(ids('draft', ['member']), []);
  assert.deepEqual(ids('planned', ['sponsor']), ['active', 'closed']);
  assert.deepEqual(ids('planned', ['pm']), ['active']);
  assert.deepEqual(ids('active', ['pm']), ['deferred']);
  assert.deepEqual(ids('active', ['owner']), ['deferred', 'closed']);
  assert.deepEqual(ids('active', ['pm', 'owner']), ['deferred', 'closed']);
  assert.deepEqual(ids('deferred', [], true), ['active']);
  assert.deepEqual(ids('deferred', ['sponsor']), ['active', 'closed']);
  assert.deepEqual(ids('closed', ['owner']), ['active']);
  assert.deepEqual(ids('closed', [], true), []);
  const close = transitionsFor('planned', ['owner'], false).find((t) => t.to === 'closed');
  assert.deepEqual(close, { to: 'closed', label: 'Close as Abandoned', fastTrack: false, needs: { reason: true, outcome: true, stage: false }, outcomes: ['abandoned'] });
});

test('appointments can be repaired while Deferred or Closed; invitations cannot', async () => {
  const { canManage, manageableRoles } = await import('./projects.ts');
  assert.equal(canManage('pm', ['owner'], false, 'deferred', 'appointment'), true);
  assert.equal(canManage('member', ['pm'], false, 'closed', 'appointment'), true);
  assert.equal(canManage('owner', ['pm'], false, 'deferred', 'appointment'), false);
  assert.equal(canManage('member', ['pm'], false, 'deferred', 'invitation'), false);
  assert.equal(canManage('member', ['pm'], false, 'active', 'invitation'), true);
  assert.deepEqual(manageableRoles(['pm'], false, 'deferred'), []);
  assert.deepEqual(manageableRoles(['pm'], false, 'active'), ['deputy_pm', 'member']);
});

test('time in the current stage counts UTC+8 calendar days', async () => {
  const { stageDuration } = await import('./projects.ts');
  const now = new Date('2026-11-09T02:00:00Z'); // 9 Nov, 10:00 UTC+8
  assert.equal(stageDuration('2026-11-09T01:00:00Z', now), 'started today');
  assert.equal(stageDuration('2026-11-08T15:59:00Z', now), '1 day in this stage', '8 Nov 23:59 UTC+8');
  assert.equal(stageDuration('2026-11-08T16:00:00Z', now), 'started today', '9 Nov 00:00 UTC+8');
  assert.equal(stageDuration('2026-10-31T16:00:00Z', now), '8 days in this stage');
});

test('holds, grants and access read as words', async () => {
  const { accessLabel, canArchive, canManageGrants, grantStateLabel } = await import('./projects.ts');
  assert.equal(membershipStateLabel('on_hold'), 'On Hold');
  assert.deepEqual(
    (['requested', 'declined', 'scheduled', 'active', 'suspended', 'expired', 'revoked'] as const).map(grantStateLabel),
    ['Waiting for approval', 'Declined', 'Starts later', 'Active', 'Suspended', 'Expired', 'Revoked'],
  );
  assert.equal(accessLabel('audit'), 'Audit access');
  assert.equal(accessLabel('oversight'), 'Oversight access');
  assert.equal(canManageGrants(['owner'], false), true);
  assert.equal(canManageGrants(['sponsor'], false), true);
  assert.equal(canManageGrants([], true), true);
  assert.equal(canManageGrants(['pm', 'member'], false), false);
  assert.equal(canArchive('closed', ['pm']), true);
  assert.equal(canArchive('closed', ['member']), false);
  assert.equal(canArchive('active', ['owner']), false);
});

test('a list of role keys reads as role names, unknown keys left as they are', () => {
  assert.equal(rolesText(['pm']), 'Project Manager');
  assert.equal(rolesText(['deputy_pm', 'member']), 'Deputy Project Manager, Member');
  assert.equal(rolesText(['owner', 'sponsor']), 'Owner, Sponsor');
  assert.equal(rolesText(['mystery']), 'mystery');
  assert.equal(rolesText([]), '');
});

test('membership, grant and invitation states each have a meaning, never colour alone', async () => {
  const { MEMBERSHIP_MEANING, GRANT_MEANING, INVITATION_MEANING } = await import('./projects.ts');
  assert.equal(MEMBERSHIP_MEANING.active, 'active');
  assert.equal(MEMBERSHIP_MEANING.on_hold, 'attention');
  assert.equal(MEMBERSHIP_MEANING.scheduled, 'planned');
  assert.equal(GRANT_MEANING.requested, 'review');
  assert.equal(GRANT_MEANING.suspended, 'deferred');
  assert.equal(GRANT_MEANING.revoked, 'off');
  assert.equal(INVITATION_MEANING.invited, 'planned');
  assert.equal(INVITATION_MEANING.accepted, 'ok');
  assert.equal(INVITATION_MEANING.expired, 'attention');
});

test('expiryText says days, and 1 day in the singular', async () => {
  const { expiryText, validDays, sentExpiry } = await import('./projects.ts');
  assert.equal(expiryText(7), 'It expires in 7 days.');
  assert.equal(expiryText(1), 'It expires in 1 day.');
  assert.equal(validDays('2026-12-01T00:00:00.000Z', '2026-12-08T00:00:00.000Z'), 7);
  assert.equal(sentExpiry({ invitation: { issuedAt: '2026-12-01T00:00:00.000Z', expiresAt: '2026-12-02T00:00:00.000Z' } }), ' It expires in 1 day.');
  assert.equal(sentExpiry({}), '');
});

test('New project is shown only when the /projects reply says the person may create one, and never to an external partner (D166 item 13)', () => {
  assert.equal(showNewProject(false, true), true);
  assert.equal(showNewProject(false, false), false);
  assert.equal(showNewProject(false, undefined), false, 'hidden until the list has answered');
  assert.equal(showNewProject(true, true), false);
});

test('handoverHint names the days the link lasts, and 1 day in the singular', async () => {
  const { handoverHint } = await import('./projects.ts');
  assert.equal(handoverHint(7), 'They accept through an emailed link that expires in 7 days. Until then you remain Project Manager.');
  assert.match(handoverHint(1), /expires in 1 day\./);
  assert.match(handoverHint(), /which says when it expires/);
});
